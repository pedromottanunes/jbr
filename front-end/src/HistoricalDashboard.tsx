import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Activity, ArrowRight, Flame, CheckCheck, Clock3, Layers3, MessageCircle, MessagesSquare, Route, UsersRound } from 'lucide-react';
import { formatNumber } from './api';
import { HistoricalConversations } from './HistoricalConversations';
import type { Counts, HistoricalReport } from '../../shared/historical-report';
import { brDate, type FilteredReport } from '../../shared/report-period';
import './historical-report.css';
import { HotList, TeamCases, EvidenceDialog } from './ReportActions';

const sections = ['Visão geral', 'Hot List', 'Origens e CTAs', 'Atendimento', 'Conversas'] as const;
const slugs = ['visao-geral', 'hot-list', 'origens', 'atendimento', 'conversas'];
const icons = [Activity, Flame, Route, Clock3, MessagesSquare];
const stages = ['Entrada / menu', 'Contato com a equipe', 'Qualificação', 'Proposta', 'Condições de pagamento', 'Venda indicada na auditoria'];
const percent = (n: number, total: number) => total ? (n / total).toLocaleString('pt-BR', { style: 'percent', maximumFractionDigits: 1 }) : '—';
const sorted = (counts: Counts) => Object.entries(counts).sort((a,b) => b[1] - a[1]);
const shortDay = (value: string) => new Date(value).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
const palette = ['#3975bd','#268a83','#8271bd','#d18b36','#557493','#ad648b'];

function Bars({ rows, total }: { rows: [string,number][]; total: number }) {
  return <ul className="history-bars">{rows.map(([label,n],i) => <li key={label}>
    <div><span>{label}</span><b>{formatNumber(n)} <small>· {percent(n,total)}</small></b></div>
    <div className="history-track"><i style={{ width: Math.min(100, total ? n / total * 100 : 0) + '%', background: palette[i % palette.length] }}/></div>
  </li>)}</ul>;
}
function Stat({icon, value, label, note, tone}: {icon:ReactNode;value:number;label:string;note:string;tone:string}) {
  return <article className={'history-stat ' + tone}><div>{icon}<span>{label}</span></div><strong>{formatNumber(value)}</strong><small>{note}</small></article>;
}

function Schedule({ report }: { report: HistoricalReport }) {
  return <section className="panel history-panel"><h2>Horário de chegada e espera</h2><p>Horas de São Paulo. A mediana usa somente conversas com uma primeira resposta humana mensurável.</p>
    <div className="history-scroll"><table><thead><tr>{['Entrada','Conversas','Sem resposta humana¹','Espera mediana','Com espera medida'].map(x=><th key={x}>{x}</th>)}</tr></thead>
      <tbody>{report.painel.schedules.map(g=><tr key={g.label}><td>{g.label}</td><td>{formatNumber(g.count)}</td><td>{formatNumber(g.unanswered)}</td><td>{g.medianMinutes === null ? '—' : g.medianMinutes.toLocaleString('pt-BR') + ' min'}</td><td>{formatNumber(g.measured)}</td></tr>)}</tbody></table></div>
    <small>¹ Conversas com fala do lead e sem resposta humana visível no período. Feriados em dias úteis têm escala desconhecida.</small></section>;
}
function Origins({ report, filtered }: { report: HistoricalReport; filtered:boolean }) {
  return <><section className="panel history-panel"><h2>Como a origem foi identificada</h2><p>Distribuição das {formatNumber(report.conversas_identificadas)} conversas selecionadas.</p>
    <Bars rows={sorted(report.origens)} total={report.conversas_identificadas}/><details><summary>Critérios de atribuição</summary><p>{report.painel.attribution}</p></details></section>
    <section className="panel history-panel"><h2>{filtered?'Frases de abertura dos contatos selecionados':'Frases de abertura em outubro'}</h2><p>{report.painel.octoberPhrases.length?'A mesma frase pode aparecer no site e em anúncios. Os números mostram qual outro sinal acompanhou a primeira mensagem.':'Nenhuma frase de abertura identificada.'}</p>
      <div className="history-scroll"><table><thead><tr>{['Primeira mensagem','Conversas','Ref. Instagram','Outro anúncio','Etiqueta Google¹','Demais'].map(s=><th key={s}>{s}</th>)}</tr></thead>
      <tbody>{report.painel.octoberPhrases.map(p=><tr key={p.text}><td>{p.text}</td>{[p.total,p.instagram,p.otherAd,p.googleTag,p.other].map((n,i)=><td key={i}>{formatNumber(n)}</td>)}</tr>)}</tbody></table></div>
      <small>¹ Etiqueta Google sem conflito e sem referência de anúncio na abertura.</small></section></>;
}

