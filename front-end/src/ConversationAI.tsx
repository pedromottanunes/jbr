import {useAccess} from './Auth';
import {useEffect,useRef,useState} from 'react';
import {date,labels,title} from './analysis-format';
import {AnalysisExport} from './AnalysisExport';
import type {AnalyzeProps} from './AnalyzeButton';
import {useQuery,useMutation,useQueryClient} from '@tanstack/react-query';
import {ChevronRight,ChevronLeft,Copy,Sparkles,X,ArrowLeft} from 'lucide-react';
import {Link} from 'react-router-dom';
import {ApiError,getJson,sendJson,formatNumber} from './api';
import {type Period,validPeriod} from '../../shared/period';
import {localDay} from '../../shared/business-hours';
import {type AnalysisPage,type Assessment,type Preview,type AnalysisJob,type AiFilter,type HistoryItem,criteria,aiPageSize,isBusy} from '../../shared/conversation-ai';


const url='/ai/analyses';
const usd=(v:number)=>v.toLocaleString('pt-BR',{style:'currency',currency:'USD',maximumFractionDigits:v&&v<.01?4:2});
const defaultDates=()=>({start:localDay(Date.now()-6*86400000),end:localDay(Date.now())});
export default function AnalysisWindow({chatId,label,period,close,saved}:AnalyzeProps&{close:()=>void;saved?:{item:HistoryItem;q:string}}){
 const dialog=useRef<HTMLDialogElement>(null);
 const [range,setRange]=useState(period??defaultDates);
 const [id,show]=useState(saved?.item.job.id??'');
 const individual=saved?!saved.item.job.period:!!chatId;
 const client=useQueryClient(),today=localDay(Date.now());
 const scope=chatId?{chatId}:range;
 const valid=!!chatId||validPeriod(range)&&range.end<=today;
 const query=useQuery({queryKey:['ai-preview',scope],enabled:valid&&!id,retry:false,refetchOnWindowFocus:false,
  queryFn:({signal})=>getJson<Preview>(url+'?'+new URLSearchParams(chatId?{chatId}:range),signal)});
 const preview=query.data;
 const start=useMutation({mutationFn:()=>sendJson<AnalysisJob>(url,'POST',{...scope,count:preview?.count,selection:preview?.selection,confirmed:true}),
  onSuccess:j=>{show(j.id);void client.invalidateQueries({queryKey:['ai-history']});void client.invalidateQueries({queryKey:['ai-preview']});},
  onError:()=>void query.refetch()});
 useEffect(()=>{
  const el=dialog.current!;
  el.showModal();
  return ()=>el.close();
 },[]);
 const live=preview?.recent.find(j=>isBusy(j)&&(chatId||j.period?.start===range.start&&j.period.end===range.end));
 return <dialog ref={dialog} aria-labelledby="ai-title" className={'ai-dialog'+(id?' ai-wide':'')}
  onCancel={e=>{e.preventDefault();close();}} onClick={e=>e.stopPropagation()}>
  <header className="ai-header"><Sparkles size={24}/><div><h2 id="ai-title">{individual?'Análise da conversa':'Análise por período'}</h2>
  <small>{saved?[saved.item.label,'Criada em '+date(saved.item.job.createdAt)].filter(Boolean).join(' · '):label||'Conversas da Umbler · Horário de Brasília'}</small></div><button aria-label="Fechar análise" onClick={close}><X size={21}/></button></header>
  {id?<Results jobId={id} clientName={saved?.item.job.period?saved.q:''} back={saved?close:()=>{show('');start.reset();void client.invalidateQueries({queryKey:['ai-preview']});}}/>:<div className="ai-body">
   {!chatId&&<div className="ai-dates">{(['start','end'] as const).map(k=><label key={k}>{k==='start'?'De':'Até'}
    <input type="date" value={range[k]} max={today} disabled={start.isPending}
     onChange={e=>{start.reset();setRange({...range,[k]:e.target.value});}}/></label>)}</div>}
   {!valid?<p role="alert">Escolha até 366 dias, sem datas futuras.</p>:query.isError?<p role="alert">Não foi possível consultar a seleção. <button onClick={()=>void query.refetch()}>Tentar novamente</button></p>:
    !preview?<p role="status">Conferindo atendimentos…</p>:<>
     <div className="ai-preview"><b>{chatId?'Histórico disponível deste atendimento':formatNumber(preview.count)+(preview.count===1?' conversa encontrada':' conversas encontradas')}</b>
      <span>{chatId?'Resumo, avaliação e sugestão de resposta.':'Todos os atendimentos com mensagens sincronizadas no período, inclusive os que começaram antes.'}</span>
      {preview.enabled&&preview.count>0&&<small>Estimativa de {usd(preview.estimate)} · Uso mensal estimado {usd(preview.spent)} de {usd(preview.monthlyLimit)}</small>}
     </div>
     {preview.enabled?<p className="ai-sub">O CRM mascara dados pessoais conhecidos antes de enviar o texto à DeepSeek. Outros dados podem aparecer no texto livre. Notas privadas, áudios e anexos ficam de fora. Nenhuma mensagem será enviada ao cliente.</p>:
       <p role="status" className="ai-warning">A análise com IA ainda não está habilitada no servidor. Solicite a ativação ao administrador.</p>}
     {preview.enabled&&preview.spent>=preview.monthlyLimit&&<p className="ai-warning">Limite mensal de IA atingido.</p>}
     {start.error&&<p role="alert">{start.error instanceof ApiError?start.error.message:'Confira as análises recentes antes de tentar novamente.'}</p>}
     {live?<button className="ai-action" onClick={()=>show(live.id)}>Acompanhar análise <ChevronRight size={16}/></button>:
       <button className="ai-action" disabled={!preview.enabled||!preview.count||start.isPending||query.isFetching||preview.spent>=preview.monthlyLimit} onClick={()=>start.mutate()}>
        <Sparkles size={16}/>{start.isPending?'Iniciando…':chatId?'Analisar conversa':'Analisar período'}</button>}
     {preview.recent.length>0&&<section className="ai-recent"><h3>Análises recentes</h3>{preview.recent.map(j=>
      <button key={j.id} disabled={start.isPending} onClick={()=>show(j.id)}><span><b>{j.period?title(j.period):date(j.createdAt)}</b>
       <small>{j.period?date(j.createdAt)+' · ':''}{labels[j.state]}{j.period?' · '+j.stats.analyzed+' de '+j.total+' analisadas':''}</small></span><ChevronRight size={17}/></button>)}</section>}
    </>}
  </div>}
 </dialog>;
}

