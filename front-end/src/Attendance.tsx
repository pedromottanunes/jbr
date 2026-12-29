import {useAccess} from './Auth';
import {useState} from 'react';
import {createPortal} from 'react-dom';
import {keepPreviousData,useQuery} from '@tanstack/react-query';
import {CalendarDays,Clock3,Moon,MessageCircle,MessageSquareReply,MessageSquareWarning} from 'lucide-react';
import {formatNumber,getJson} from './api';
import {AnalyzeButton} from './AnalyzeButton';
import {usePeriod,validatePeriodForm} from './usePeriod';
import type {Status} from './ConnectedPages';
import './attendance.css';
import {AgentPerformance} from './AgentPerformance';
import {timeLabels,type TimeBucket,type AttendanceConfig} from '../../shared/business-hours';

type Group={total:number;observed:number;answered:number;medianMinutes:number|null};
type Report={config:AttendanceConfig;buckets:Record<TimeBucket,Group>;period:{start:string;end:string};total:number;observed:number;answered:number;withoutObservedReply:number;unknown:number;partial:number;noMessages:number;excluded:number;medianMinutes:number|null;averageMinutes:number|null;outsideHours:Group;weekend:Group;cta:{buckets:Record<TimeBucket,number>;inside:number;outside:number;weekend:number;total:number;unknownFirstMessage:number;messages:{text:string;count:number}[]};bands:{label:string;count:number}[];days:{date:string;entries:number;answered:number}[]};
const duration=(n:number|null)=>{if(n===null)return '—';if(n<1)return '< 1 min';const m=Math.round(n);return m<60?`${m} min`:m<1440?`${Math.floor(m/60)} h ${String(m%60).padStart(2,'0')} min`:`${Math.floor(m/1440)} d ${Math.floor((m%1440)/60)} h`;};
const short=(s:string)=>s.slice(5).split('-').reverse().join('/');
const share=(part:number,total:number)=>total?new Intl.NumberFormat('pt-BR',{style:'percent',maximumFractionDigits:1}).format(part/total):'—';

