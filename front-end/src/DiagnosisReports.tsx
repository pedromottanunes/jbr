import {useAccess} from './Auth';
import {AnalyzeButton} from './AnalyzeButton';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, BookOpen, CheckCircle2, FileSearch, Link2, MessageSquareText } from 'lucide-react';
import { getJson } from './api';
import { actorLabels, scheduleLabels, type Diagnosis, type DiagnosisCase, type DiagnosisList, type DiagnosisReport } from '../../shared/diagnoses';
import './diagnoses.css';
import { HistoricalDashboard } from './HistoricalDashboard';
import { ReportPeriod } from './ReportPeriod';
import { filterHistory, reportBounds, withinReport } from '../../shared/report-period';
import { historicalReportId, type HistoricalReport } from '../../shared/historical-report';

const date = (value: string) => new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
const day = (value: string) => new Date(value).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });

function LeadReference({ report, item }: { report: DiagnosisReport; item: DiagnosisCase }) {
 const leads=useAccess().can('leads');
  const [copied, setCopied] = useState('');
  async function copyPhone() {
    try { await navigator.clipboard.writeText(item.phone!); setCopied('Telefone copiado para localizar no Umbler.'); }
    catch { setCopied('Selecione e copie o telefone exibido acima.'); }
  }
  const chatId = `${report.source.organizationId}:${item.chatId}`;
  const lookup = useQuery({ queryKey: ['diagnosis-lead', chatId], enabled:leads, retry: false,
    queryFn: ({ signal }) => getJson<{ chat: { contact_id: string } }>('/conversations/' + encodeURIComponent(chatId), signal) });
  return <div className="diagnosis-lead-reference">
    {item.phone && <div className="diagnosis-phone"><b>Telefone do contato: {item.phone}</b><button onClick={() => void copyPhone()}>Copiar telefone</button></div>}
    {copied && <p role="status">{copied}</p>}
    {leads&&(lookup.data?.chat.contact_id ? <Link className="diagnosis-link" to={'/leads?' + new URLSearchParams({ lead: lookup.data.chat.contact_id })}>Abrir ficha do lead <ArrowRight size={15}/></Link>
      : <span>{lookup.isPending ? 'Localizando ficha no CRM…' : 'Ficha não disponível na base atual. Os trechos deste histórico estão preservados abaixo.'}</span>)}
    <details><summary>Como localizar no Umbler</summary><p>Busque pelo telefone{!item.phone ? ' ou nome' : ''} do contato no Umbler e confira a data do atendimento. Os trechos já estão disponíveis nesta página. Estes IDs identificam a origem dos trechos para conferência técnica.</p><dl><dt>Contato</dt><dd>{item.contactId}</dd><dt>Conversa</dt><dd>{item.chatId}</dd></dl></details>
  </div>;
}

function EvidenceCase({ item, report }: { item: DiagnosisCase; report: DiagnosisReport }) {
  return <article className="diagnosis-evidence-case">
    <header><div><span className="diagnosis-eyebrow">CONVERSA {item.id}</span><h3>{item.label}</h3></div><span className="diagnosis-schedule">{scheduleLabels[item.scheduleGroup]}</span></header>
    <p className="diagnosis-caption">Primeira mensagem do lead neste recorte: {date(item.firstInboundAt)} · Horário de São Paulo</p>
    <LeadReference item={item} report={report}/>
    <div className="diagnosis-transcript" aria-label={'Trechos da conversa de ' + item.label}>
      {item.excerpts.map(e => <blockquote className={'diagnosis-quote actor-' + e.actor} key={e.messageId}>
        <header><b>{actorLabels[e.actor]}</b><time dateTime={e.at}>{date(e.at)}</time></header>
        <p>{e.text}</p><details><summary>Identificador da mensagem</summary><code>{e.messageId}</code></details>
      </blockquote>)}
    </div>
    <p className="diagnosis-caption">Trechos selecionados em ordem cronológica. Mensagens intermediárias foram omitidas. Textos preservados conforme a exportação; não é a conversa completa nem uma consulta ao WhatsApp em tempo real.</p>
  </article>;
}

