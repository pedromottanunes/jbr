import {useMemo,useState} from 'react';
import {CalendarDays,ChevronLeft,ChevronRight,Info,X} from 'lucide-react';
import {addDays,advance,brl,conflict,dateBR,dayNumber,eligible,nextSlot,weekdays,
 type BudgetCampaign,type Plan,type Rule} from '../../shared/budget-rules';

export const budgetModels=[
 {name:'Aumentar segunda',label:'Segunda',days:[1],cents:15000},
 {name:'Diminuir quinta',label:'Quinta',days:[4],cents:10000},
 {name:'Diminuir final de semana',label:'Sáb e dom',days:[6,0],cents:1000}
];

// Examples are local forecast inputs only. They are never sent as commands.
export function exampleRules(plan:Plan,now:string,inventory:BudgetCampaign[]){
 const targets=inventory.filter(c=>!c.blocked).map(({id,budgetId})=>({id,budgetId}));
 const rules=budgetModels.map(({name,days,cents},i):Rule=>({
  id:'model-'+i,name,targets,days,cents,frequency:'weekly',time:'00:00',monthDay:1,
  start:now.slice(0,10),end:null,active:false,next:null,updatedAt:'',updatedBy:''
 }));
 return simulateRules({...plan,rules},now,inventory,true);
}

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

