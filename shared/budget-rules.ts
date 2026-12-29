// All scheduled timestamps use the Google account's São Paulo wall clock (YYYY-MM-DDTHH:mm).
// Currency values stay in whole BRL cents up to the Google Ads adapter.
export const budgetZone='America/Sao_Paulo';
export const defaultLimit=50000;
export const maxLimit=10000000;
export type Frequency='daily'|'weekly'|'monthly'|'once'|'holiday';
export type Target={id:string;budgetId:string};
export type BudgetCampaign=Target&{name:string;cents:number;status:'ENABLED'|'PAUSED';blocked?:string};
export type BudgetInventory={accountId:string;campaigns:BudgetCampaign[];checkedAt:string};
export type RuleInput={
 name:string;targets:Target[];cents:number;frequency:Frequency;days:number[];monthDay:number;
 time:string;start:string;end:string|null;
};
export type Rule=RuleInput&{id:string;active:boolean;next:string|null;updatedBy:string;updatedAt:string};
export type Restore=Target&{at:string;cents:number;expected:number;ruleId:string;name:string};
export type Plan={accountId:string;revision:number;limit:number;rules:Rule[];restores:Restore[]};
export type Adjustment=Target&{name:string;before:number;after:number};
export type BudgetEvent={
 id:string;at:string;actor:string;label:string;detail:string;changes:Adjustment[];
 outcome:'saved'|'pending'|'confirmed'|'partial'|'failed'|'unknown'|'unchanged';
 ruleIds:string[];message?:string;recheckedAt?:string;
};
export type BudgetBoard=Plan&{history:BudgetEvent[];now:string;running:boolean;heartbeatAt?:string;workerIssue?:string};
export type Command=
 | {op:'save';id?:string;rule:RuleInput;activate:boolean}
 | {op:'toggle';id:string;activate:boolean}
 | {op:'delete';id:string}
 | {op:'limit';cents:number}
 | {op:'manual';targets:(Target&{before:number})[];cents:number};
export type RequestCommand=Command&{accountId:string;revision:number;requestId:string;confirmed:true;reviewedNext?:string};

