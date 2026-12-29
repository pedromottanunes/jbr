import {useAccess} from './Auth';
import {Link} from 'react-router-dom';
import {CalendarClock} from 'lucide-react';
import {useState} from 'react';
import {keepPreviousData,useQuery} from '@tanstack/react-query';
import {getJson} from './api';
import type {AdsDetail,AdMetrics} from '../../shared/contracts';
import type {FunnelResult} from '../../shared/funnel';
import './traffic.css';
import {GoogleAdsMark,MetricIcon,HeadingIcon} from './Presentation';
import {usePeriod,useGoogleCoverage,validatePeriodForm} from './usePeriod';
import {AdsBalance} from './AdsBalance';
import {campaignRows,useCampaignControl,type TableRow} from './CampaignControl';

const n=(v:number|null|undefined)=>v==null?'—':new Intl.NumberFormat('pt-BR',{maximumFractionDigits:2}).format(v);
const ratio=(a:number,b:number)=>b?a/b:null;
const percent=(v:number|null|undefined)=>v==null?'—':n(v*100)+'%';
const labels:Record<string,string>={ENABLED:'Ativa',PAUSED:'Pausada',REMOVED:'Removida',SEARCH:'Pesquisa',BROAD:'Ampla',PHRASE:'Frase',EXACT:'Exata',SEARCH_STANDARD:'Pesquisa',RESPONSIVE_SEARCH_AD:'Anúncio responsivo',MAXIMIZE_CONVERSIONS:'Maximizar conversões',MAXIMIZE_CLICKS:'Maximizar cliques',TARGET_SPEND:'Maximizar cliques',TARGET_CPA:'CPA desejado',TARGET_ROAS:'ROAS desejado',ADDED:'Adicionado',NONE:'Não adicionado',EXCLUDED:'Excluído'};
const label=(s?:string)=>s?labels[s]??s.replaceAll('_',' '):'—';
type Metric=keyof AdMetrics;
const metricLabels:Record<Metric,string>={clicks:'Cliques',conversions:'Conversões',spend:'Investimento',impressions:'Impressões'};

