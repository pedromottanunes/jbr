import {randomUUID} from 'node:crypto';
import {addDays,brl,conflict,describeRule,eligible,hasPending,maxLimit,nextSlot,timeBR,
 type BudgetCampaign,type BudgetEvent,type Plan,type RequestCommand,type Rule,type RuleInput,type Target} from '../../../shared/budget-rules.js';
import {validCampaignId} from '../integrations/google-campaigns.js';

export class RuleError extends Error {
 constructor(message:string,readonly code=400){super(message);}
}
function check(value:unknown,message='Dados da regra inválidos.'):asserts value{
 if(!value)throw new RuleError(message);
}
const uuid=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
const date=(v:unknown):v is string=>typeof v==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(v)&&
 Number.isFinite(Date.parse(v))&&addDays(v,0)===v;
const cents=(v:number,limit:number)=>Number.isSafeInteger(v)&&v>0&&v<=limit;
function exact(obj:unknown,keys:string[]){
 check(obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k)));
}

export function validateEnvelope(body:RequestCommand,account:string){
 check(body&&typeof body==='object'&&body.confirmed===true&&body.accountId===account&&uuid(body.requestId)&&
  Number.isSafeInteger(body.revision)&&body.revision>=0,'Confira a conta e confirme a operação.');
 const common=['accountId','revision','requestId','confirmed','op'];
 if((body.op==='save'||body.op==='toggle')&&body.activate){
  check(typeof body.reviewedNext==='string','Revise a data da próxima execução antes de ativar.');
  common.push('reviewedNext');
 }
 switch(body.op){
  case 'limit':exact(body,[...common,'cents']);break;
  case 'manual':exact(body,[...common,'targets','cents']);break;
  case 'save':
   exact(body,[...common,'rule','activate',...('id'in body?['id']:[])]);
   check(typeof body.activate==='boolean'&&(!('id'in body)||uuid(body.id)));
   break;
  case 'toggle':exact(body,[...common,'id','activate']);check(uuid(body.id)&&typeof body.activate==='boolean');break;
  case 'delete':exact(body,[...common,'id']);check(uuid(body.id));break;
  default:throw new RuleError('Operação desconhecida.');
 }
}

function targets(items:Target[],inventory:BudgetCampaign[],manual=false){
 check(Array.isArray(items)&&items.length>0&&items.length<=50,'Escolha de 1 a 50 campanhas.');
 const selected=new Set<string>();
 return items.map(t=>{
  exact(t,manual?['id','budgetId','before']:['id','budgetId']);
  check(validCampaignId(t.id)&&validCampaignId(t.budgetId)&&!selected.has(t.id));
  selected.add(t.id);
  const c=eligible(inventory,t);
  if(!c)throw new RuleError('Uma campanha ou orçamento mudou. Atualize a lista e confira os vínculos.',409);
  return c;
 });
}

export function checkSchedule(r:RuleInput,limit:number){
 exact(r,['name','targets','cents','frequency','days','monthDay','time','start','end']);
 check(typeof r.name==='string'&&r.name.trim().length>0&&r.name.length<=80&&!/[\x00-\x1f]/.test(r.name),'Informe o nome da regra.');
 check(cents(r.cents,limit),'O valor deve ser positivo e respeitar o limite por campanha.');
 check(date(r.start)&&(r.end===null||date(r.end)&&r.end>=r.start),'Revise a vigência da regra.');
 check(typeof r.time==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(r.time),'Horário inválido.');
 check(['daily','weekly','monthly','once','holiday'].includes(r.frequency));
 check(Array.isArray(r.days)&&r.days.length<=7&&r.days.every(d=>Number.isInteger(d)&&d>=0&&d<=6)&&new Set(r.days).size===r.days.length);
 check(r.frequency!=='weekly'||r.days.length,'Selecione pelo menos um dia da semana.');
 check(Number.isInteger(r.monthDay)&&r.monthDay>=1&&r.monthDay<=31,'Dia do mês inválido.');
 if(r.frequency==='holiday')check(r.end&&r.time==='00:00','A exceção precisa ter início e fim.');
 if(r.frequency==='once')check(r.end===r.start);
}