function Results({jobId,back,clientName}:{jobId:string;back:()=>void;clientName?:string}){
 const {can}=useAccess();
 const [search,setSearch]=useState(clientName??'');
 const [page,setPage]=useState(0),[filter,setFilter]=useState<AiFilter|undefined>(clientName?undefined:'all');
 const query=useQuery({queryKey:['ai-job',jobId,filter,page,search],retry:1,
  queryFn:({signal})=>getJson<AnalysisPage>(url+'/'+jobId+'?'+new URLSearchParams({page:String(page),...(filter?{filter}:{}),...(search?{q:search}:{})}),signal),
  refetchInterval:q=>q.state.status==='success'&&q.state.data?.enabled&&isBusy(q.state.data.job)?4000:false});
 const cancel=useMutation({mutationFn:()=>sendJson(url+'/'+jobId+'/cancel','POST',{}),onSettled:()=>void query.refetch()});
 const result=query.data,job=result?.job,s=job?.stats;
 const change=(f:AiFilter)=>{setFilter(f);setPage(0);};
 return <div className="ai-body ai-results"><div className="ai-row"><button onClick={back}><ArrowLeft size={15}/> Voltar</button>
  {job&&!isBusy(job)&&result&&(job.period?job.done>0:!!result.items[0]?.result)&&
   <AnalysisExport job={job} individual={job.period?undefined:result.items[0]}/>}
  {job&&isBusy(job)&&can(job.period?'aiPeriodCreate':'aiSingleCreate')&&<button disabled={cancel.isPending} onClick={()=>cancel.mutate()}>Cancelar análise</button>}</div>
  {query.isError&&<p role="alert">Falha ao consultar a análise. <button onClick={()=>void query.refetch()}>Atualizar</button></p>}
  {cancel.error&&job&&isBusy(job)&&<p role="alert">Não foi possível cancelar. Tente novamente.</p>}
  {query.isPending&&<p>Carregando análise…</p>}
  {job&&s&&result&&<>
   <div className="ai-run" role="status"><b>{job.period?title(job.period)+' · ':''}{labels[job.state]}</b>
    <span>{job.period?job.done+' de '+job.total+' processadas · ':''}{!job.cost&&s.reused?'Resultado reutilizado':usd(job.cost)+' estimados'}</span>
    {isBusy(job)&&(result.enabled?<><progress value={job.done} max={job.total}/><small>Você pode fechar e acompanhar em Análises recentes.</small></>:
     <small>A integração está desativada.</small>)}
    {job.note&&<span>{job.note}</span>}
   </div>
   {job.period&&<>
    <div className="ai-metrics">{([['all','Analisadas',s.analyzed],['high','Interesse alto',s.high],['proposals','Em proposta',s.proposals],
     ['recoverable','Retomada alta',s.recoverable],['issues','Sem análise',s.empty+s.failed]] as const).map(([k,l,v])=>
      <button key={k} aria-pressed={filter===k} onClick={()=>change(k)}><b>{v}</b>{l}</button>)}</div>
    <small>{s.partial} com histórico parcial · {s.empty} sem texto disponível · {s.failed} {s.failed===1?'falha':'falhas'} · {s.reused} {s.reused===1?'reutilizada':'reutilizadas'}</small>
    {job.executive&&<section className="ai-insight"><b>Resumo do período</b><p>{job.executive.insight}</p><p><strong>Próximo passo</strong> · {job.executive.action}</p></section>}
    {s.analyzed>0&&<Overview stats={s}/>}
   </>}
   {search&&<div className="ai-row ai-client-filter"><span>Lista filtrada por <b>{search}</b>. Indicadores do período completo.</span>
    <button onClick={()=>{setSearch('');change('all');}}>Ver todas</button></div>}
   {result.items.map(row=>{
    const body=row.result?<Detail value={row.result} partial={row.partial}/>:<p className="ai-warning">{row.issue}</p>;
    return job.period?<details className="ai-item" key={row.chatId}><summary><b>{row.label}</b><span>{row.result?row.result.service+' · '+row.result.stage:'Sem análise'}</span></summary>
      {body}<div className="ai-row ai-case-links">{can('leads')&&<Link to={'/leads?'+new URLSearchParams({chat:row.chatId})}>Abrir ficha do lead</Link>}{row.result&&<AnalysisExport job={job} individual={row}/>}</div></details>:<div key={row.chatId}>{body}</div>;
   })}
   {!result.matches&&job.done>0&&<p>{!search&&filter==='all'&&!s.analyzed?'Veja os motivos em Sem análise.':'Nenhuma conversa neste filtro.'}</p>}
   {result.matches>aiPageSize&&<div className="ai-paging"><button aria-label="Anterior" disabled={page===0} onClick={()=>setPage(page-1)}><ChevronLeft size={16}/></button>
    {page+1} de {Math.ceil(result.matches/aiPageSize)}<button aria-label="Próxima" disabled={(page+1)*aiPageSize>=result.matches} onClick={()=>setPage(page+1)}><ChevronRight size={16}/></button></div>}
  </>}
 </div>;
}

