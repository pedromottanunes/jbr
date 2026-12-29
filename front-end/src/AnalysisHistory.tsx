import {useAccess} from './Auth';
import {useEffect,useRef,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {ArrowLeftRight,CalendarDays,ChevronLeft,ChevronRight,History,MessagesSquare,Search,X} from 'lucide-react';
import {aiPageSize,isBusy,type AnalysisHistory as HistoryPage,type AnalysisJob,type HistoryItem,type HistoryType} from '../../shared/conversation-ai';
import {AnalyzeButton} from './AnalyzeButton';
import AnalysisWindow from './ConversationAI';
import {AnalysisExport} from './AnalysisExport';
import {comparison,date,labels,score,title} from './analysis-format';
import {getJson,formatNumber} from './api';
import {useDebouncedValue} from './useDebouncedValue';
import './analysis-history.css';

const tabs={all:'Todas',period:'Por período',single:'Individuais'};
const canCompare=(job:AnalysisJob)=>!!job.period&&job.state==='complete'&&job.stats.analyzed>0;

function Comparison({first,second,close}:{first:AnalysisJob;second:AnalysisJob;close:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const el=dialog.current!;el.showModal();return ()=>el.close();},[]);
 return <dialog className="ai-dialog ah-compare" ref={dialog} aria-labelledby="compare-title" onCancel={e=>{e.preventDefault();close();}}>
  <header className="ai-header"><ArrowLeftRight size={22}/><div><h2 id="compare-title">Comparar períodos</h2>
   <small>Resultados salvos · Horário de Brasília</small></div>
   <button aria-label="Fechar comparação" onClick={close}><X size={20}/></button></header>
  <div className="ai-body">
   <table><thead><tr><th>Indicador</th>{[first,second].map(j=><th key={j.id}>{title(j.period!)}<small>Criada em {date(j.createdAt)}</small></th>)}</tr></thead>
    <tbody>{comparison(first,second).map(([k,a,b])=><tr key={k}><th scope="row">{k}</th><td>{a}</td><td>{b}</td></tr>)}</tbody>
   </table>
   <small>Os percentuais consideram as conversas analisadas de cada período. As categorias podem se sobrepor.</small>
   <div className="ai-row"><button onClick={close}>Voltar ao histórico</button><AnalysisExport job={first} other={second}/></div>
  </div>
 </dialog>;
}