export function commandPlan(plan:Plan,cmd:RequestCommand,inventory:BudgetCampaign[],actor:string,now:string,at:string){
 validateEnvelope(cmd,plan.accountId);
 if(plan.revision!==cmd.revision)throw new RuleError('A programação foi atualizada. Recarregue antes de confirmar.',409);
 const next=structuredClone(plan);
 const event:BudgetEvent={id:cmd.requestId,at,actor,label:'',detail:'',changes:[],outcome:'saved',ruleIds:[]};
 if(cmd.op==='limit'){
  check(cents(cmd.cents,maxLimit),'Informe um limite entre R$ 0,01 e '+brl(maxLimit)+'.');
  check(!plan.rules.some(r=>r.active&&r.cents>cmd.cents)&&!plan.restores.some(t=>t.cents>cmd.cents),
   'O limite precisa cobrir as regras ativas e os retornos de exceções.');
  event.label='Limite por campanha';event.detail=brl(plan.limit)+' → '+brl(cmd.cents);next.limit=cmd.cents;
 }else if(cmd.op==='manual'){
  check(cents(cmd.cents,plan.limit),'Valor acima do limite ou inválido.');
  event.label='Ajuste imediato';
  const selected=targets(cmd.targets,inventory,true);
  if(hasPending(plan,selected.map(c=>c.id),now))throw new RuleError('Aguarde a execução pendente e confira o orçamento antes de ajustar.',409);
  event.changes=selected.map((c,i)=>{
   check(!plan.restores.some(t=>t.id===c.id),'Existe uma exceção em vigor para esta campanha.');
   if(cmd.targets[i].before!==c.cents)throw new RuleError('O orçamento mudou no Google. Atualize e confirme os novos valores.',409);
   return {id:c.id,name:c.name,budgetId:c.budgetId,before:c.cents,after:cmd.cents};
  }).filter(c=>c.before!==c.after);
  check(event.changes.length>0,'O orçamento já está nesse valor.');
  event.detail=brl(cmd.cents)+' por campanha';
 }else{
  const current=next.rules.find(r=>r.id===cmd.id);
  if(cmd.id&&!current)throw new RuleError('Regra não encontrada.',404);
  if(current&&plan.restores.some(t=>t.ruleId===current.id))throw new RuleError('A exceção está em vigor. O retorno programado será preservado.',409);
  if(cmd.op==='delete'){
   next.rules=next.rules.filter(r=>r.id!==cmd.id);
   event.label='Regra excluída';event.detail=current!.name+' · '+brl(current!.cents);
   event.ruleIds=[cmd.id];
  }else{
   if(!current)check(plan.rules.length<100,'Limite de 100 regras por conta.');
   if(cmd.op==='save')checkSchedule(cmd.rule,next.limit);
   const input=cmd.op==='save'?cmd.rule:current!;
   const selected=cmd.op==='save'||cmd.activate?targets(input.targets,inventory):[];
   const rule:Rule={...input,id:current?.id??randomUUID(),name:input.name.trim(),active:cmd.activate,
    next:cmd.activate?nextSlot(input,now):null,updatedAt:at,updatedBy:actor};
   if(rule.active){
    check(rule.next,'Escolha uma data e horário futuros para a próxima execução.');
    if(rule.next!==cmd.reviewedNext)throw new RuleError('O horário revisado já passou ou mudou. Confira a próxima execução antes de ativar.',409);
    check(cents(rule.cents,next.limit),'O valor supera o limite por campanha.');
    if(rule.frequency==='holiday')check(selected.every(c=>c.cents<=next.limit),'O valor de retorno excede o limite.');
    const other=plan.rules.find(r=>r.id!==rule.id&&conflict(rule,r));
    if(other)throw new RuleError('Conflito com “'+other.name+'”. Altere o horário, o período ou as campanhas.',409);
    if(rule.frequency==='holiday'&&plan.restores.some(t=>t.at>rule.next!&&rule.targets.some(c=>c.id===t.id)))
     throw new RuleError('A exceção coincide com outra que já está em vigor.',409);
   }
   if(current)next.rules[next.rules.indexOf(current)]=rule;else next.rules.push(rule);
   event.label=cmd.op==='toggle'?(rule.active?'Regra ativada':'Regra pausada'):current?'Regra editada':'Regra criada';
   event.detail=[rule.name,describeRule(rule),(current&&current.cents!==rule.cents?brl(current.cents)+' → ':'')+brl(rule.cents),
    rule.active?'Próxima em '+timeBR(rule.next!):'Pausada',selected.map(c=>c.name).join(', ')].filter(Boolean).join(' · ');
   event.ruleIds=[rule.id];
  }
 }
 return {plan:next,event};
}
