import {useAccess} from './Auth';
import {useEffect,useMemo,useRef,useState} from 'react';
import {keepPreviousData,useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {ExternalLink,ImageOff,Instagram,RefreshCw,Search,ChevronDown,Info} from 'lucide-react';
import {getJson,sendJson} from './api';
import {usePeriod,validatePeriodForm} from './usePeriod';
import {MetaMark} from './Presentation';
import {useCampaignControl} from './CampaignControl';
import {metaCampaignRows,type MetaTableRow} from './metaCampaignRows';
import {actionLabel,preferredActions,sumMeta,metaAccounts,metaCardAccountId,type MetaDashboard,type MetaRow,type MetaMetrics} from '../../shared/meta';
import type {Period} from '../../shared/period';
import './traffic.css';
import './meta.css';

const n=(v:number|null|undefined)=>v==null?'—':new Intl.NumberFormat('pt-BR',{maximumFractionDigits:2}).format(v);
const money=(v:number|null|undefined,currency='BRL')=>v==null?'—':new Intl.NumberFormat('pt-BR',{style:'currency',currency}).format(v);
const divide=(a:number|undefined,b:number|undefined)=>a!=null&&b?a/b:null;
const pct=(v:number|null)=>v==null?'—':n(v*100)+'%';
const when=(s:string|null)=>s?new Date(s).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'}):'Sem coleta';
const result=(m:MetaMetrics|undefined|null,action:string)=>m&&action?(m.actions[action]??0):null;
const statusLabels:Record<string,string>={ACTIVE:'Ativo',PAUSED:'Pausado',CAMPAIGN_PAUSED:'Campanha pausada',ADSET_PAUSED:'Conjunto pausado',ARCHIVED:'Arquivado',DELETED:'Excluído',PENDING_REVIEW:'Em análise',DISAPPROVED:'Reprovado',WITH_ISSUES:'Com pendências'};
const objectiveLabels:Record<string,string>={OUTCOME_LEADS:'Leads',OUTCOME_ENGAGEMENT:'Engajamento',OUTCOME_SALES:'Vendas',OUTCOME_TRAFFIC:'Tráfego',OUTCOME_AWARENESS:'Reconhecimento',OUTCOME_APP_PROMOTION:'Promoção de aplicativo'};
const formatLabels:Record<string,string>={VIDEO:'Vídeo',CAROUSEL:'Carrossel',PHOTO:'Imagem',SHARE:'Publicação',STATUS:'Publicação',LINK:'Link'};
function AdStatus({value}:{value?:string}){return <span className={'meta-status '+(value==='ACTIVE'?'is-active':value?.includes('PAUSED')?'is-paused':'is-neutral')}>{value?statusLabels[value]??value.replaceAll('_',' '):'Status indisponível'}</span>;}
function noticeLabel(message:string){
 if(message.startsWith('Resumo disponível.'))return 'Resumo disponível';
 if(message.startsWith('Métricas diárias disponíveis.'))return 'Métricas diárias';
 if(message.startsWith('Coleta parcial:'))return 'Coleta parcial';
 if(message.startsWith('Selecione uma conta'))return 'Moedas diferentes';
 return 'Aviso da Meta';
}
function MetaNotice({label,message}:{label:string;message:string}){return <details className="meta-inline-notice"><summary><Info size={13}/>{label}</summary><div className="meta-notice-detail">{message}</div></details>;}
type Sync={status:string;completedAt?:string;publishedAt?:string;message?:string};
export function useMetaSync(period:Period,needed:boolean){
 const client=useQueryClient();const [manual,setManual]=useState(0);
 const automatic=useQuery({queryKey:['meta-ensure',period.start,period.end],enabled:needed,queryFn:()=>sendJson<Sync>('/meta/sync','POST',period),staleTime:60000,retry:false,refetchOnWindowFocus:false});
 const refresh=useMutation({mutationFn:()=>sendJson<Sync>('/meta/sync','POST',{...period,refresh:true}),onSuccess:d=>{if(d.status==='running')setManual(Date.now());else void client.invalidateQueries({queryKey:['meta-detail']});}});
 const polling=useQuery({queryKey:['meta-poll',period.start,period.end,automatic.dataUpdatedAt,manual],enabled:automatic.data?.status==='running'||manual>0,queryFn:({signal})=>getJson<Sync>('/meta/sync',signal),refetchInterval:q=>['complete','error'].includes(q.state.data?.status??'')?false:4000,retry:false});
 const state=polling.data??automatic.data;
 useEffect(()=>{if(state?.status==='complete'||state?.status==='error'||state?.publishedAt)void client.invalidateQueries({queryKey:['meta-detail']});},[state?.status,state?.completedAt,state?.publishedAt,client]);
 return {busy:refresh.isPending||automatic.isFetching||state?.status==='running',error:refresh.error?.message??automatic.error?.message??polling.error?.message??(state?.status==='error'?state.message:null),refresh:()=>refresh.mutate()};
}
function MetaTable({title,rows,action,currency,control,pending}:{
 title:string;rows:MetaTableRow[];action:string;currency:string;control?:ReturnType<typeof useCampaignControl>;pending?:boolean;
}){
 const [search,setSearch]=useState(''),[sort,setSort]=useState('spend'),[page,setPage]=useState(0);
 const score=(r:MetaTableRow)=>r.noMetrics?-Infinity:sort==='conversions'?result(r,action)??0:sort==='cpa'?-(divide(r.spend,result(r,action)??0)??Infinity):r[sort as 'spend'|'clicks'|'impressions'];
 const filtered=rows.filter(r=>(r.name+' '+r.campaignName+' '+r.adsetName).toLocaleLowerCase().includes(search.toLocaleLowerCase())).sort((a,b)=>score(b)-score(a));
 const last=Math.max(0,Math.ceil(filtered.length/8)-1),current=Math.min(page,last);
 return <section className="panel traffic-table meta-table"><div className="traffic-section-title"><h2>{title}<small>{rows.length}</small></h2><div className="traffic-table-tools"><input aria-label={'Buscar '+title} placeholder="Buscar" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/><select aria-label={'Ordenar '+title} value={sort} onChange={e=>setSort(e.target.value)}><option value="spend">Investimento ↓</option><option value="clicks">Cliques ↓</option><option value="conversions">Conversões ↓</option><option value="cpa">Menor custo/conv.</option></select></div></div>
 {pending&&<div className="campaign-tools pending" role="status"><b>JBR CARTÃO</b>Somente leitura enquanto o token de gerenciamento estiver pendente.</div>}
 {control?.controls}
 <div className="table-scroll"><table><thead><tr><th>{title}</th><th>{control?'Status':'Status da coleta'}</th><th>Investimento</th><th>Alcance</th><th>Impressões</th><th>Cliques</th><th>CTR</th><th>CPC</th><th title={actionLabel(action)}>Conversões</th><th>Custo/conv.</th></tr></thead>
 <tbody>{filtered.slice(current*8,current*8+8).map(r=>{
  const card=control&&r.accountId===metaCardAccountId;
  const live=card&&control.current.has(r.id);
  const status=card&&(!live||control.unverified(r.id))&&!['ARCHIVED','DELETED'].includes(r.status??'')?'':r.status;
  return <tr key={r.accountId+':'+r.id}>
   <td><b>{r.name}</b><small>{title==='Campanhas'?
    [metaAccounts.find(a=>a.id===r.accountId)?.name,objectiveLabels[r.objective??'']??r.objective?.replaceAll('_',' ')].filter(Boolean).join(' · '):r.campaignName}</small></td>
   <td><div className="ad-row-meta"><AdStatus value={status}/>{live&&control.action(r.id)}</div></td>
   {r.noMetrics?<td colSpan={8}>Sem métricas disponíveis no período.</td>:<>
    <td>{money(r.spend,currency)}</td><td>{n(r.reach)}</td><td>{n(r.impressions)}</td><td>{n(r.clicks)}</td>
    <td>{pct(divide(r.clicks,r.impressions))}</td><td>{money(divide(r.spend,r.clicks),currency)}</td>
    <td className="meta-result">{n(result(r,action))}</td><td>{money(divide(r.spend,result(r,action)??0),currency)}</td>
   </>}
  </tr>;
 })}</tbody></table></div>
 {!filtered.length&&<div className="state">Nenhum registro neste filtro e período.</div>}
 <div className="traffic-pagination"><span>{filtered.length} registros</span><button disabled={!current} onClick={()=>setPage(current-1)}>Anterior</button><span>{current+1} / {last+1}</span><button disabled={current===last} onClick={()=>setPage(current+1)}>Próxima</button></div></section>;
}
function CreativeImage({src,name}:{src?:string|null;name:string}){const [failed,setFailed]=useState(false);useEffect(()=>setFailed(false),[src]);return src&&!failed?<img loading="lazy" referrerPolicy="no-referrer" src={src} alt={name} onError={()=>setFailed(true)}/>:<div className="meta-no-image"><ImageOff size={28}/><span>Prévia indisponível</span></div>;}
function Sponsored({rows,action,currency}:{rows:MetaRow[];action:string;currency:string}){
 const [search,setSearch]=useState(''),[status,setStatus]=useState(''),[sort,setSort]=useState('spend'),[page,setPage]=useState(0),[format,setFormat]=useState('');
 const filtered=rows.filter(r=>(!status||r.status===status)&&(!format||r.creative?.format===format)&&(r.name+' '+r.campaignName+' '+r.creative?.body).toLocaleLowerCase().includes(search.toLocaleLowerCase())).sort((a,b)=>sort==='conversions'?(result(b,action)??0)-(result(a,action)??0):sort==='reach'?(b.reach??0)-(a.reach??0):b.spend-a.spend);
 const last=Math.max(0,Math.ceil(filtered.length/8)-1),current=Math.min(page,last);
 return <section className="meta-sponsored"><div className="traffic-section-title"><h2><Instagram size={20}/>Conteúdos patrocinados no Instagram <small>{rows.length}</small></h2><span>Desempenho pago no Instagram</span></div>
 <div className="meta-gallery-tools"><label><Search size={16}/><input aria-label="Buscar conteúdo patrocinado" placeholder="Anúncio, campanha ou texto" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/></label><select aria-label="Status do conteúdo" value={status} onChange={e=>{setStatus(e.target.value);setPage(0);}}><option value="">Todos os status</option>{[...new Set(rows.map(r=>r.status).filter(Boolean))].map(s=><option key={s} value={s}>{statusLabels[s!]??s}</option>)}</select><select aria-label="Formato do conteúdo" value={format} onChange={e=>setFormat(e.target.value)}><option value="">Todos os formatos</option>{[...new Set(rows.map(r=>r.creative?.format).filter(Boolean))].map(f=><option key={f} value={f}>{formatLabels[f!]??f}</option>)}</select><select aria-label="Ordenar conteúdos" value={sort} onChange={e=>setSort(e.target.value)}><option value="spend">Maior investimento</option><option value="conversions">Mais conversões</option><option value="reach">Maior alcance</option></select></div>
 <div className="meta-creative-grid">{filtered.slice(current*8,current*8+8).map(r=><article className="meta-creative" key={r.accountId+':'+r.id}><div className="meta-creative-top"><AdStatus value={r.status}/><Instagram size={15}/></div><div className="meta-creative-image"><CreativeImage src={r.creative?.image} name={r.name}/>{r.creative?.format==='VIDEO'&&<span>Vídeo</span>}</div><div className="meta-creative-body"><h3 title={r.name}>{r.name}</h3><small>{r.campaignName}</small>{r.creative?.body&&<details><summary>Texto do anúncio</summary><p>{r.creative.body}</p></details>}<dl>{[['Investimento',money(r.spend,currency)],['Alcance',n(r.reach)],['Cliques',n(r.clicks)],['CTR',pct(divide(r.clicks,r.impressions))],['Conversões',n(result(r,action))],['Custo/conv.',money(divide(r.spend,result(r,action)??0),currency)]].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl><details className="meta-creative-metrics"><summary>Mais indicadores</summary><dl>{[['Impressões',n(r.impressions)],['Frequência',n(divide(r.impressions,r.reach??0))],['Cliques no link',n(r.linkClicks)],['CPC',money(divide(r.spend,r.clicks),currency)],['Engajamentos',n(r.actions.post_engagement??null)],['Visualizações de vídeo',n(r.actions.video_view??null)]].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></details><footer>{r.creative?.permalink?<a href={r.creative.permalink} target="_blank" rel="noopener noreferrer">Ver publicação <ExternalLink size={13}/></a>:<span>Link da publicação indisponível</span>}<a href={'https://adsmanager.facebook.com/adsmanager/manage/ads?act='+r.accountId+'&selected_ad_ids='+r.id} target="_blank" rel="noopener noreferrer" title="Abrir anúncio no Gerenciador da Meta"><ExternalLink size={14}/><span className="sr-only">Abrir anúncio</span></a></footer></div></article>)}</div>
 {!filtered.length&&<div className="panel state">Nenhuma veiculação no Instagram disponível neste filtro.</div>}<div className="traffic-pagination"><span>{filtered.length} anúncios · métricas por anúncio, não por publicação única</span><button disabled={!current} onClick={()=>setPage(current-1)}>Anterior</button><span>{current+1} / {last+1}</span><button disabled={current===last} onClick={()=>setPage(current+1)}>Próxima</button></div></section>;
}
function Actions({m}:{m:MetaMetrics}){
 const groups=[{name:'Contatos e conversões',test:(k:string)=>/lead|purchase|messaging|contact|registration|checkout|cart/.test(k)},{name:'Cliques e tráfego',test:(k:string)=>/click|landing_page/.test(k)},{name:'Engajamento',test:(_:string)=>true}];
 const used=new Set<string>();return <section className="meta-actions"><div className="traffic-section-title"><h2>Ações dos anúncios</h2><span title="Uma mesma pessoa pode gerar várias ações. Não somamos categorias sobrepostas."><Info size={13}/> Ações podem se sobrepor</span></div><div className="meta-actions-grid">{groups.map(g=>{const entries=Object.entries(m.actions).filter(([k])=>!used.has(k)&&g.test(k)).sort((a,b)=>b[1]-a[1]);entries.forEach(([k])=>used.add(k));return <article className="panel" key={g.name}><h3>{g.name}</h3>{entries.length?<dl>{entries.map(([k,v])=><div key={k}><dt title={k}>{actionLabel(k)}</dt><dd>{n(v)}</dd></div>)}</dl>:<p className="coverage-note">Sem ações informadas.</p>}</article>;})}</div></section>;
}
function Daily({rows,currency}:{rows:MetaRow[];currency:string}){
 const [metric,setMetric]=useState<'spend'|'clicks'|'impressions'>('clicks');
 const byDay=new Map<string,number>();rows.forEach(r=>byDay.set(r.date!, (byDay.get(r.date!)??0)+r[metric]));const data=[...byDay].sort((a,b)=>a[0].localeCompare(b[0]));const max=Math.max(1,...data.map(d=>d[1]));
 return <section className="panel meta-daily"><div className="traffic-section-title"><h2>Evolução diária</h2><select aria-label="Métrica da evolução Meta" value={metric} onChange={e=>setMetric(e.target.value as typeof metric)}><option value="clicks">Cliques</option><option value="spend">Investimento</option><option value="impressions">Impressões</option></select></div><svg viewBox="0 0 1000 175" role="img" aria-label="Evolução diária da Meta"><line x1="35" x2="970" y1="140" y2="140" stroke="#dce5f1"/><polyline fill="none" stroke="#2477ef" strokeWidth="2" points={data.map((d,i)=>`${35+i*935/Math.max(1,data.length-1)},${140-d[1]/max*115}`).join(' ')}/>{data.map((d,i)=><g key={d[0]}><circle cx={35+i*935/Math.max(1,data.length-1)} cy={140-d[1]/max*115} r="3" fill="#2477ef"><title>{d[0].split('-').reverse().join('/')}: {metric==='spend'?money(d[1],currency):n(d[1])}</title></circle>{i%Math.max(1,Math.ceil(data.length/8))===0&&<text x={35+i*935/Math.max(1,data.length-1)} y="165" fontSize="12" textAnchor="middle" fill="#70809b">{d[0].slice(5).split('-').reverse().join('/')}</text>}</g>)}</svg></section>;
}
export function MetaTraffic({enabled=true}:{enabled?:boolean}){
 const {can}=useAccess();
 const fallback=useMemo(()=>{const end=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());return {start:new Date(Date.parse(end)-29*86400000).toISOString().slice(0,10),end};},[]);
 const [saved,setPeriod]=usePeriod(fallback),period=saved??fallback;
 const [draft,setDraft]=useState<Period|null>(null),[account,setAccount]=useState(''),[campaign,setCampaign]=useState(''),[chosenAction,setAction]=useState('');const range=draft??period;
 const query=useQuery({queryKey:['meta-detail',period.start,period.end,account],enabled,queryFn:({signal})=>getJson<MetaDashboard>('/meta/detail?'+new URLSearchParams({...period,account}),signal),staleTime:60000,placeholderData:keepPreviousData});
 const lastData=useRef<MetaDashboard|undefined>(undefined);
 useEffect(()=>{if(query.data&&!query.isPlaceholderData)lastData.current=query.data;},[query.data,query.isPlaceholderData]);
 const raw=query.data??(query.isError?lastData.current:undefined),previous=!!raw&&(query.isPlaceholderData||(!query.data&&query.isError));
 const sync=useMetaSync(period,enabled&&!previous&&!!raw&&(!raw.available||raw.stale||!!raw.needsSync));
 const showCard=enabled&&!previous&&(!account||account===metaCardAccountId);
 const canManage=can('metaCampaigns')&&showCard&&raw?.campaignControl==='configured';
 const control=useCampaignControl(canManage,campaign,'meta');
 const campaignOptions=metaCampaignRows(raw?.campaigns??[],control.current);
 const chosenCampaign=campaignOptions.some(r=>r.id===campaign)?campaign:'';
 const campaignRows=chosenCampaign?campaignOptions.filter(r=>r.id===chosenCampaign):campaignOptions;
 const d=raw&&chosenCampaign?{...raw,total:raw.available&&raw.currencies.length===1&&!campaignRows[0]?.noMetrics?sumMeta(raw.campaigns.filter(r=>r.id===chosenCampaign)):null,campaigns:raw.campaigns.filter(r=>r.id===chosenCampaign),adsets:raw.adsets.filter(r=>r.campaignId===chosenCampaign),ads:raw.ads.filter(r=>r.campaignId===chosenCampaign),instagram:raw.instagram.filter(r=>r.campaignId===chosenCampaign)}:raw;
 const options=Object.keys(d?.total?.actions??{}).sort((a,b)=>actionLabel(a).localeCompare(actionLabel(b),'pt-BR'));
 const action=options.includes(chosenAction)?chosenAction:preferredActions.find(a=>options.includes(a))??'';
 const m=d?.total,conversions=result(m,action),currency=d?.currencies.length===1?d.currencies[0]:'BRL';
 const purchase=['purchase','omni_purchase','offsite_conversion.fb_pixel_purchase'].includes(action),roas=purchase?divide(m?.values[action],m?.spend):null;
 const top=d?.campaigns.filter(r=>(result(r,action)??0)>0)??[],most=[...top].sort((a,b)=>(result(b,action)??0)-(result(a,action)??0))[0],cheapest=[...top].sort((a,b)=>a.spend/result(a,action)!-b.spend/result(b,action)!)[0],largest=[...(d?.campaigns??[])].sort((a,b)=>b.spend-a.spend)[0];
 return <div className="paid-traffic meta-traffic"><header className="page-header traffic-header"><h1><MetaMark/>Meta Ads</h1><form noValidate onChange={e=>e.currentTarget.querySelector<HTMLInputElement>('input[aria-label="Data final"]')?.setCustomValidity('')} onSubmit={e=>{e.preventDefault();if(validatePeriodForm(e.currentTarget,range)){setPeriod(range);setDraft(null);}}}><label>De<input aria-label="Data inicial" type="date" required value={range.start} onChange={e=>setDraft({...range,start:e.target.value})}/></label><label>Até<input aria-label="Data final" type="date" required min={range.start} max={fallback.end} value={range.end} onChange={e=>setDraft({...range,end:e.target.value})}/></label><button>Aplicar</button></form><button className="quiet-button meta-refresh" disabled={!enabled||sync.busy} onClick={sync.refresh}><RefreshCw size={14} className={sync.busy?'meta-spinning':''}/>{sync.busy?'Sincronizando':'Atualizar dados'}</button></header>
 {!enabled?<div className="panel state">O painel Meta está disponível no ambiente conectado ao MongoDB.</div>:<>
 <div className="meta-filter-bar"><select aria-label="Conta de anúncios Meta" value={account} onChange={e=>{setAccount(e.target.value);setCampaign('');}}><option value="">Todas as contas</option>{raw?.accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select><select aria-label="Campanha Meta" value={chosenCampaign} onChange={e=>setCampaign(e.target.value)}><option value="">Todas as campanhas</option>{campaignOptions.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select><label>Conversão<select aria-label="Ação de conversão Meta" value={action} onChange={e=>setAction(e.target.value)}><option value="">Selecionar ação</option>{options.map(k=><option key={k} value={k}>{actionLabel(k)}</option>)}</select></label><div className="meta-filter-notices" aria-label="Avisos da Meta">{previous?<div className="meta-selection-status" role="status">{query.isError?'Dados da seleção anterior':<><RefreshCw size={14} className="meta-spinning"/>Carregando · dados anteriores</>}</div>:<>{sync.busy&&<MetaNotice label="Atualizando" message="Atualizando relatórios da Meta. Você pode continuar usando o CRM."/>}{d?.warnings.map(w=><MetaNotice key={w} label={noticeLabel(w)} message={w}/>)}</>}</div><span>{when(d?.syncedAt??null)}</span></div>
 {query.isPending&&!raw&&<div className="state">Carregando Meta Ads…</div>}{(query.error||sync.error)&&<div className="meta-notice" role="alert">{query.error?'Não foi possível carregar a seleção.':sync.error} <button className="quiet-button" onClick={()=>{if(query.error)void query.refetch();else sync.refresh();}}>Tentar novamente</button></div>}
 {d&&<><div className="meta-account-strip">{d.accounts.map(a=><button key={a.id} className={account===a.id?'selected':''} onClick={()=>{setAccount(account===a.id?'':a.id);setCampaign('');}}><i className={a.available?'ready':''}/><span>{a.name}</span><small>{a.available?(a.status===3?'Conta com restrição · histórico disponível':'Dados disponíveis'):'Aguardando coleta'}</small></button>)}</div>
 <div className={'meta-results'+(previous?' meta-results-previous':'')} aria-busy={query.isPlaceholderData} inert={previous}>
 <section className="meta-kpis">{[['Investimento',money(m?.spend,currency)],['Cliques',n(m?.clicks)],['Conversões',n(conversions)],['CPC',money(divide(m?.spend,m?.clicks),currency)],['Custo por conversão',money(divide(m?.spend,conversions??0),currency)],['CTR',pct(divide(m?.clicks,m?.impressions))]].map(([k,v],i)=><article className={'panel '+(i===0?'meta-investment':'')} key={k}><span>{k}{k==='Conversões'&&<Info size={12} aria-label="A ação selecionada define as conversões"/>}</span><strong>{v}</strong></article>)}</section>
 <section className="panel meta-flow">{[['Impressões',n(m?.impressions)],['Alcance',n(m?.reach)],['Frequência',n(divide(m?.impressions,m?.reach??0))],['Cliques no link',n(m?.linkClicks)],['Conversões / cliques',pct(divide(conversions??undefined,m?.clicks))],['ROAS da ação',roas==null?'—':n(roas)+'×']].map(([k,v])=><div key={k}><strong>{v}</strong><span>{k}</span></div>)}</section>
 <div className="meta-highlights">{[['Mais conversões',most,most?n(result(most,action))+' · '+actionLabel(action):'Selecione uma ação com resultados'],['Menor custo por conversão',cheapest,cheapest?money(divide(cheapest.spend,result(cheapest,action)??0),currency):'Sem base de comparação'],['Maior investimento',largest,largest?money(largest.spend,currency):'Sem campanha no período']].map(([label,row,value])=><article className="panel" key={String(label)}><span>{String(label)}</span><b>{typeof row==='object'&&row?row.name:'—'}</b><small>{String(value)}</small></article>)}</div>
 <MetaTable title="Campanhas" rows={campaignRows} action={action} currency={currency} control={canManage?control:undefined} pending={can('metaCampaigns')&&showCard&&raw?.campaignControl==='pending'}/><MetaTable title="Conjuntos de anúncios" rows={d.adsets} action={action} currency={currency}/>
 {m&&<Actions m={m}/>}<Sponsored rows={d.instagram} action={action} currency={currency}/><MetaTable title="Anúncios" rows={d.ads} action={action} currency={currency}/>
 {!chosenCampaign&&<Daily rows={d.daily} currency={currency}/>}
 <details className="traffic-notes"><summary><ChevronDown size={14}/> Critérios das métricas e cobertura</summary><p>Conversões: {action?actionLabel(action):'selecione uma ação'}. Cada ação é contada separadamente; leads, mensagens e engajamentos podem se sobrepor. A taxa exibida é ações ÷ cliques, não pessoas únicas nem uma taxa estritamente pós-clique. A Meta pode atribuir ações após visualização.</p><p>Os relatórios usam a atribuição dos conjuntos de anúncios e a data da impressão. Alcance e frequência só aparecem quando há um único total de conta ou campanha; não somamos alcance entre contas, dias ou anúncios. ROAS depende do valor de compras informado pela Meta. Não é faturamento confirmado pelo CRM.</p><p>A galeria mostra anúncios com veiculação no Instagram no período e métricas apenas dessa plataforma. A prévia é o criativo fornecido pela Meta e pode variar por posicionamento. Não inclui desempenho orgânico do perfil. Uma publicação pode aparecer em vários anúncios. O status das campanhas gerenciáveis da JBR CARTÃO é consultado na Meta. Uma campanha ativa depende da aprovação e da configuração dos conjuntos e anúncios para veicular. Os demais status e textos refletem a coleta mais recente.</p><p>Ao abrir o painel, lemos o MongoDB. Dias já coletados são compartilhados entre períodos: buscamos os ausentes e revisamos dias recentes para incorporar conversões tardias. O histórico é revisado semanalmente. Alcance exige uma consulta para o intervalo exato e é complementado em segundo plano. Atualizações manuais respeitam dez minutos. O cache tem limites de tamanho e retenção de trinta dias; não baixamos imagens nem vídeos. Última coleta: {when(d.syncedAt)}.</p></details></div></>}
 </>}</div>;
}
