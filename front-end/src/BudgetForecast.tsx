import {useMemo,useState} from 'react';
import {CalendarDays,ChevronLeft,ChevronRight} from 'lucide-react';
import {addDays,advance,brl,conflict,dateBR,dayNumber,eligible,nextSlot,weekdays,
 type BudgetCampaign,type Plan,type Rule} from '../../shared/budget-rules';

export function simulateRules(plan:Plan,now:string,inventory:BudgetCampaign[],includePaused:boolean,trial?:Rule){
 const rules=plan.rules.filter(r=>r.active&&r.id!==trial?.id);
 const errors:string[]=[];
 const candidates=trial?[trial]:includePaused?plan.rules.filter(r=>!r.active&&!plan.restores.some(t=>t.ruleId===r.id)):[];
 for(const r of candidates){
  const rule={...r,active:true,next:nextSlot(r,now)};
  if(!rule.next)continue;
  if(rule.cents>plan.limit||rule.targets.some(t=>!eligible(inventory,t))){
   errors.push('Revise as campanhas e o valor de “'+r.name+'”.');continue;
  }
  const other=rules.find(a=>conflict(a,rule));
  if(other||rule.frequency==='holiday'&&plan.restores.some(t=>t.at>rule.next!&&r.targets.some(c=>c.id===t.id))){
   errors.push('“'+r.name+'” conflita com '+(other?'“'+other.name+'”':'uma exceção em vigor')+'.');continue;
  }
  rules.push(rule);
 }
 return {plan:{...plan,rules},errors};
}

export function forecast(input:Plan,inventory:BudgetCampaign[],from:string,length:number){
 let plan:Plan={accountId:input.accountId,revision:input.revision,rules:input.rules,limit:input.limit,restores:input.restores};
 let campaigns=inventory.filter(c=>!c.blocked);
 return Array.from({length},(_,i)=>{
  const day=addDays(from,i);
  const result=advance(plan,campaigns,day+'T23:59');
  plan=result.plan;
  campaigns=campaigns.map(c=>{
   const change=result.changes.find(t=>t.id===c.id);
   return change?{...c,cents:change.after}:c;
  });
  return {day,campaigns,total:campaigns.reduce((sum,c)=>sum+c.cents,0),names:result.names,errors:result.errors,holiday:plan.restores.length>0};
 });
}

export function BudgetForecast({plan,inventory,now,trial}:{plan:Plan;inventory:BudgetCampaign[];now:string;trial?:Rule}){
 const [paused,setPaused]=useState(false);
 const [index,setIndex]=useState(0);
 const offset=Math.floor(index/7)*7;
 const today=now.slice(0,10);
 const {days,errors}=useMemo(()=>{
  const sim=simulateRules(plan,now,inventory,paused,trial);
  const days=forecast(sim.plan,inventory,today,Math.max(30,offset+7));
  return {days,errors:[...new Set([...sim.errors,...days.flatMap(d=>d.errors)])]};
 },[plan,inventory,now,paused,trial,today,offset]);
 const week=days.slice(offset,offset+7),picked=days[index];
 const total=(items:typeof days)=>brl(items.reduce((s,d)=>s+d.total,0));
 const max=Math.max(1,...week.map(d=>d.total));
 return <section className={trial?'br-forecast':'panel br-forecast'}>
  <div className="br-split"><h2><CalendarDays size={19}/>{trial?'Simulação da regra':'Calendário de orçamento'}</h2>
   {!trial&&plan.rules.some(r=>!r.active)&&<label className="br-check"><input type="checkbox" checked={paused} onChange={e=>setPaused(e.target.checked)}/>Simular também as pausadas</label>}
  </div>
  <div className="br-split br-period">
   <div className="br-actions"><button aria-label="Semana anterior" disabled={!offset} onClick={()=>setIndex(offset-7)}><ChevronLeft/></button>
    <b>{dateBR(week[0].day).slice(0,5)} a {dateBR(week[6].day).slice(0,5)}</b>
    <button aria-label="Próxima semana" disabled={offset>=364} onClick={()=>setIndex(offset+7)}><ChevronRight/></button></div>
   <div className="br-totals"><span>7 dias exibidos <b>{total(week)}</b></span><span>Próximos 30 dias <b>{total(days.slice(0,30))}</b></span></div>
  </div>
  {errors.length>0&&<p className="br-alert">{errors.join(' ')} Confira as regras antes de usar a projeção.</p>}
  <div className="br-week">{week.map((d,i)=><button key={d.day} aria-pressed={d===picked} onClick={()=>setIndex(offset+i)}>
   <span>{d.day===today?'Hoje':weekdays[dayNumber(d.day)]} · {dateBR(d.day).slice(0,5)}</span><b>{brl(d.total)}</b>
   <span className="br-track"><i style={{width:(d.total/max*100)+'%'}}/></span>
   <small>{d.holiday?'Exceção':d.names.length?'Programado':'Mantido'}</small>
  </button>)}</div>
  <div className="br-breakdown"><b>{dateBR(picked.day)}</b>{picked.campaigns.map(c=><span key={c.id}>{c.name} <b>{brl(c.cents)}</b></span>)}
   {picked.names.length>0&&<strong>{picked.names.join(' · ')}</strong>}</div>
  <small>Valores ao fim de cada dia, incluindo campanhas pausadas com orçamento individual. A projeção ignora automações externas e pode diferir do gasto real.</small>
 </section>;
}