const clock=new Intl.DateTimeFormat('sv-SE',{timeZone:budgetZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export const localMinute=(value=new Date())=>clock.format(value).replace(' ','T');
export const dayNumber=(day:string)=>new Date(day+'T12:00:00Z').getUTCDay();
export const addDays=(day:string,n:number)=>new Date(Date.parse(day+'T12:00:00Z')+86400000*n).toISOString().slice(0,10);
export const dateBR=(day:string)=>day.slice(0,10).split('-').reverse().join('/');
export const timeBR=(at:string)=>dateBR(at)+' às '+at.slice(11,16);
export const weekdays=['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
const currency=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
export const brl=(cents:number)=>currency.format(cents/100);
export const emptyPlan=(accountId:string):Plan=>({accountId,revision:0,limit:defaultLimit,rules:[],restores:[]});

function matches(rule:RuleInput,day:string){
 if(day<rule.start||(rule.end&&day>rule.end))return false;
 switch(rule.frequency){
  case 'daily':return true;
  case 'weekly':return rule.days.includes(dayNumber(day));
  case 'monthly':return Number(day.slice(8))===rule.monthDay;
  default:return day===rule.start;
 }
}

// Strictly future slots: creating, editing or resuming a rule never makes a retroactive write.
export function nextSlot(rule:RuleInput,after:string):string|null{
 if(!/^20\d\d-\d\d-\d\d$/.test(rule.start))return null;
 let day=after.slice(0,10)>rule.start?after.slice(0,10):rule.start;
 for(let i=0;i<=62&&(!rule.end||day<=rule.end);i++,day=addDays(day,1)){
  const slot=day+'T'+rule.time;
  if(slot>after&&matches(rule,day))return slot;
  if(rule.frequency==='once'||rule.frequency==='holiday')break;
 }
 return null;
}
export function describeRule(r:RuleInput){
 if(r.frequency==='holiday')return 'Exceção de '+dateBR(r.start)+' a '+dateBR(r.end!);
 const when=r.frequency==='daily'?'Diariamente':r.frequency==='weekly'?r.days.map(d=>weekdays[d]).join(', '):
   r.frequency==='monthly'?'Dia '+r.monthDay+' de cada mês':dateBR(r.start);
 return when+' às '+r.time;
}
export function conflict(a:Rule,b:Rule){
 if(!a.active||!b.active||!a.next||!b.next||!a.targets.some(t=>b.targets.some(u=>u.id===t.id)))return false;
 const start=(a.next>b.next?a.next:b.next).slice(0,10);
 const end=[a,b].map(r=>r.frequency==='once'?r.start:r.end??'9999-12-31').sort()[0];
 if(start>end)return false;
 if(a.frequency==='holiday'||b.frequency==='holiday')return a.frequency===b.frequency;
 if(a.time!==b.time)return false;
 if(a.frequency==='weekly'&&b.frequency==='weekly'&&!a.days.some(d=>b.days.includes(d)))return false;
 if(a.frequency==='monthly'&&b.frequency==='monthly'&&a.monthDay!==b.monthDay)return false;
 // Monthly vs weekly patterns repeat within the Gregorian 400-year cycle.
 const monthly=a.frequency==='monthly'?a:b.frequency==='monthly'?b:null;
 if(monthly){
  const month=Number(start.slice(0,4))*12+Number(start.slice(5,7))-1;
  for(let i=month;i<month+4800;i++){
   const day=new Date(Date.UTC(Math.floor(i/12),i%12,monthly.monthDay)).toISOString().slice(0,10);
   if(day>end)break;
   if(day>=start&&matches(a,day)&&matches(b,day))return true;
  }
  return false;
 }
 for(let i=0;i<7;i++){
  const day=addDays(start,i);
  if(day>end)break;
  if(matches(a,day)&&matches(b,day))return true;
 }
 return false;
}

export const due=(plan:Plan,at:string)=>plan.rules.some(r=>r.active&&r.next&&r.next<=at)||plan.restores.some(r=>r.at<=at);

export function hasPending(plan:Plan,ids:string[],at:string){
 return plan.rules.some(r=>r.active&&r.next&&r.next<=at&&r.targets.some(t=>ids.includes(t.id)))||
  plan.restores.some(t=>t.at<=at&&ids.includes(t.id));
}

export function eligible(campaigns:BudgetCampaign[],target:Target){
 const c=campaigns.find(c=>c.id===target.id);
 return c&&!c.blocked&&c.budgetId===target.budgetId?c:null;
}

// Both the forecast and worker run this reducer. Only the worker can persist its result.
// Restore first, then apply the regular schedule, then start a holiday at the same minute.
export function advance(original:Plan,inventory:BudgetCampaign[],through:string){
 const plan=structuredClone(original);
 const values=new Map(inventory.map(c=>[c.id,c.cents]));
 const names=new Set<string>(),ruleIds=new Set<string>(),errors=new Set<string>();
 const events:{at:string;order:number;rule?:Rule;restore?:Restore}[]=[];
 const today=through.slice(0,10);
 for(const r of plan.rules){
  if(!r.active||!r.next||r.next>through)continue;
  const oneTime=r.frequency==='once'||r.frequency==='holiday';
  // For long outages we only need the last recurring slot for each rule, and any
  // currently running exception. Do not replay a backlog of financial mutations.
  let at=r.next;
  if(!oneTime&&at.slice(0,10)<addDays(today,-63)){
   at=nextSlot(r,addDays(today,-64)+'T23:59')??at;
  }
  ruleIds.add(r.id);
  if((r.end&&r.end<today)||(r.frequency==='once'&&r.start<today)){
   errors.add('Prazo encerrado para '+r.name);
  }else{
   events.push({at,order:r.frequency==='holiday'?2:1,rule:r});
   if(!oneTime){
    let next=nextSlot(r,at);
    while(next&&next<=through){events.push({at:next,order:1,rule:r});next=nextSlot(r,next);}
   }
  }
  r.next=nextSlot(r,through);
  if(!r.next)r.active=false;
 }
 for(const restore of plan.restores)if(restore.at<=through)events.push({at:restore.at,order:0,restore});
 events.sort((a,b)=>a.at.localeCompare(b.at)||a.order-b.order);
 for(const event of events){
  const {restore,rule}=event;
  if(restore){
   ruleIds.add(restore.ruleId);
   names.add('Retorno · '+restore.name);
   plan.restores=plan.restores.filter(item=>item!==restore);
   if(!eligible(inventory,restore)||restore.cents>plan.limit||values.get(restore.id)!==restore.expected)errors.add('Revise o retorno de '+restore.name);
   else values.set(restore.id,restore.cents);
   continue;
  }
  if(!rule)continue;
  names.add(rule.name);
  // The operator confirmed a single group. A changed link must not turn it into
  // a partial adjustment. Independent rules and due returns are still processed.
  const invalid=rule.targets.some(t=>{
   const pending=plan.restores.find(item=>item.id===t.id);
   return !eligible(inventory,t)||(pending&&(pending.budgetId!==t.budgetId||rule.frequency==='holiday'))||
    (rule.frequency==='holiday'&&values.get(t.id)!>plan.limit);
  });
  if(invalid||rule.cents>plan.limit||!Number.isSafeInteger(rule.cents)||rule.cents<=0){
   errors.add('Regra “'+rule.name+'” ignorada para todo o grupo. Revise vínculos, exceções e limite.');
   continue;
  }
  for(const t of rule.targets){
   const pending=plan.restores.find(item=>item.id===t.id);
   if(pending){
    pending.cents=rule.cents;
    continue;
   }
   if(rule.frequency==='holiday'){
    const base=values.get(t.id)!;
    plan.restores.push({...t,at:addDays(rule.end!,1)+'T00:00',cents:base,expected:rule.cents,ruleId:rule.id,name:rule.name});
   }
   values.set(t.id,rule.cents);
  }
 }
 const changes:Adjustment[]=inventory.filter(c=>values.get(c.id)!==c.cents).map(c=>({
  id:c.id,budgetId:c.budgetId,name:c.name,before:c.cents,after:values.get(c.id)!
 }));
 return {plan,changes,ruleIds:[...ruleIds],names:[...names],errors:[...errors]};
}
