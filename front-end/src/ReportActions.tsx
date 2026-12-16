import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, BookOpen, Check, ChevronLeft, ChevronRight, CircleCheck, Copy, Flame, MessageSquareText, Phone, Search, X } from 'lucide-react';
import type { FollowUp, HistoricalCase, TeamExample } from '../../shared/historical-report';
import { getJson } from './api';
import { ConversationDetail } from './HistoricalConversations';
import './report-actions.css';

const fold = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
const number = (value: number) => String(value).padStart(2,'0');
const date = (value: string, full=false) => new Date(value).toLocaleString('pt-BR',{
  timeZone:'America/Sao_Paulo', day:'2-digit',month:'2-digit',
  ...(full ? {hour:'2-digit',minute:'2-digit'} : {}),
});
const priorities = ['Alta','Intermediária','Condicional'] as const;
const labels = ['Prioridade alta','Intermediária','Aguardar condição'];
const pageSize = 7;

type OpenCase = {open:(id:string)=>void};

export function EvidenceDialog({id,edition,close}:{id:string;edition:string;close:()=>void}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  return <dialog ref={ref} className="report-dialog" aria-label="Conferir conversa" onCancel={close}
    onClick={e=>{if(e.target===ref.current) close();}}>
    <div>
      <header><strong>Conversa no WhatsApp</strong><button type="button" autoFocus onClick={close} aria-label="Fechar conversa"><X size={20}/></button></header>
      <ConversationDetail id={id} edition={edition}/>
    </div>
  </dialog>;
}

function CopyButton({value,label}:{value:string;label:string}) {
  const [state,setState]=useState<'ready'|'success'|'error'>('ready');
  useEffect(()=>{
    if(state==='ready')return;
    const timer=window.setTimeout(()=>setState('ready'),3000);
    return ()=>window.clearTimeout(timer);
  },[state]);
  return <button type="button" className="action-copy" aria-live="polite" onClick={async()=>{
    try { await navigator.clipboard.writeText(value); setState('success'); }
    catch { setState('error'); }
  }}>{state==='success'?<Check size={15}/>:<Copy size={15}/>}
    {state==='success'?'Copiado':state==='error'?'Selecione e copie manualmente':label}</button>;
}

function LeadPhone({id,edition}:{id:string;edition:string}) {
  const q=useQuery({queryKey:['historical-case',edition,id],staleTime:60000,
    queryFn:({signal})=>getJson<HistoricalCase>('/historical-report/cases/'+encodeURIComponent(id),signal)});
  const tel=q.data?.followUpPhone;
  if(q.isPending)return <small role="status">Consultando contato…</small>;
  if(q.error)return <button className="history-link" onClick={()=>void q.refetch()}>Tentar consultar novamente</button>;
  if(!tel)return <small>Telefone indisponível nesta edição.</small>;
  return <div className="hot-phone"><span>{('+'+tel).replace(/^\+55(\d{2})(\d{4,5})(\d{4})$/,'+55 ($1) $2-$3')}</span>
    <CopyButton value={'+'+tel} label="Copiar telefone"/></div>;
}

function LeadAction({item,rank,edition,open}:{item:FollowUp;rank:number;edition:string}&OpenCase) {
  const [phone,setPhone]=useState(false);
  const level=priorities.indexOf(item.priority);
  return <article className="panel history-panel hot-action" aria-label="Plano de retomada">
    <div className="hot-line"><span className={'case-tag tone-'+level}>{labels[level]}</span><span>Posição {number(rank)}</span></div>
    <h2>{item.name}</h2>
    <p className="hot-subject">{item.subject} <span>· {item.stage}</span></p>
    <div className="hot-line hot-contact"><span>Última mensagem do lead <b>{date(item.lastLead,true)}</b></span>
      <button className="history-link" onClick={()=>setPhone(v=>!v)} aria-expanded={phone}><Phone size={14}/>{phone?'Ocultar telefone':'Ver telefone'}</button>
    </div>
    {phone && <LeadPhone id={item.id} edition={edition}/>}
    <h3>Por que retomar</h3><p>{item.reason}</p>
    <h3><CircleCheck size={16}/> {level===2?'Quando retomar':'Antes de chamar'}</h3><p>{item.check}</p>
    <div className="hot-message">
      <div className="hot-line"><b><MessageSquareText size={16}/> Sugestão de mensagem</b><CopyButton value={item.message} label="Copiar mensagem"/></div>
      <p>{item.message}</p>
    </div>
    <button className="history-link hot-proof" onClick={()=>open(item.id)}>Conferir conversa <ArrowRight size={16}/></button>
  </article>;
}