export function BudgetForecast({plan,inventory,now,trial,example=false,onExit}:{
 plan:Plan;inventory:BudgetCampaign[];now:string;trial?:Rule;example?:boolean;onExit?:()=>void;
}){
 const [paused,setPaused]=useState(false);
 const today=now.slice(0,10);
 const [offset,setOffset]=useState(()=>{
  const next=trial&&nextSlot(trial,now);
  if(!next)return 0;
  const weeks=Math.floor((Date.parse(next.slice(0,10))-Date.parse(today))/604800000);
  return weeks>0&&weeks<=52?weeks*7:0;
 });
 const [detail,showDetail]=useState<number|null>(null);
 const hasPaused=!trial&&plan.rules.some(r=>!r.active&&nextSlot(r,now)&&!plan.restores.some(t=>t.ruleId===r.id));
 const {days,errors}=useMemo(()=>{
  const sim=example?exampleRules(plan,now,inventory):simulateRules(plan,now,inventory,paused&&hasPaused,trial);
  const days=forecast(sim.plan,inventory,today,Math.max(30,offset+7));
  return {days,errors:[...new Set([...sim.errors,...days.flatMap(d=>d.errors)])]};
 },[plan,inventory,now,paused,hasPaused,trial,example,today,offset]);
 const week=days.slice(offset,offset+7);
 const total=(items:typeof days)=>brl(items.reduce((s,d)=>s+d.total,0));
 const changeWeek=(n:number)=>{setOffset(n);showDetail(null);};
 const simulated=example||paused&&hasPaused;
 const range=dateBR(week[0].day).slice(0,5)+' a '+dateBR(week[6].day).slice(0,5);
 const [page,setPage]=useState(0);
 const all=week[0].campaigns.length;
 const first=Math.max(0,Math.min(Math.ceil(all/3)-1,page))*3;
 const visible=week[0].campaigns.slice(first,first+3);
 const title=trial?'Simulação da regra':example?'Simulação dos 3 modelos':simulated?'Simulação com pausadas':'Previsão de orçamento';
 const selected=detail===null?null:week[detail];
 const hasRules=plan.rules.some(r=>r.active)||plan.restores.length>0;
 return <section className={'br-forecast'+(trial?' br-trial':' panel')+(simulated?' br-simulated':'')}>
  <div className="br-forecast-head">
   <h2><CalendarDays/>{title}</h2>
   <div className="br-range"><button aria-label="Semana anterior" disabled={!offset} onClick={()=>changeWeek(offset-7)}><ChevronLeft/></button>
    <b aria-live="polite">{range}</b>
    <button aria-label="Próxima semana" disabled={offset>=364} onClick={()=>changeWeek(offset+7)}><ChevronRight/></button></div>
   <div className="br-totals"><span>7 dias exibidos <b>{total(week)}</b></span><span>Próximos 30 dias <b>{total(days.slice(0,30))}</b></span></div>
  </div>
  {errors.length>0&&<p className="br-alert">{errors.join(' ')} Confira as regras antes de usar a projeção.</p>}
  <table className="br-calendar" aria-label={title+' de '+range}>
   <thead><tr><th scope="col">Campanha</th>{week.map((d,i)=>
    <th scope="col" className={d.day===today?'br-today':''} key={d.day}>
     {d.names.length||d.holiday?<button type="button" aria-expanded={detail===i} title="Ver programação do dia" onClick={()=>showDetail(detail===i?null:i)}>
      {d.day===today?'Hoje':weekdays[dayNumber(d.day)]} {dateBR(d.day).slice(0,5)}<Info/>
     </button>:<>{d.day===today?'Hoje':weekdays[dayNumber(d.day)]} {dateBR(d.day).slice(0,5)}</>}
    </th>)}</tr></thead>
   <tbody>{visible.map((c,index)=><tr key={c.id}>
    <th scope="row" title={c.name+' · '+c.id}>{c.name}{c.status==='PAUSED'&&' (pausada)'}</th>
    {week.map(d=><td key={d.day} className={d.day===today?'br-today':''}>{brl(d.campaigns[first+index].cents)}</td>)}
   </tr>)}</tbody>
   <tfoot><tr><th scope="row">{all>visible.length?'Total de '+all+' campanhas':'Total por dia'}</th>
    {week.map(d=><td key={d.day} className={d.day===today?'br-today':''}>{brl(d.total)}</td>)}</tr></tfoot>
  </table>
  <div className="br-agenda">{week.map((d,i)=><button key={d.day} type="button" aria-expanded={detail===i} onClick={()=>showDetail(detail===i?null:i)}>
   <span>{d.day===today?'Hoje':weekdays[dayNumber(d.day)]} · {dateBR(d.day).slice(0,5)}</span>
   <small>{d.holiday?'Exceção':d.names.length?'Programado':''}</small><b>{brl(d.total)}</b><Info/>
  </button>)}</div>
  {selected&&<div className="br-breakdown">
   <strong>{dateBR(selected.day)}</strong>
   {selected.names.length>0&&<span>{selected.names.join(' · ')}</span>}
   {selected.holiday&&<span>Exceção em vigor</span>}
   {selected.campaigns.map(c=><span key={c.id}>{c.name} <b>{brl(c.cents)}</b></span>)}
   <button aria-label="Fechar detalhes do dia" onClick={()=>showDetail(null)}><X/></button>
  </div>}
  <div className="br-split br-caption">
   <small>{all>visible.length&&'Totais de todas as campanhas. '}{!trial&&inventory.some(c=>c.status==='PAUSED'&&!c.blocked)&&'Inclui campanhas pausadas. '}{example?'Exemplo com os três modelos aplicados a partir do próximo horário. Nenhuma regra foi salva.':
    simulated?'Esta simulação inclui regras pausadas. A programação do Google permanece igual.':
    trial?'Estimativa ao fim do dia se esta regra estiver ativa. Os totais incluem as campanhas pausadas.':
    !hasRules?'Sem regras ativas no CRM, a previsão repete os valores atuais. Mudanças externas ficam de fora.':
    'Valores ao fim do dia. O gasto real pode variar.'}</small>
   {all>3&&<div className="br-range">
    <button aria-label="Campanhas anteriores" disabled={!first} onClick={()=>setPage(first/3-1)}><ChevronLeft/></button>
    <b>{first+1}–{first+visible.length} de {all}</b>
    <button aria-label="Próximas campanhas" disabled={first+3>=all} onClick={()=>setPage(first/3+1)}><ChevronRight/></button></div>}
   {example?<button className="br-text br-mobile-exit" onClick={onExit}><X/>Sair da simulação</button>:
    hasPaused&&<label className="br-check"><input type="checkbox" checked={paused} onChange={e=>{setPaused(e.target.checked);showDetail(null);}}/>Simular também as pausadas</label>}
  </div>
 </section>;
}