function DiagnosisDetail({ diagnosis, report, back }: { diagnosis: Diagnosis; report: DiagnosisReport; back: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [copied, setCopied] = useState('');
  useEffect(() => { heading.current?.focus(); setCopied(''); }, [diagnosis.id]);
  async function copyLink() {
    try { await navigator.clipboard.writeText(window.location.href); setCopied('Link copiado. O acesso exige a sessão do CRM.'); }
    catch { setCopied('Copie o endereço desta página na barra do navegador.'); }
  }
  return <>
    <div className="diagnosis-detail-nav"><button onClick={back}><ArrowLeft size={16}/> Todos os diagnósticos</button><button onClick={() => void copyLink()}><Link2 size={16}/> Copiar link deste diagnóstico</button></div>
    {copied && <p role="status" className="diagnosis-caption">{copied}</p>}
    <header className="diagnosis-detail-heading"><span className="diagnosis-stage">{diagnosis.stage}</span><h2 tabIndex={-1} ref={heading}>{diagnosis.title}</h2><p>Histórico observado até {date(report.period.until)}. O atendimento pode ter evoluído depois desse corte.</p></header>
    <div className="diagnosis-finding-grid">
      <section className="panel"><span className="diagnosis-eyebrow">01 · O QUE A CONVERSA MOSTRA</span><h3>Fato observado</h3><p>{diagnosis.observation}</p><h3>Leitura da análise</h3><p>{diagnosis.interpretation}</p><div className="diagnosis-uncertainty"><b>O que não dá para concluir</b><p>{diagnosis.uncertainty}</p></div></section>
      <section className="panel diagnosis-action"><span className="diagnosis-eyebrow">02 · O QUE FAZER</span><h3>Próximos passos sugeridos</h3><p className="diagnosis-owner">Quem pode conduzir: <b>{diagnosis.action.owner}</b></p><ol>{diagnosis.action.steps.map((step, i) => <li key={i}>{step}</li>)}</ol><div className="diagnosis-measure"><CheckCircle2 size={18}/><div><b>Como verificar a melhora</b><p>{diagnosis.action.measure}</p></div></div></section>
    </div>
    <div className="diagnosis-evidence-heading"><BookOpen size={22}/><div><span className="diagnosis-eyebrow">03 · DE ONDE SAIU ESSA CONCLUSÃO</span><h2>Leia os trechos que sustentam a análise</h2></div></div>
    {diagnosis.cases.map(c => <EvidenceCase key={c.id} item={c} report={report}/>)}
  </>;
}

export function DiagnosisReports({ connected = false, ai = false }: { connected?: boolean; ai?: boolean }) {
  const [params, setParams] = useSearchParams();
  const historical = useQuery({ queryKey: ['historical-overview'], enabled: connected,
    queryFn: ({signal}) => getJson<{report: HistoricalReport | null}>('/historical-report', signal) });
  const listing = useInfiniteQuery({ queryKey: ['diagnosis-reports'], initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => getJson<DiagnosisList>('/diagnoses?cursor=' + pageParam, signal),
    getNextPageParam: last => last.nextCursor ?? undefined });
  const summaries = listing.data?.pages.flatMap(p => p.items) ?? [];
  const history = historical.data?.report;
  const selectedId = params.get('analise') ?? (history ? historicalReportId : connected && historical.isPending ? undefined : summaries[0]?.id);
  const showHistory = selectedId === historicalReportId;
  const limits=showHistory && history?.painel.periodRows ? reportBounds(history) : null;
  const start=params.get('de')??'',end=params.get('ate')??'';
  const filter=useMemo(()=>{
    if(!showHistory || !history?.painel.periodRows || !withinReport({start,end},reportBounds(history)))return null;
    return filterHistory(history,{start,end});
  },[history,showHistory,start,end]);
  const dateKey=start+'/'+end;
  const detail = useQuery({ queryKey: ['diagnosis-report', selectedId], enabled: !!selectedId && !showHistory,
    queryFn: ({ signal }) => getJson<DiagnosisReport>('/diagnoses/' + encodeURIComponent(selectedId!), signal) });
  const report = detail.data, diagnosisId = params.get('diagnostico');
  const selected = report?.diagnoses.find(d => d.id === diagnosisId);
  function select(reportId: string, diagnosis?: string) {
    setParams(current => { const next = new URLSearchParams(current); next.set('analise', reportId); if (diagnosis) next.set('diagnostico', diagnosis); else next.delete('diagnostico'); return next; });
  }
  return <div className="diagnosis-page">
    <header className="report-heading"><div className="ai-heading"><h1>Relatórios</h1>{ai&&<AnalyzeButton period={filter?.period}/>}</div>
    {limits && <ReportPeriod key={dateKey+limits.end} limits={limits} applied={filter?.period??null}/>}
    {(!!summaries.length || !!history || !!selectedId) && <div className="diagnosis-picker"><label>Análise disponível<select value={selectedId ?? ''} onChange={e => select(e.target.value)}>
      {history && <option value={historicalReportId}>Atendimento · 01/10/2026 a {day(history.cut)}</option>}
      {selectedId && !(history && showHistory) && !summaries.some(r => r.id === selectedId) && <option value={selectedId}>{report?.title ?? 'Análise do link'}</option>}
      {summaries.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
    </select></label>{listing.hasNextPage && <button disabled={listing.isFetchingNextPage} onClick={() => void listing.fetchNextPage()}>Carregar análises anteriores</button>}</div>}</header>
    {((listing.isPending && !history) || (connected && historical.isPending && !params.has('analise'))) && <div className="state" role="status">Carregando análises publicadas…</div>}
    {listing.error && <div className="state error" role="alert">Não foi possível carregar as análises. <button onClick={() => void listing.refetch()}>Tentar novamente</button></div>}
    {historical.error && <div className="state error" role="alert">Falha ao carregar o histórico de outubro. <button onClick={() => void historical.refetch()}>Tentar novamente</button></div>}
    {limits && (start||end) && !filter && <p className="state" role="alert">As datas do link estão fora do período disponível. Exibindo o histórico completo.</p>}
    {showHistory && history && <HistoricalDashboard key={dateKey+history.updated} report={filter?.report??history} filter={filter}/>}
    {showHistory && !history && (historical.isSuccess || !connected) && <p className="state">O histórico desde outubro ainda não foi publicado neste ambiente.</p>}
    {listing.isSuccess && (!connected || historical.isSuccess) && !summaries.length && !selectedId && <section className="panel diagnosis-empty"><MessageSquareText size={30}/><h3>Nenhuma análise publicada ainda</h3></section>}
    {selectedId && !showHistory && detail.isPending && <div className="state" role="status">Carregando os diagnósticos…</div>}
    {detail.error && <div className="state error" role="alert">Esta análise está indisponível. Escolha outra análise ou tente novamente. <button onClick={() => void detail.refetch()}>Tentar novamente</button></div>}
    {report && <>
      <section className="diagnosis-source-bar"><div><b>{day(report.period.start)} a {day(report.period.until)}</b><span>Dados até {date(report.period.until)}</span></div><div><b>{report.diagnoses.length} diagnósticos · {new Set(report.diagnoses.flatMap(d => d.cases.map(c => c.chatId))).size} conversas citadas</b><span>Seleção de casos; não representa o total de leads.</span></div></section>
      {selected ? <DiagnosisDetail diagnosis={selected} report={report} back={() => select(report.id)}/>
        : diagnosisId ? <div className="state error" role="alert">Diagnóstico não encontrado nesta análise. <button onClick={() => select(report.id)}>Ver diagnósticos disponíveis</button></div>
        : <div className="diagnosis-cards">{report.diagnoses.map((d, i) => <article key={d.id} className="panel diagnosis-card"><div className="diagnosis-card-top"><span className="diagnosis-card-number">{String(i + 1).padStart(2, '0')}</span><span className="diagnosis-stage">{d.stage}</span></div><h3>{d.title}</h3><p>{d.observation}</p><div className="diagnosis-card-action"><b>Por onde começar</b><p>{d.action.steps[0]}</p></div><button className="diagnosis-primary" onClick={() => select(report.id, d.id)}>Ver conversa e próximos passos <ArrowRight size={16}/></button></article>)}</div>}
      <details className="panel diagnosis-method"><summary><FileSearch size={19}/> Como esta análise foi feita</summary><dl><dt>Fonte</dt><dd>{report.source.system} · conversas exportadas</dd><dt>Seleção</dt><dd>{report.source.selection}</dd><dt>Método</dt><dd>{report.method}</dd><dt>Limites</dt><dd>{report.source.limitation}</dd><dt>Coleta concluída</dt><dd>{date(report.source.collectedAt)}</dd><dt>Análise preparada</dt><dd>{date(report.preparedAt)}</dd><dt>Horários</dt><dd>São Paulo. Dias úteis: 8h–18h; sábado: 8h–13h; domingo: fora do expediente. Feriados não estão tratados nesta classificação.</dd></dl><p>Uma sugestão de melhoria não confirma a causa de uma desistência. Ausência de resposta não comprova venda perdida, e orçamento não comprova faturamento.</p><details><summary>Referência da exportação</summary><code>{report.source.snapshotSha256}</code></details></details>
    </>}
  </div>;
}
