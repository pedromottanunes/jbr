import {AnalyzeButton} from './AnalyzeButton';
import {useDebouncedValue} from './useDebouncedValue';
import {useCallback,useEffect,useRef,useState} from 'react';
import {keepPreviousData,useQuery} from '@tanstack/react-query';
import {useSearchParams} from 'react-router-dom';
import {ChevronLeft,ChevronRight,Search,X} from 'lucide-react';
import {getJson,formatNumber} from './api';
import type {Status} from './ConnectedPages';
import './leads.css';
import {ContactAvatar,LeadTag} from './Presentation';
import {groupTags, type TagCategory} from '../../shared/lead-tags';
type Tag={name:string;scopes:('contato'|'conversa')[]};
type Lead={id:string;label:string;phone:string|null;firstInboundAt:string|null;source:string;tags:Tag[];conversationCount:number;lastActivity:string|null};
type Detail=Omit<Lead,'conversationCount'|'lastActivity'>&{chats:{id:string;at:string|null;isOpen:number;messageCount:number;limited:number}[]};
type Page={items:Lead[];total:number;nextCursor:number|null};
const date=(v:string|null|undefined)=>v?new Date(v).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'}):'—';
const columns:{id:TagCategory;label:string}[]=[{id:'origem',label:'Origem indicada'},{id:'atendimento',label:'Atendimento'},{id:'servico',label:'Serviço'},{id:'responsavel',label:'Responsável'},{id:'outras',label:'Outras'}];
function Tags({tags,empty='Não informado'}:{tags:Tag[];empty?:string}){return <div className="leads-tags">{tags.length?tags.map(t=><LeadTag key={t.name} name={t.name} title={'Observada em '+t.scopes.join(' e ')}/>):<span className="no-tags" aria-label={empty} title={empty}>—</span>}</div>;}
export function Leads({status}:{status:Status}){
 const [search,setSearch]=useState(''),[tag,setTag]=useState(''),[cursor,setCursor]=useState(0);const q=useDebouncedValue(search);
 const [urlParams,setUrlParams]=useSearchParams(),chatId=urlParams.get('chat'),leadId=urlParams.get('lead');
 const lookup=useQuery({queryKey:['lead-conversation',chatId,status.publishedAt],enabled:!!chatId&&!leadId,queryFn:({signal})=>getJson<{chat:{contact_id:string}}>('/conversations/'+encodeURIComponent(chatId!),signal)});
 const selected=leadId??(chatId?lookup.data?.chat.contact_id:null),drawerOpen=!!(leadId||chatId);
 const setSelected=useCallback((id:string|null)=>setUrlParams(current=>{const next=new URLSearchParams(current);next.delete('chat');next.delete('message');if(id)next.set('lead',id);else next.delete('lead');return next;},{replace:true}),[setUrlParams]);
 const closeRef=useRef<HTMLButtonElement>(null);
 useEffect(()=>{if(!drawerOpen)return;const previous=document.activeElement as HTMLElement|null;closeRef.current?.focus();const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!document.querySelector('dialog.ai-dialog[open]'))setSelected(null);};document.addEventListener('keydown',onKey);return()=>{document.removeEventListener('keydown',onKey);previous?.focus();};},[drawerOpen,setSelected]);
 const params=new URLSearchParams({q,tag,cursor:String(cursor)});
 const list=useQuery({queryKey:['lead-list',params.toString(),status.publishedAt],queryFn:({signal})=>getJson<Page>('/leads?'+params,signal),placeholderData:keepPreviousData});
 const tags=useQuery({queryKey:['lead-tags',status.publishedAt],queryFn:({signal})=>getJson<{name:string;count:number}[]>('/leads/tags',signal)});
 const detail=useQuery({queryKey:['lead-detail',selected,status.publishedAt],enabled:!!selected,queryFn:({signal})=>getJson<Detail>('/leads/'+encodeURIComponent(selected!),signal)});
 return <div className="leads-page"><header className="page-header compact-header leads-header"><h1>Leads</h1><div className="header-tools"><label className="search"><Search size={18}/><input aria-label="Buscar lead" placeholder="Nome ou telefone" value={search} onChange={e=>{setSearch(e.target.value);setCursor(0);}}/></label><select aria-label="Filtrar etiqueta" value={tag} onChange={e=>{setTag(e.target.value);setCursor(0);}}><option value="">Todas as etiquetas</option>{tags.data?.map(t=><option key={t.name} value={t.name}>{t.name} ({formatNumber(t.count)})</option>)}</select><span className="result-count">{list.data?formatNumber(list.data.total):'—'} contatos</span></div><div className="header-right"><span className="period">{date(status.publishedAt)}</span><span className="read-only">Somente leitura</span></div></header>
 {tags.error&&<div className="state error" role="alert">Não foi possível carregar as etiquetas.</div>}{list.error&&<div className="state error" role="alert">Não foi possível carregar os contatos.</div>}{list.isPending&&<div className="state">Carregando contatos…</div>}
 {list.data&&<section className="panel leads-table"><div className="table-scroll"><table><thead><tr><th className="lead-contact-column">Contato</th>{columns.map(c=><th key={c.id} className={"lead-"+c.id+"-column"}>{c.label}</th>)}<th className="lead-activity-column">Última atividade</th></tr></thead><tbody>{list.data.items.map(l=>{const groups=groupTags(l.tags);return <tr key={l.id} className={selected===l.id?'selected-lead':''}><td><button className="lead-row-button" onClick={()=>setSelected(l.id)}><ContactAvatar name={l.label}/><span className="contact-identity"><b>{l.label}</b><small>{l.phone??'Sem telefone'}</small></span></button></td>{columns.map(c=><td key={c.id}><Tags tags={groups[c.id]} empty={c.id==='origem'?'Origem não identificada':'Não informado'}/></td>)}<td>{date(l.lastActivity)}</td></tr>;})}</tbody></table></div>{!list.data.items.length&&<div className="state">Nenhum contato encontrado.</div>}<div className="funnel-pagination"><span>{list.data.total?cursor+1:0}–{Math.min(cursor+25,list.data.total)} de {formatNumber(list.data.total)}</span><button aria-label="Página anterior" disabled={!cursor||list.isFetching} onClick={()=>setCursor(Math.max(0,cursor-25))}><ChevronLeft size={18}/></button><button aria-label="Próxima página" disabled={list.data.nextCursor===null||list.isFetching} onClick={()=>setCursor(list.data!.nextCursor!)}><ChevronRight size={18}/></button></div></section>}
 <div className="leads-note">Etiquetas observadas no histórico disponível. A lista reúne contatos por ID do Umbler.</div>
 {drawerOpen&&<div className="lead-drawer-backdrop" onClick={()=>setSelected(null)}><aside className="lead-drawer" role="dialog" aria-modal="true" aria-label="Ficha do lead" onClick={e=>e.stopPropagation()}><div className="drawer-heading">{detail.data&&<ContactAvatar name={detail.data.label}/>}<div><span>FICHA DO LEAD</span><h2>{detail.data?.label??'Carregando…'}</h2></div><button ref={closeRef} aria-label="Fechar ficha" onClick={()=>setSelected(null)}><X size={20}/></button></div>{detail.isPending&&!lookup.error&&<div className="state">Carregando…</div>}{(detail.error||lookup.error)&&<div className="state error" role="alert">Não foi possível carregar o contato.</div>}{detail.data&&<><dl className="lead-facts"><dt>Telefone</dt><dd>{detail.data.phone??'—'}</dd><dt>Primeira entrada conhecida</dt><dd>{date(detail.data.firstInboundAt)}</dd><dt>Origem indicada</dt><dd>{groupTags(detail.data.tags).origem.map(t=>t.name).join(', ')||'Não identificada'}</dd><dt>Etapa comercial</dt><dd>Não classificada</dd></dl><section className="drawer-section ai-chats"><h3>Atendimentos <small>{detail.data.chats.length}</small></h3>
 {detail.data.chats.map(c=><div className="drawer-chat" key={c.id}>
  <span><b>{c.isOpen?'Em andamento':'Encerrado'}</b><small>{date(c.at)} · {formatNumber(c.messageCount)} eventos{c.limited?' · Histórico parcial':''}</small></span>
  {status.mode==='mongo'&&<AnalyzeButton chatId={c.id} label={detail.data.label+' · '+date(c.at)}/>}
 </div>)}{!detail.data.chats.length&&<p>Nenhum atendimento disponível.</p>}</section>
 <section className="drawer-section"><h3>Etiquetas observadas</h3><div className="leads-tags">{detail.data.tags.map(t=><LeadTag key={t.name} name={t.name} title={'Registrada em '+t.scopes.join(' e ')}/>)}{!detail.data.tags.length&&<span className="no-tags">Nenhuma etiqueta disponível</span>}</div><p>Etiquetas de contato e conversa encontradas no histórico. Podem ter sido alteradas e não informam a data da etapa.</p></section></>}</aside></div>}
 </div>;
}