export function HistoricalDashboard({report,filter}: {report:HistoricalReport;filter:FilteredReport|null}) {
  const [params,setParams]=useSearchParams();
  const section=sections[slugs.indexOf(params.get('aba')??'')]??sections[0];
  const [caseId,setCaseId] = useState('');
  function setSection(next:typeof sections[number]) {
    setCaseId('');
    setParams(previous=>{
      const search=new URLSearchParams(previous);
      search.set('aba',slugs[sections.indexOf(next)]);
      return search;
    },{replace:true});
  }
  const stops = sorted(report.painel.stops), reviewedStops = stops.reduce((sum,[,n])=>sum+n,0);
  const top = stops[0], covered = report.historicos_cobertos;
  const outside = report.painel.schedules.filter(s=>s.label.includes('fora do expediente')).reduce((a,s)=>a+s.count,0);
  const followUps = report.painel.followUps ?? [];
  return <div className="history-view">
    <div className="history-period" aria-live="polite">
      {filter?<span><b>Primeiro contato</b> · {brDate(filter.period.start)} a {brDate(filter.period.end)} · <b>{formatNumber(filter.people)} {filter.people===1?'lead único':'leads únicos'}</b> · {formatNumber(filter.ids.size)} {filter.ids.size===1?'conversa':'conversas'}</span>:
        <span><b>Todo o histórico</b> · {brDate(report.painel.start)} a {shortDay(report.cut)} · Inclui contatos anteriores a outubro. As datas filtram pelo primeiro contato.</span>}
      <span className={'history-status ' + ((filter ? covered===filter.ids.size : report.complete&&!report.unresolved) ? 'finished' : '')}>
        {filter ? (covered===filter.ids.size?'Históricos disponíveis':formatNumber(filter.ids.size-covered)+' em conferência') : report.complete ? (report.unresolved?'Coleta encerrada com limites':'Coleta concluída'):'Coleta em andamento'}
      </span>
      {filter && <span className="report-cut">Evolução desses leads até {new Date(report.cut).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'})}</span>}
    </div>
    <nav className="history-tabs" aria-label="Seções do histórico">{sections.map((s,i)=>{
      const Icon=icons[i];return <button key={s} type="button" aria-pressed={section===s} onClick={()=>setSection(s)}><Icon size={16}/>{s}{s==='Hot List' && followUps.length>0 && <span className="hot-badge">{followUps.length}</span>}</button>;
    })}</nav>
    {filter && !filter.people ? <section className="panel history-panel" role="status">Nenhum lead identificado com primeiro contato nessas datas. Escolha outro período ou limpe o filtro.</section>:<>
    {section==='Visão geral' && <>
      <div className="history-stats">
        {filter?<Stat tone="blue" icon={<UsersRound/>} value={filter.people} label="Leads únicos" note={formatNumber(filter.ids.size)+' conversas vinculadas'}/>:
          <Stat tone="blue" icon={<MessagesSquare/>} value={report.conversas_identificadas} label="Conversas identificadas" note="Com sinal de origem ou CTA"/>}
        <Stat tone="teal" icon={filter?<MessagesSquare/>:<UsersRound/>} value={covered} label="Históricos analisados" note={filter?'De '+formatNumber(report.conversas_identificadas)+' conversas identificadas':formatNumber(report.contatos_com_id_cobertos)+' contatos distintos identificados'}/>
        <Stat tone="amber" icon={<Clock3/>} value={outside} label="Fora do expediente" note={percent(outside,covered)+' dos históricos analisados'}/>
        <Stat tone="violet" icon={<CheckCheck/>} value={report.etapas[stages[5]]??0} label="Vendas indicadas" note={filter?'Sinais de fechamento até '+shortDay(report.cut):'Com sinal de fechamento na auditoria'}/>
      </div>
      {top && <section className="history-focus"><div className="history-focus-number"><span>Interrupções revisadas</span><strong>{percent(top[1],reviewedStops)}</strong></div>
        <div><h2>Mais interrupções na etapa “{top[0]}”</h2><p>{formatNumber(top[1])} de {formatNumber(reviewedStops)} conversas com pendência da JBR ou sem retorno do lead estavam nessa etapa na última revisão aplicável.</p>
        <button onClick={()=>setSection('Atendimento')}>Ver situações e ações <ArrowRight size={15}/></button></div></section>}
      <div className="history-grid">
        <section className="panel history-panel"><h2><Layers3 size={19}/> Até onde as conversas avançaram</h2><p>Etapa mais avançada de cada histórico analisado.</p>
          <Bars rows={stages.map(s=>[s,report.etapas[s]??0])} total={covered}/></section>
        <section className="panel history-panel"><h2><Clock3 size={19}/> {filter?'Quando as conversas começaram':'Quando os leads chegam'}</h2><p>Primeira mensagem do lead em cada histórico analisado.</p>
          <Bars rows={report.painel.schedules.filter(s=>s.count).map(s=>[s.label,s.count])} total={covered}/>
          <button className="history-link" onClick={()=>setSection('Atendimento')}>Consultar tempos de resposta <ArrowRight size={15}/></button></section>
      </div>
      <details className="panel history-method"><summary>Fonte, cobertura e critérios da análise</summary><p>{report.painel.coverage}</p><p>{report.painel.selection}</p><p>{report.painel.method}</p><p>{formatNumber(report.mensagens_cobertas)} mensagens públicas nos históricos analisados. Última atualização em {new Date(report.updated).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})}.</p></details>
    </>}
    {section==='Hot List' && <HotList key={report.updated} items={followUps} edition={report.updated} cut={report.cut} open={setCaseId}/>}
    {section==='Origens e CTAs' && <Origins report={report} filtered={!!filter}/>}
    {section==='Atendimento' && <>
      <div className="history-grid">
        <section className="panel history-panel"><h2><MessageCircle size={19}/> Como terminou a última troca</h2><p>Situação observada em {formatNumber(covered)} históricos. O silêncio pode ter mais de uma explicação.</p><Bars rows={sorted(report.desfechos)} total={covered}/></section>
        <section className="panel history-panel"><h2><Activity size={19}/> O que ajustar no atendimento</h2><p>Uma conversa pode apresentar mais de um tema.</p><ul className="history-actions">{report.painel.actions.map(a=><li key={a}>{a}</li>)}</ul>
          <details><summary>Todos os temas identificados</summary><Bars rows={sorted(report.painel.topics)} total={covered}/></details></section>
      </div>
      <Schedule report={report}/>
      <TeamCases key={report.updated} examples={report.painel.examples} open={setCaseId}/>
    </>}
    {section==='Conversas' && <HistoricalConversations report={report} caseId={caseId} onCase={setCaseId} ids={filter?.ids}/>}
    {section!=='Conversas' && caseId && <EvidenceDialog id={caseId} edition={report.updated} close={()=>setCaseId('')}/>}
    </>}
  </div>;
}
