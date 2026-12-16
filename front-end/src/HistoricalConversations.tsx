import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Search } from 'lucide-react';
import { formatNumber, getJson } from './api';
import type { HistoricalReport, HistoricalCase, CaseIndex } from '../../shared/historical-report';

const fold = (s:string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const time = (s:string | null) => s ? new Date(s).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'}) : 'Sem registro';
const pageSize=15;

export function ConversationDetail({id,back,edition}:{id:string;back?:()=>void;edition:string}) {
  const q=useQuery({queryKey:['historical-case',edition,id],queryFn:({signal})=>getJson<HistoricalCase>('/historical-report/cases/'+encodeURIComponent(id),signal)});
  const r=q.data;
  return <section className="panel history-panel">{back && <button className="history-link" onClick={back}><ArrowLeft size={15}/> Voltar às conversas</button>}
    {q.isPending && <p role="status">Carregando conversa…</p>}
    {q.error && <p role="alert">Não foi possível abrir a conversa. <button onClick={()=>void q.refetch()}>Tentar novamente</button></p>}
    {r && <><h2>{r.name}</h2>
      {r.leadFirst && r.leadFirst!==r.first && <p><b>Primeiro contato do lead</b> · {time(r.leadFirst)}</p>}
      <p><b>Início desta conversa</b> · {time(r.first)} · {r.segment} · {r.origin}</p>
      <div className="history-case-meta"><div><b>Etapa alcançada</b><span>{r.covered?r.stage:'Histórico parcial'}</span></div><div><b>Última situação observada</b><span>{r.result}</span></div><div><b>Última mensagem</b><span>{time(r.last)} · {formatNumber(r.count)} mensagens no período</span></div></div>
      {r.cta && <p><b>Frase de abertura</b> · {r.cta}</p>}
      {r.flags.length>0 && <p><b>Temas identificados</b> · {r.flags.join(' · ')}</p>}
      {r.review && <p><b>Revisão até {time(r.reviewEnd)}</b> · {r.review}</p>}
      <h3>Trechos do atendimento</h3>{!r.evidence.length && <p>Sem trechos disponíveis nesta edição.</p>}
      {!!r.evidence.length && <div className="diagnosis-transcript">{r.evidence.map(e=><blockquote key={e.id} className={'diagnosis-quote '+(e.role==='Equipe JBR'?'actor-team':e.role==='Lead'?'actor-lead':'actor-bot')}><header><b>{e.role}</b><time>{time(e.at)}</time></header><p>{e.text || (e.audio?'Áudio sem transcrição':'Mensagem sem texto')}</p><details><summary>ID da mensagem</summary><code>{e.id}</code></details></blockquote>)}</div>}
      <details><summary>Referências da conversa</summary><p>Conversa {r.id} · Contato {r.contact || 'sem identificação'} · Primeira mensagem {r.firstId || 'sem identificação'}</p><p>{r.ad || 'Sem referência de anúncio verificada'} {r.adHost} {r.adId} · Etiqueta Google {r.googleTag?'presente':'sem registro'} · Etiqueta social {r.socialTag||'sem registro'}</p><p>{r.turn}</p></details>
    </>}</section>;
}

export function HistoricalConversations({report,caseId,onCase,ids}:{report:HistoricalReport;caseId:string;onCase:(id:string)=>void;ids?:Set<string>}) {
  const [search,setSearch]=useState(''),[origin,setOrigin]=useState(''),[stage,setStage]=useState(''),[topic,setTopic]=useState(''),[page,setPage]=useState(0);
  const query=useQuery({queryKey:['historical-cases',report.updated],enabled:!caseId,queryFn:({signal})=>getJson<{cases:CaseIndex[]}>('/historical-report/cases',signal)});
  if(caseId) return <ConversationDetail id={caseId} edition={report.updated} back={()=>onCase('')}/>;
  const needle=fold(search.trim());
  const rows=(query.data?.cases??[]).filter(c=>(!ids||ids.has(c.id))&&(!origin||c.origin===origin)&&(!stage||(c.covered&&c.stage===stage))&&(!topic||c.flags.includes(topic))&&(!needle||fold(c.name+' '+c.id).includes(needle)));
  const last=Math.max(0,Math.ceil(rows.length/pageSize)-1), current=Math.min(last,page);
  function filter(label:string,value:string,options:string[],change:(s:string)=>void) {
    return <label>{label}<select value={value} onChange={e=>{change(e.target.value);setPage(0);}}><option value="">Todas as opções</option>{options.sort().map(o=><option key={o}>{o}</option>)}</select></label>;
  }
  return <section className="panel history-panel"><h2>Consultar conversas</h2><p>Busque um atendimento para conferir a origem, a etapa e os trechos que sustentam a análise.</p>
    <div className="history-filters"><label>Contato ou ID<span className="history-search"><Search size={16}/><input value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}} placeholder="Buscar conversa"/></span></label>
    {filter('Origem',origin,Object.keys(report.origens),setOrigin)}{filter('Etapa',stage,Object.keys(report.etapas),setStage)}{filter('Tema',topic,Object.keys(report.painel.topics),setTopic)}</div>
    {query.isPending && <p role="status">Carregando conversas…</p>}{query.error && <p role="alert">Falha ao carregar conversas. <button onClick={()=>void query.refetch()}>Tentar novamente</button></p>}
    {query.isSuccess && <><p aria-live="polite">{formatNumber(rows.length)} conversas encontradas</p>{rows.length>0 &&
      <><ul className="history-case-list">{rows.slice(current*pageSize,(current+1)*pageSize).map(c=><li key={c.id}><button onClick={()=>onCase(c.id)}><span><b>{c.name}</b><small>{c.origin}</small></span><span>{c.covered?c.stage:'Histórico parcial'}</span><ArrowRight size={16}/></button></li>)}</ul>
      <div className="history-pagination"><button disabled={!current} onClick={()=>setPage(current-1)}>Anterior</button><span>{current+1} de {last+1}</span><button disabled={current===last} onClick={()=>setPage(current+1)}>Próxima</button></div></>}</>}
  </section>;
}