export function Attendance({status,periodTarget,noticeTarget}:{status:Status;periodTarget:HTMLElement|null;noticeTarget:HTMLElement|null}){
 const {can}=useAccess();
 const [period,setPeriod]=usePeriod();const [draft,setDraft]=useState<{start:string;end:string}|null>(null);
 const fallbackEnd=(status.publishedAt??new Date().toISOString()).slice(0,10);const fallbackDate=new Date(fallbackEnd+'T12:00:00Z');fallbackDate.setUTCDate(fallbackDate.getUTCDate()-29);
 const fallback={start:fallbackDate.toISOString().slice(0,10),end:fallbackEnd};const active=period??fallback;usePeriod(fallback);
 const query=useQuery({queryKey:['attendance',active.start,active.end,status.publishedAt],queryFn:({signal})=>getJson<Report>('/attendance?'+new URLSearchParams(active),signal),placeholderData:keepPreviousData,staleTime:60_000});
 const data=query.isPlaceholderData?undefined:query.data;const range=draft??active;const max=Math.max(1,...(data?.days.map(d=>d.entries)??[]));
 return <section className="attendance-dashboard" aria-label="Indicadores de atendimento">
  {periodTarget&&createPortal(<form className="attendance-period" noValidate onChange={e=>e.currentTarget.querySelector<HTMLInputElement>('input[aria-label="Data final"]')?.setCustomValidity('')} onSubmit={e=>{e.preventDefault();if(validatePeriodForm(e.currentTarget,range)){setPeriod(range);setDraft(null);}}}>
   <label>De <input type="date" aria-label="Data inicial" required value={range.start} onChange={e=>setDraft({...range,start:e.target.value})}/></label><label>Até <input type="date" aria-label="Data final" min={range.start} required value={range.end} onChange={e=>setDraft({...range,end:e.target.value})}/></label>
   <div className="attendance-actions">
    <button type="submit" className="filter-apply" disabled={query.isFetching}>Aplicar</button>
    {status.mode==='mongo'&&<AnalyzeButton short period={range}/>}
   </div>
  </form>,periodTarget)}
  {data&&noticeTarget&&createPortal(<details className="attendance-notice"><summary>Histórico parcial <b>{formatNumber(data.partial)}/{formatNumber(data.total)}</b></summary><div>Histórico parcial em {formatNumber(data.partial)} de {formatNumber(data.total)} conversas do período. Indicadores consideram somente os registros disponíveis.</div></details>,noticeTarget)}
  {query.isFetching&&!data&&<div className="state" role="status">Carregando indicadores…</div>}{query.error&&<div className="state error" role="alert">Não foi possível carregar os indicadores de atendimento.</div>}
  {data&&<><div className="attendance-kpis">
   <article><span><MessageCircle size={18}/> Conversas iniciadas</span><strong>{formatNumber(data.total)}</strong><small>Com data inicial conhecida</small></article>
   <article><span><MessageSquareReply size={18}/> Respondidas</span><strong>{formatNumber(data.answered)}</strong><small>Resposta humana observada</small></article>
   <article><span><Clock3 size={18}/> Tempo mediano</span><strong>{duration(data.medianMinutes)}</strong><small>Até a resposta observada</small></article>
   <article><span><MessageSquareWarning size={18}/> Sem resposta observada</span><strong>{formatNumber(data.withoutObservedReply)}</strong><small>Com primeira mensagem disponível</small></article>
  </div>
  <section className="panel attendance-timing"><div className="attendance-heading"><h2>Horário de entrada</h2><span>Seg–sex · 8h–18h / Sáb · 8h–13h</span></div><div className="attendance-timing-grid">
   {(Object.keys(timeLabels) as TimeBucket[]).map(key=>{const g=data.buckets[key];return <article className={'timing-card timing-'+key} key={key}><h3>{timeLabels[key]}</h3><span className="timing-category">Leads com CTA</span><strong>{formatNumber(data.cta.buckets[key])}</strong><div className="timing-details"><span>Conversas <b>{formatNumber(g.total)}</b></span><span>Respondidas <b>{formatNumber(g.answered)}</b></span><span>Mediana observada <b>{duration(g.medianMinutes)}</b></span></div></article>;})}
  </div><p>Sábado no expediente a partir de {data.config.saturdayFrom.split('-').reverse().join('/')}. {formatNumber(data.cta.unknownFirstMessage)} leads sem primeira mensagem para verificar CTA.</p><details className="cta-breakdown"><summary>Mensagens de CTA <span>{formatNumber(data.cta.total)} leads</span></summary><div className="cta-breakdown-content"><div className="cta-table-scroll"><table><thead><tr><th>Mensagem</th><th>Leads</th></tr></thead><tbody>{data.cta.messages.map(m=><tr key={m.text}><td>{m.text}</td><td>{formatNumber(m.count)}</td></tr>)}</tbody></table></div><p>Mensagens cadastradas, incluindo padrões históricos. A contagem considera a primeira mensagem conhecida de cada lead no período.</p></div></details></section>
  {can('agents')&&<AgentPerformance period={active} managedSync={status.mode==='mongo'}/>}
  <div className="attendance-grid"><section className="panel attendance-card"><div className="attendance-heading"><h2>Tempo de resposta</h2><span>{formatNumber(data.answered)} respostas</span></div>{data.answered?data.bands.map(b=><div className="attendance-band" key={b.label}><span>{b.label}</span><div><i style={{width:`${data.answered?b.count/data.answered*100:0}%`}}/></div><b>{formatNumber(b.count)}</b></div>):<div className="attendance-empty">Nenhuma resposta observada no período.</div>}<div className="attendance-average">Tempo médio <b>{duration(data.averageMinutes)}</b></div></section>
  <section className="panel attendance-card"><div className="attendance-heading"><h2>Entradas por dia</h2><span>{formatNumber(data.total)} conversas</span></div>{data.days.length?<div className="attendance-chart" role="img" aria-label="Conversas iniciadas por dia"><div className="attendance-bars">{data.days.map(d=><div className="attendance-bar-wrap" key={d.date} title={`${short(d.date)}: ${formatNumber(d.entries)} conversas, ${formatNumber(d.answered)} respostas observadas`}><i style={{height:`${Math.max(3,d.entries/max*100)}%`}}/></div>)}</div><div className="attendance-axis"><span>{short(data.days[0].date)}</span><span>{short(data.days[data.days.length-1].date)}</span></div></div>:<div className="attendance-empty">Nenhuma conversa no período.</div>}</section></div>
  <details className="attendance-coverage"><summary>Cobertura e critérios <span>{formatNumber(data.unknown)} com análise incompleta</span></summary><p>O período considera a primeira mensagem do contato registrada pela Umbler. Expediente: segunda a sexta das 8h até antes das 18h, no fuso de São Paulo; sábados das 8h até antes das 13h a partir da vigência configurada. Domingos fora do expediente. Feriados não são considerados. A resposta deve ser pública, enviada por um membro da equipe e estar disponível até o fim do período. Bots e notas internas não contam. Tempo corrido, inclusive fora do expediente.</p><p>Os indicadores de CTA contam leads agrupados pelo telefone, com a mesma regra da visão geral; os demais indicadores contam conversas. O CTA precisa corresponder à primeira mensagem conhecida. Uma mensagem editada ou indisponível pode não ser reconhecida. O CTA indica o site, sem comprovar origem em anúncio.</p><p>{formatNumber(data.observed)} conversas têm a primeira mensagem disponível; {formatNumber(data.unknown)} não permitem verificar esse início, incluindo {formatNumber(data.noMessages)} sem mensagem recebida disponível. {formatNumber(data.partial)} conversas do período têm histórico parcial. Em históricos parciais, a primeira resposta observada pode não ser a primeira resposta real; ausência de resposta observada não comprova falta de atendimento.</p><p>{formatNumber(data.excluded)} conversas da base não têm data da primeira mensagem do contato na fonte e ficam fora do período. O painel usa os dados já analisados. Períodos sem cobertura ou desatualizados são complementados em segundo plano.</p></details>
  </>}
 </section>;
}