export default function AnalysisHistory(){
 const {can}=useAccess(),both=can('aiSingle')&&can('aiPeriod');
 const initial=both?'all':can('aiSingle')?'single':'period';
 const client=useQueryClient();
 const [type,setType]=useState<HistoryType>(initial),[page,setPage]=useState(0);
 const [input,setInput]=useState(''),[from,setFrom]=useState(''),[to,setTo]=useState('');
 const [opened,setOpened]=useState<{item:HistoryItem;q:string}|null>(null);
 const [selection,setSelection]=useState<AnalysisJob[]|null>(null);
 const q=useDebouncedValue(input.trim()),invalid=!!(from&&to&&from>to);
 const pendingSearch=q!==input.trim();
 const params=new URLSearchParams({type,page:String(page)});
 if(from)params.set('from',from);
 if(to)params.set('to',to);
 if(q)params.set('q',q);
 const history=useQuery({queryKey:['ai-history',type,from,to,q,page],retry:1,enabled:!invalid&&!pendingSearch,
  queryFn:({signal})=>getJson<HistoryPage>('/ai/history?'+params,signal),
  refetchInterval:query=>query.state.status==='success'&&query.state.data?.enabled&&query.state.data.items.some(i=>isBusy(i.job))?8000:false});
 const data=history.data,total=data?.total??0;
 function switchTab(t:HistoryType){setType(t);setPage(0);setSelection(null);}
 function clear(){setFrom('');setTo('');setInput('');setPage(0);}
 function compare(){setSelection([]);setPage(0);setType('period');}
 function choose(item:HistoryItem){
  if(!selection){setOpened({item,q});return;}
  if(!canCompare(item.job))return;
  setSelection(selection[0]?.id===item.job.id?[]:[...selection,item.job]);
 }
 function close(){setOpened(null);void client.invalidateQueries({queryKey:['ai-history']});}
 const hasFilters=!!(from||to||input);
 return <section className="ah-page">
  <header className="page-header ah-title">
   <h1>Análises IA</h1>
   <div className="ah-buttons">
    {can('aiPeriod')&&<button className="ah-secondary" aria-pressed={!!selection} onClick={()=>selection?setSelection(null):compare()}>
     <ArrowLeftRight size={16}/>{selection?'Cancelar comparação':'Comparar períodos'}</button>}
    <AnalyzeButton/>
   </div>
  </header>
  <div className="ah-panel">
   <div className="ah-heading">
    <h2><History size={19}/> Histórico</h2>
    {both?<div className="ah-tabs" role="group" aria-label="Tipo de análise">{(Object.keys(tabs) as HistoryType[]).map(t=>
     <button key={t} aria-pressed={type===t} onClick={()=>switchTab(t)}>{tabs[t]}</button>)}</div>:<span>{tabs[type]}</span>}
   </div>
   {selection&&<div className="ah-picker" role="status">{selection.length?
    <><b>{title(selection[0].period!)}</b> Selecione o segundo período. <button onClick={()=>setSelection([])}>Trocar primeiro</button></>:
    'Selecione duas análises por período concluídas e com resultados.'}</div>}
   <div className="ah-filters">
    <label className="ah-search"><Search size={18}/><input type="search" value={input} maxLength={80} aria-label="Buscar cliente" placeholder="Buscar por nome ou telefone"
     onChange={e=>{setInput(e.target.value);setPage(0);}}/></label>
    <label>Criada de<input type="date" value={from} onChange={e=>{setFrom(e.target.value);setPage(0);}}/></label>
    <label>Até<input type="date" value={to} min={from} onChange={e=>{setTo(e.target.value);setPage(0);}}/></label>
    {hasFilters&&<button className="ah-clear" onClick={clear}>Limpar</button>}
   </div>
   {invalid?<p className="ah-state" role="alert">A data final deve ser igual ou posterior à inicial.</p>:
    history.isError?<div className="ah-state" role="alert">Não foi possível carregar o histórico. <button className="ah-secondary" onClick={()=>void history.refetch()}>Tentar novamente</button></div>:
    !data||pendingSearch?<p className="ah-state" role="status">Buscando análises…</p>:
    !total?<div className="ah-state"><History size={28}/><strong>{hasFilters||type!==initial?'Nenhuma análise encontrada':'Nenhuma análise salva ainda'}</strong>
     {hasFilters||type!==initial?<button className="ah-secondary" onClick={()=>{clear();switchTab(initial);}}>Ver todo o histórico</button>:
      <span>Os resultados das análises ficam salvos aqui.</span>}</div>:
    <>
     <div className="ah-columns ah-legend" aria-hidden="true"><span>Análise</span><span>Criada em</span><span>Analisadas</span><span>Qualidade</span><span>Status</span><span/></div>
     {data.items.map(item=>{
      const {job:j}=item,period=j.period,selected=selection?.[0]?.id===j.id,Icon=period?CalendarDays:MessagesSquare;
      return <button key={j.id} className="ah-columns ah-line" disabled={!!selection&&!canCompare(j)}
       aria-pressed={selection?selected:undefined} onClick={()=>choose(item)}>
       <span className="ah-name"><span className={period?'ah-calendar':'ah-message'}><Icon size={18}/></span>
        <span><b>{period?title(period):item.label}</b><small>{period?'Por período':'Individual'}</small></span></span>
       <span className="ah-time">{date(j.createdAt)}</span>
       <span className="ah-count">{formatNumber(j.stats.analyzed)} de {formatNumber(j.total)}<small> analisadas</small></span>
       <span className="ah-score"><small>Qualidade </small>{score(j.stats)}</span>
       <span className={'ah-status ah-'+j.state}>{labels[j.state]}</span>
       <span className="ah-open">{selection&&!canCompare(j)?'Indisponível':<>
        {selection?selected?'Selecionada':'Selecionar':isBusy(j)?'Acompanhar':'Abrir'}<ChevronRight size={16}/></>}</span>
      </button>;
     })}
     <footer className="ah-footer"><span>{formatNumber(total)} {total===1?'análise':'análises'} · Horário de Brasília</span>
      {total>aiPageSize&&<div className="ah-buttons">
       <button className="ah-secondary" aria-label="Página anterior" disabled={!page} onClick={()=>setPage(page-1)}><ChevronLeft size={16}/></button>
       <span>{page+1} de {Math.ceil(total/aiPageSize)}</span>
       <button className="ah-secondary" aria-label="Próxima página" disabled={(page+1)*aiPageSize>=total} onClick={()=>setPage(page+1)}><ChevronRight size={16}/></button>
      </div>}
     </footer>
    </>}
  </div>
  {opened&&<AnalysisWindow saved={opened} close={close}/>}
  {selection?.length===2&&<Comparison first={selection[0]} second={selection[1]} close={()=>setSelection(null)}/>}
 </section>;
}