function Overview({stats:s}:{stats:AnalysisJob['stats']}){
 const gaps=criteria.map((label,i)=>({label,n:s.gaps[i]})).sort((a,b)=>b.n-a.n);
 const objections=Object.entries(s.objections).filter(([k])=>k!=='Nenhum identificado').sort((a,b)=>b[1]-a[1]);
 return <div className="ai-overview">
  <div><small>Qualidade média</small><b>{s.scored?(s.scoreSum/s.scored).toFixed(1).replace('.',',')+' / 10 · '+s.scored+(s.scored===1?' avaliação':' avaliações'):'Sem nota'}</b></div>
  <div><small>Objeção mais citada</small><b>{objections.length?objections[0].join(' · '):'Sem evidência'}</b></div>
  <div><small>Ponto de atenção</small><b>{gaps[0].n?gaps[0].label+' · '+gaps[0].n:'Nenhuma falha identificada'}</b></div>
  <details><summary>Ver etapas e objeções</summary>{[s.stages,s.objections].map((map,i)=><p key={i}>{Object.entries(map).map(([k,n])=>k+' ('+n+')').join(' · ')}</p>)}</details>
 </div>;
}
function Detail({value:v,partial}:{value:Assessment;partial:boolean}){
 const [notice,setNotice]=useState('');
 async function copy(){
  try{await navigator.clipboard.writeText(v.suggestion);setNotice('Mensagem copiada.');}
  catch{setNotice('Selecione o texto para copiar.');}
 }
 return <section className="ai-detail">
  {partial&&<p className="ai-warning">Análise parcial. Parte do histórico ou da mídia ficou fora da leitura.</p>}
  <h3>Resumo</h3><p>{v.summary}</p>
  <dl>{[['Serviço',v.service],['Etapa',v.stage],['Interesse',v.interest],['Potencial de retomada',v.recovery],
    ['Objeção',v.objection],['Qualidade',v.score===null?'Sem nota':v.score.toFixed(1).replace('.',',')+' / 10']].map(([k,val])=>
    <div key={k}><dt>{k}</dt><dd>{val}</dd></div>)}</dl>
  <div className="ai-insight"><div><h3>Possível motivo de interrupção</h3><p>{v.reason}</p></div>
   <div><h3>O que melhorar</h3><p>{v.improvement}</p></div></div>
  {v.suggestion&&<div className="ai-suggestion"><h3>Próxima abordagem</h3><p>{v.suggestion}</p>
   <button onClick={()=>void copy()}><Copy size={15}/> Copiar mensagem</button><small role="status">{notice}</small></div>}
  <details><summary>Ver trechos e critérios da avaliação</summary>
   {v.evidence.map((e,i)=><blockquote key={i}><small>{e.actor} · {date(e.at)}</small>{e.text}</blockquote>)}
   <small>A nota considera pelo menos dois critérios avaliáveis, com o mesmo peso.</small>
   {criteria.map((label,i)=><div className="ai-row" key={label}>{label}<b>{v.checks[i]===null?'Sem evidência':v.checks[i]?'Atendido':'A melhorar'}</b></div>)}
  </details><small>Interpretação da IA. Confira os trechos antes de tomar decisões.</small>
 </section>;
}