export function HotList({items,edition,cut,open}:{items:FollowUp[];edition:string;cut:string}&OpenCase) {
  const [search,setSearch]=useState(''),[tier,setTier]=useState(''),[selected,setSelected]=useState(0);
  const focus=useRef<HTMLDivElement>(null);
  if(!items.length)return <section className="panel history-panel"><h2>Hot List</h2><p>Nenhum contato da Hot List tem entrada neste período. Experimente ampliar as datas.</p></section>;
  const needle=fold(search);
  const matches=items.map((item,index)=>({item,rank:index+1})).filter(({item})=>
    (!tier || item.priority===tier) && (!needle || fold([item.name,item.subject,item.reason,item.stage].join(' ')).includes(needle)));
  const current=matches[selected], start=Math.floor(selected/pageSize)*pageSize;
  function choose(index:number) {
    setSelected(index);
    if(window.matchMedia('(max-width: 900px)').matches)focus.current?.scrollIntoView({block:'start'});
  }
  return <section className="hot-list" aria-label="Hot List">
    <div className="panel history-panel hot-intro">
      <div className="hot-line"><h2><Flame size={19}/> Hot List de follow-up</h2>
        <span>Revisão de {date(cut,true)}</span></div>
      <p>Contatos com interesse demonstrado e sem fechamento identificado. Confira se houve resposta ou venda depois do corte antes de chamar.</p>
      <div className="hot-tools">
        <div className="case-filters" role="group" aria-label="Filtrar por prioridade">
          {['',...priorities].map((p,i)=><button key={p} aria-pressed={tier===p} onClick={()=>{setTier(p);setSelected(0);}}>
            {i ? labels[i-1] : 'Todos'} <b>{p?items.filter(x=>x.priority===p).length:items.length}</b></button>)}
        </div>
        <label className="history-search"><Search size={16}/><input value={search} type="search" aria-label="Buscar nome ou assunto"
          placeholder="Buscar nome ou assunto" onChange={e=>{setSearch(e.target.value);setSelected(0);}}/></label>
      </div>
      <details><summary>Como a prioridade foi definida</summary>
        <p>A ordem considera intenção de compra, avanço na negociação, dúvidas pendentes e data da última fala do lead. Contatos que precisam de prazo ou combinaram voltar ficam no grupo “Aguardar condição”. A posição orienta o trabalho da equipe e não estima a chance de venda.</p>
        <p>Um registro por contato e telefone. Foram excluídos casos com sinais de venda, recusa, bloqueio ou encerramento identificados na revisão. A lista reflete a data de corte. A cópia da sugestão não envia mensagens.</p>
      </details>
    </div>
    {!current?<div className="panel history-panel">Nenhum contato encontrado. <button className="history-link" onClick={()=>{setSearch('');setTier('');setSelected(0);}}>Limpar filtros</button></div>:
    <div className="hot-layout">
      <div className="panel hot-queue">
        <div className="hot-line"><strong>Ordem de prioridade</strong><span>Última fala do lead</span></div>
        <ol start={start+1}>{matches.slice(start,start+pageSize).map(({item,rank},i)=><li key={item.id}>
          <button aria-pressed={selected===start+i} onClick={()=>choose(start+i)}>
            <span className={'case-tag tone-'+priorities.indexOf(item.priority)}>{number(rank)}</span>
            <span><b>{item.name}</b><small>{item.subject}</small></span>
            <time dateTime={item.lastLead}>{date(item.lastLead)}</time>
          </button>
        </li>)}</ol>
        <div className="history-pagination"><span aria-live="polite">{start+1}–{Math.min(start+pageSize,matches.length)} de {matches.length}</span>
          <button aria-label="Página anterior" disabled={!start} onClick={()=>setSelected(start-pageSize)}><ChevronLeft size={16}/></button>
          <button aria-label="Próxima página" disabled={start+pageSize>=matches.length} onClick={()=>setSelected(start+pageSize)}><ChevronRight size={16}/></button>
        </div>
      </div>
      <div ref={focus} className="hot-detail"><LeadAction key={current.item.id} item={current.item} rank={current.rank} open={open} edition={edition}/></div>
    </div>}
  </section>;
}

export function TeamCases({examples,open}:{examples:TeamExample[]}&OpenCase) {
  const [topic,setTopic]=useState(''),[limit,setLimit]=useState(6);
  const topics=Array.from(new Set(examples.map(ex=>ex.topic||'Atendimento'))).sort((a,b)=>a.localeCompare(b,'pt-BR'));
  const cases=topic?examples.filter(ex=>(ex.topic||'Atendimento')===topic):examples;
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{
    if(window.location.hash==='#casos')heading.current?.scrollIntoView({block:'start'});
  },[]);
  return <section className="panel history-panel team-cases">
    <h2 ref={heading} id="casos"><BookOpen size={19}/> Casos para discutir com a equipe <span className="hot-badge">{examples.length}</span></h2>
    <p>{examples.length?'Escolha um tema, confira a troca de mensagens e combine com a equipe uma ação para o próximo atendimento.':'Nenhum caso comentado para os contatos deste período.'}</p>
    {topics.length>1 && <div className="case-filters" role="group" aria-label="Filtrar casos por tema">
      {['',...topics].map(t=><button key={t} aria-pressed={t===topic} onClick={()=>{setTopic(t);setLimit(6);}}>
        {t||'Todos'} <b>{t?examples.filter(ex=>(ex.topic||'Atendimento')===t).length:examples.length}</b></button>)}
    </div>}
    <div className="history-examples">{cases.slice(0,limit).map(ex=><article key={ex.id}>
      <span className={'case-tag tone-'+(topics.indexOf(ex.topic||'Atendimento')%6)}>{ex.topic||'Atendimento'}</span>
      <h3>{ex.title}</h3><p>{ex.observation}</p>
      <div className="team-action"><b>Ação sugerida</b><p>{ex.action}</p></div>
      <button className="history-link" onClick={()=>open(ex.id)}>Conferir conversa <ArrowRight size={15}/></button>
    </article>)}</div>
    <div className="team-footer"><span aria-live="polite">{Math.min(limit,cases.length)} de {cases.length} casos</span>
      {limit<cases.length && <button className="history-link" onClick={()=>setLimit(n=>n+6)}>Mostrar mais {Math.min(6,cases.length-limit)} casos</button>}
      {limit>6 && <button className="history-link" onClick={()=>{setLimit(6);heading.current?.scrollIntoView({block:'start'});}}>Recolher</button>}
    </div>
  </section>;
}