function Chart({title,data,money}:{title:string;data:{label:string;metrics:AdMetrics}[]|null;money:(n:number|null|undefined)=>string}){
 const [metric,setMetric]=useState<Metric>('clicks');const [hover,setHover]=useState<number|null>(null);
 const max=Math.max(1,...(data??[]).map(d=>d.metrics[metric]));const W=420,H=160;
 const x=(i:number)=>42+i*358/Math.max(1,(data?.length??1)-1),y=(v:number)=>H-15-v/max*125;
 return <section className="panel traffic-chart"><div className="traffic-section-title"><h2><HeadingIcon label={title}/>{title}</h2><select aria-label={'Métrica · '+title} value={metric} onChange={e=>setMetric(e.target.value as Metric)}>{Object.entries(metricLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></div>{data===null?<div className="state">Dados indisponíveis nesta coleta.</div>:<><svg viewBox={`0 0 ${W} ${H+30}`} role="img" aria-label={`${title}: ${metricLabels[metric]}`}>
 {[0,.5,1].map(f=><g key={f}><line x1="42" x2="400" y1={y(max*f)} y2={y(max*f)} stroke="#e2e8e4" strokeDasharray="3 5"/><text x="2" y={y(max*f)+4} fontSize="11" fill="#718092">{n(max*f)}</text></g>)}
 <polyline points={data.map((d,i)=>`${x(i)},${y(d.metrics[metric])}`).join(' ')} fill="none" stroke="#006846" strokeWidth="2.5"/>
 {data.map((d,i)=><g key={d.label}><circle tabIndex={0} aria-label={`${d.label}: ${n(d.metrics[metric])}`} cx={x(i)} cy={y(d.metrics[metric])} r={hover===i?5:3} fill="#006846" onMouseEnter={()=>setHover(i)} onFocus={()=>setHover(i)}><title>{d.label}: {n(d.metrics[metric])}</title></circle>{((i%Math.ceil(data.length/4)===0&&i<data.length-2)||i===data.length-1)&&<text x={x(i)} y={H+15} fontSize="11" textAnchor="middle" fill="#718092">{d.label}</text>}</g>)}</svg><div className="chart-readout">{hover!==null&&data[hover]?<><b>{data[hover].label}</b><span>{n(data[hover].metrics.clicks)} cliques</span><span>{n(data[hover].metrics.conversions)} conversões</span><span>{money(data[hover].metrics.spend)}</span></>:<span>Passe sobre um ponto para ver os valores.</span>}</div></>}</section>;
}

function DataTable({title,rows,kind,money,control}:{
 title:string;rows:TableRow[]|null;kind:string;money:(v:number|null|undefined)=>string;control?:ReturnType<typeof useCampaignControl>
}){
 const [search,setSearch]=useState(''),[page,setPage]=useState(0),[sort,setSort]=useState<Metric>('spend');
 const filtered=(rows??[]).filter(r=>(r.name+' '+r.group+' '+r.campaign+' '+(r.texts??[]).join(' ')).toLocaleLowerCase().includes(search.toLocaleLowerCase()))
   .sort((a,b)=>(b[sort]??-1)-(a[sort]??-1));
 const last=Math.max(0,Math.ceil(filtered.length/10)-1),current=Math.min(page,last);
 const campaigns=kind==='campaigns';
 return <section className="panel traffic-table">
  <div className="traffic-section-title">
   <h2><HeadingIcon label={title}/>{title} <small>{rows?.length??'—'}</small></h2>
   <div className="traffic-table-tools">
    <input aria-label={'Buscar · '+title} placeholder="Buscar" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/>
    <select aria-label={'Ordenar · '+title} value={sort} onChange={e=>setSort(e.target.value as Metric)}>
     {Object.entries(metricLabels).map(([k,v])=><option key={k} value={k}>{v} ↓</option>)}
    </select>
   </div>
  </div>
  {control?.controls}
  {rows===null?<div className="state">Dados indisponíveis nesta coleta.</div>:<>
   <div className="table-scroll"><table><thead><tr>
    <th>{kind==='ads'?'Anúncio e textos':title}</th><th>{campaigns?'Tipo / estratégia':'Grupo / campanha'}</th>
    {campaigns&&<th>Orçamento/dia</th>}<th>Impressões</th><th>Cliques</th><th>CTR</th><th>Conversões</th><th>Investimento</th><th>Custo/conv.</th>
    {campaigns&&<><th>Parcela de impressões</th><th>Otimização</th></>}
   </tr></thead><tbody>{filtered.slice(current*10,current*10+10).map(r=>{
    const unknown=control&&r.status!=='REMOVED'&&(!control.current.has(r.id)||control.unverified(r.id));
    return <tr key={r.id}>
     <td><b>{r.name}</b>
      <div className="ad-row-meta">
       {unknown?<span className="ad-status">Sem status atual</span>:<span className={'ad-status status-'+(r.status??'unknown').toLowerCase()}>{label(r.status)}</span>}
       {control?.action(r.id)}{!campaigns&&r.type&&<small>{label(r.type)}</small>}
      </div>
      {r.texts&&<details><summary>Ver {r.texts.length} textos</summary>{r.texts.length?r.texts.map((t,i)=><p key={i}>{t}</p>):<p>Sem textos responsivos disponíveis.</p>}</details>}
     </td>
     <td>{campaigns?<>{label(r.type)}{r.strategy&&<small>{label(r.strategy)}</small>}</>:<>{r.group}<small>{r.campaign}</small></>}</td>
     {r.clicks===undefined?<td colSpan={9}>Sem métricas disponíveis no período.</td>:<>
      {campaigns&&<td>{money(r.budget)}</td>}
      <td>{n(r.impressions)}</td><td>{n(r.clicks)}</td><td>{percent(ratio(r.clicks,r.impressions??0))}</td>
      <td className="conversion-value">{n(r.conversions)}</td><td>{money(r.spend)}</td><td>{money(ratio(r.spend??0,r.conversions??0))}</td>
      {campaigns&&<><td>{r.share!=null&&r.share<.1?'< 10%':percent(r.share)}</td><td>{percent(r.optimization)}</td></>}
     </>}
    </tr>;
   })}</tbody></table></div>
   {!filtered.length&&<div className="state">Nenhum registro no filtro.</div>}
   <div className="traffic-pagination"><span>{filtered.length} registros</span>
    <button disabled={!current} onClick={()=>setPage(current-1)}>Anterior</button><span>{current+1} / {last+1}</span>
    <button disabled={current>=last} onClick={()=>setPage(current+1)}>Próxima</button>
   </div>
  </>}
 </section>;
}

export function PaidTraffic({campaignControl=false,budgets=false}:{campaignControl?:boolean;budgets?:boolean}){
 const {can}=useAccess();
 const [period,setPeriod]=usePeriod();
 const [draft,setDraft]=useState<{start:string;end:string}|null>(null),[campaign,setCampaign]=useState('');
 const control=useCampaignControl(campaignControl,campaign);
 const params=new URLSearchParams({...period,campaign});
 const query=useQuery({queryKey:['ads-detail',params.toString()],queryFn:({signal})=>getJson<AdsDetail>('/ads/detail?'+params,signal),placeholderData:keepPreviousData,staleTime:60_000});
 const d=query.isPlaceholderData&&period&&(query.data?.period.start!==period.start||query.data?.period.end!==period.end)?undefined:query.data,range=draft??period??d?.period,m=d?.total;
 usePeriod(d?.period);
 const googleLoading=useGoogleCoverage(d?.period,d?.available,d?.syncedAt);
 const crm=useQuery({queryKey:['ads-crm',d?.period.start,d?.period.end],enabled:can('overview')&&!!d?.period.start,queryFn:({signal})=>getJson<FunnelResult>('/funnel?'+new URLSearchParams({start:d!.period.start,end:d!.period.end,limit:'1'}),signal),staleTime:60_000});
 const options=new Map(d?.campaignOptions.map(c=>[c.id,c.name]));
 for(const c of control.current.values())options.set(c.id,c.name);
 const money=(v:number|null|undefined)=>v==null?'—':new Intl.NumberFormat('pt-BR',{style:'currency',currency:d?.currency??'BRL'}).format(v);
 return <div className="paid-traffic"><header className="page-header traffic-header"><h1>Tráfego pago</h1><form noValidate onChange={e=>{e.currentTarget.querySelector<HTMLInputElement>('input[aria-label="Data final"]')?.setCustomValidity('');}} onSubmit={e=>{e.preventDefault();if(!validatePeriodForm(e.currentTarget,range))return;if(range?.start&&range.end){setPeriod(range);setDraft(null);}}}><label>De<input type="date" required aria-label="Data inicial" value={range?.start??''} onChange={e=>setDraft({start:e.target.value,end:range?.end??e.target.value})}/></label><label>Até<input type="date" required min={range?.start} aria-label="Data final" value={range?.end??''} onChange={e=>setDraft({start:range?.start??e.target.value,end:e.target.value})}/></label><button type="submit">Aplicar</button></form><button className="quiet-button" disabled={query.isFetching||googleLoading.busy} onClick={()=>{googleLoading.retry();void query.refetch();if(can('overview'))void crm.refetch();}}>{googleLoading.busy?'Sincronizando':query.isFetching?'Carregando…':'Atualizar dados'}</button></header>
 <AdsBalance/>
 {googleLoading.message&&<p className="coverage-note" role="status">{googleLoading.message} {googleLoading.failed&&<button className="quiet-button" onClick={googleLoading.retry}>Tentar novamente</button>}</p>}
 {query.error&&<div role="alert" className="state error">Não foi possível carregar os dados. Verifique o período e tente novamente.</div>}{query.isPending&&<div className="state">Carregando Google Ads…</div>}
 {d&&<><div className="traffic-filter"><b className="google-brand"><GoogleAdsMark/>Google Ads</b><select aria-label="Campanha analisada" value={campaign} onChange={e=>setCampaign(e.target.value)}><option value="">Todas as campanhas</option>{[...options].map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>{budgets&&<Link to="/trafego/google/regras" className="br-link"><CalendarClock size={16}/>Regras de orçamento</Link>}<span>{d.syncedAt?new Date(d.syncedAt).toLocaleString('pt-BR',{timeZone:d.timezone}):'Sem sincronização'}</span></div>
 {!d.available&&<div className="panel traffic-unavailable">{d.coverage?`Dados disponíveis de ${d.coverage.start.split('-').reverse().join('/')} a ${d.coverage.end.split('-').reverse().join('/')}. O intervalo escolhido precisa de sincronização adicional.`:'Aguardando sincronização do Google Ads.'}</div>}
 <section className="kpis traffic-kpis">{[['Investimento',money(m?.spend)],['Cliques',n(m?.clicks)],['Conversões',n(m?.conversions)],['Custo por conversão',money(m?ratio(m.spend,m.conversions):null)]].map(([name,value])=><article className="kpi" key={name}><MetricIcon label={name}/><span>{name}</span><strong>{value}</strong></article>)}</section>
 <section className="panel traffic-flow">{[['Impressões',n(m?.impressions)],['CTR',percent(m?ratio(m.clicks,m.impressions):null)],['Cliques',n(m?.clicks)],['Conversões / cliques',percent(m?ratio(m.conversions,m.clicks):null)],['Conversões',n(m?.conversions)],['CPC médio',money(m?ratio(m.spend,m.clicks):null)]].map(([k,v])=><div key={k}><strong>{v}</strong><span>{k}</span></div>)}</section>
 <DataTable title="Campanhas" rows={campaignRows(d.available?d.campaigns:null,control.current,campaign)} kind="campaigns" money={money} control={campaignControl?control:undefined}/>
 <DataTable title="Palavras-chave" rows={d.keywords} kind="keywords" money={money}/><DataTable title="Grupos de anúncios" rows={d.groups} kind="groups" money={money}/><DataTable title="Termos de pesquisa" rows={d.terms} kind="terms" money={money}/><DataTable title="Anúncios e textos" rows={d.ads} kind="ads" money={money}/>
 <div className="traffic-chart-grid"><Chart title="Evolução diária" data={d.available?d.daily:null} money={money}/><Chart title="Dias da semana" data={d.available?d.weekdays:null} money={money}/><Chart title="Horários" data={d.hours} money={money}/></div>
 {can('overview')&&<section className="panel traffic-crm"><div className="traffic-section-title"><h2><HeadingIcon label="Google + CRM"/>Google + CRM</h2><span>Todos os leads do período</span></div><div className="traffic-flow">{[['CTA do site',n(crm.data?.metrics.site)],['Etiqueta Google',n(crm.data?.origins.find(o=>o.id==='google')?.count)],['Vendas atribuídas','—'],['Receita atribuída','—'],['ROAS','—']].map(([k,v])=><div key={k}><strong>{v}</strong><span>{k}</span></div>)}</div><p className="coverage-note">CTA e etiqueta são indícios de origem. Atribuição a anúncios, vendas e receita ainda não estão confirmadas; este bloco não é filtrado por campanha.</p></section>}
 <details className="traffic-notes"><summary>Cobertura e critérios</summary><p>Conversões do Google Ads por data da interação, podendo incluir frações. São ações configuradas na conta, não pessoas únicas. Dias e horários usam {d.timezone}. Cada gráfico mostra uma métrica por vez para não misturar reais com quantidades na mesma escala.</p><p>Termos de pesquisa mostram apenas os dados disponibilizados pelo Google; seus totais podem ser menores que os das campanhas. Métricas de anúncios pertencem ao anúncio completo, não a cada texto. Orçamento, estratégia e otimização refletem a última coleta. A parcela de impressões está disponível somente para a janela completa sincronizada. {campaignControl&&'O status das campanhas é consultado diretamente no Google Ads, independentemente do período. Uma campanha ativa pode ter restrições de veiculação.'}</p><p>O painel reutiliza os dados por uma hora. Atualizar dados consulta o Google respeitando intervalo mínimo de dez minutos. Os últimos sete dias são atualizados nas coletas frequentes; 90 dias são reconciliados diariamente e o histórico completo, semanalmente. Última coleta: {d.syncedAt?new Date(d.syncedAt).toLocaleString('pt-BR',{timeZone:d.timezone}):'—'}.</p></details></>}
 </div>;
}
