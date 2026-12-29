import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {useMutation,useQuery} from '@tanstack/react-query';
import {CalendarClock,ChevronRight,History,Pause,Pencil,Play,Plus,RefreshCw,Settings2,SlidersHorizontal,Trash2,Wallet} from 'lucide-react';
import {brl,describeRule,due,eligible,localMinute,nextSlot,timeBR,
 type BudgetBoard,type BudgetEvent,type BudgetInventory,type Command,type RequestCommand} from '../../shared/budget-rules';
import {ApiError,getJson,sendJson} from './api';
import {GoogleAdsMark} from './Presentation';
import {BudgetDialog,type Choice,type Selection} from './BudgetDialog';
import {BudgetForecast} from './BudgetForecast';
import './budget-rules.css';

const path='/ads/budget-rules';
const outcomes:Record<BudgetEvent['outcome'],string>={
 saved:'Salvo',pending:'A conferir',confirmed:'Confirmado',partial:'Parcial',failed:'Falhou',unknown:'A conferir',unchanged:'Sem alteração'
};
const stamp=(iso:string)=>timeBR(localMinute(new Date(iso)));
const attention=(event:BudgetEvent)=>!!event.message||['pending','unknown','failed'].includes(event.outcome);

function EventLog({history}:{history:BudgetEvent[]}){
 return <section className="panel" id="br-history"><div className="br-split"><h2><History/>Histórico</h2><small>Até 60 registros recentes · Brasília</small></div>
  {!history.length&&<p className="br-empty">As edições, os ajustes e as execuções vão aparecer aqui.</p>}
  {history.map(e=><article className="br-event" key={e.id}>
   <div><strong>{e.label}</strong><small>{stamp(e.at)} · {e.actor}</small></div>
   <div>{e.detail}{e.changes.map(c=><small key={c.id}>{c.name} · {brl(c.before)} → {brl(c.after)} {!['confirmed','partial'].includes(e.outcome)&&'(solicitado)'}</small>)}
    {e.recheckedAt&&<small>Nova conferência em {stamp(e.recheckedAt)}, sem reenvio.</small>}
    {(e.message||e.outcome==='pending')&&<p className="br-alert">{e.message||'Aguardando confirmação. Confira os valores no Google antes de repetir.'}</p>}</div>
   <span className={'br-badge '+(attention(e)?'br-warn':'br-good')}>{outcomes[e.outcome]}</span>
  </article>)}
 </section>;
}

export function BudgetRules(){
 const [selection,setSelection]=useState<Selection|null>(null);
 const [lastNotice,setNotice]=useState<BudgetEvent|null>(null);
 const config=useQuery({queryKey:['google-budget-rules'],queryFn:({signal})=>getJson<BudgetBoard>(path,signal),
  refetchInterval:30000,retry:1,refetchOnWindowFocus:true});
 const board=config.data;
 const live=useQuery({queryKey:['google-budget-inventory',board?.accountId],enabled:!!board,
  queryFn:({signal})=>getJson<BudgetInventory>(path+'/campaigns',signal),refetchOnWindowFocus:false,refetchOnMount:'always',
  retry:(count,e)=>count<3&&e instanceof ApiError&&e.status===409,retryDelay:3000});
 const lastChange=board?.history.find(e=>e.changes.length)?.id;
 const {refetch}=live;
 useEffect(()=>{
  if(lastChange&&live.data&&board!.history.find(e=>e.id===lastChange)!.at>live.data.checkedAt)void refetch();
 },[lastChange,live.data,board,refetch]);
 function refresh(){void config.refetch();void live.refetch();}
 const mutation=useMutation({
  mutationFn:(cmd:RequestCommand)=>sendJson<BudgetEvent>(path,'POST',cmd),networkMode:'always',retry:false,
  onSuccess:event=>{setSelection(null);setNotice(event);},onSettled:refresh
 });
 if(!board)return <section className="panel br-page"><h2>Regras de orçamento</h2>{config.isPending?'Carregando programação…':
  <p className="br-alert">Não foi possível carregar a programação do Google Ads. <button onClick={()=>void config.refetch()}>Tentar novamente</button></p>}</section>;
 const notice=lastNotice&&(board.history.find(e=>e.id===lastNotice.id)??lastNotice);
 const inventory=live.data?.accountId===board.accountId?live.data.campaigns:[];
 const ready=!live.isError&&!config.isError&&inventory.some(c=>!c.blocked);
 const busy=live.isFetching||config.isFetching;
 const open=(choice:Choice)=>{mutation.reset();setNotice(null);setSelection({board,inventory,choice});};
 const confirm=(cmd:Command,reviewedNext?:string)=>mutation.mutate({...cmd,...(reviewedNext?{reviewedNext}:{}),confirmed:true,requestId:crypto.randomUUID(),
  accountId:selection!.board.accountId,revision:selection!.board.revision});
 const overdue=due(board,board.now);
 const recent=board.history.find(e=>e.actor==='Agendador'||e.changes.length>0);
 return <div className="br-page">
  <div className="br-crumb"><Link to="/trafego/google"><GoogleAdsMark/>Google Ads</Link><ChevronRight size={14}/>Conta {board.accountId} · Brasília</div>
  <header className="page-header br-split"><h1>Regras de orçamento</h1><div className="br-actions">
   <button onClick={refresh} disabled={busy} aria-label="Atualizar dados" title="Atualizar dados"><RefreshCw className={busy?'br-spin':''}/></button>
   <button disabled={!ready} onClick={()=>open({kind:'manual'})}><SlidersHorizontal/>Ajustar agora</button>
   <button disabled={!ready} className="br-primary" onClick={()=>open({kind:'save'})}><Plus/>Nova regra</button>
  </div></header>
  <div aria-live="polite" className="br-notices">
   {notice&&<p className={attention(notice)?'br-alert':'br-note'}>{notice.label} · {outcomes[notice.outcome]}. {notice.message||notice.detail}</p>}
   {config.isError&&<p className="br-alert">Programação desatualizada. Atualize os dados antes de continuar.</p>}
   {!board.running&&<p className="br-alert">O agendador está sem atividade recente. A ativação de regras está indisponível até a conexão voltar.</p>}
   {board.running&&board.workerIssue&&<p className="br-alert">{board.workerIssue}</p>}
   {overdue&&<p className="br-alert">Há uma execução pendente. Confira a conexão e o histórico se o horário já passou.</p>}
   {recent&&attention(recent)&&<p className="br-alert">A última execução requer atenção. <a href="#br-history">Conferir histórico</a></p>}
  </div>
  <section className="panel">
   <div className="br-split"><h2><Wallet/>Orçamentos atuais</h2>
    <button onClick={()=>open({kind:'limit'})} disabled={config.isError}><Settings2/>Limite por campanha · {brl(board.limit)}</button></div>
   {live.isPending?<p className="br-empty">Consultando o Google Ads…</p>:live.isError||live.data?.accountId!==board.accountId?
    <p className="br-alert">Não foi possível consultar as campanhas. Verifique a conexão com o Google Ads e atualize os dados.</p>:
    !inventory.length?<p className="br-empty">Nenhuma campanha ativa ou pausada foi encontrada.</p>:
    <><div className="br-budget-list">{inventory.map(c=><div key={c.id} className="br-current">
     <div><span className={'br-badge '+(c.status==='ENABLED'?'br-good':'')}>{c.status==='ENABLED'?'Ativa':'Pausada'}</span>
      <h3>{c.name}</h3><small>{c.blocked||'Campanha '+c.id}</small></div>
     <div><strong>{c.cents?brl(c.cents):'—'}</strong><small>por dia</small></div>
     <button aria-label={'Ajustar '+c.name} disabled={!!c.blocked||config.isError||board.restores.some(t=>t.id===c.id)} onClick={()=>open({kind:'manual',id:c.id})}><Pencil/></button>
    </div>)}</div><small>Consulta ao Google em {stamp(live.data.checkedAt)}. Ajustar o orçamento mantém o status da campanha.</small></>}
  </section>
  <section className="panel">
   <div className="br-split"><h2><CalendarClock/>Programação</h2><small>{board.running&&board.heartbeatAt&&<>Agendador verificado em {stamp(board.heartbeatAt)} · </>}{board.rules.filter(r=>r.active).length} de {board.rules.length} regras ativas</small></div>
   <p className="br-hint">O CRM executa as regras criadas aqui. Antes de ativá-las, confira as automações no Google Ads para evitar ajustes duplicados. O servidor precisa estar ativo nos horários programados.</p>
   {!board.rules.length&&<div className="br-empty"><strong>Nenhuma regra criada no CRM</strong>
    <span>Comece com um modelo da JBR ou defina seus próprios dias e valores.</span>
    <button disabled={!ready} onClick={()=>open({kind:'save'})}><Plus/>Criar primeira regra</button></div>}
   {board.rules.map(r=>{
    const restore=board.restores.find(t=>t.ruleId===r.id);
    const ended=!r.active&&!nextSlot(r,board.now);
    const issue=ready&&r.targets.some(t=>!eligible(inventory,t));
    const last=board.history.find(e=>e.actor==='Agendador'&&e.ruleIds.includes(r.id));
    return <article className="br-rule" key={r.id}><div><h3>{r.name}</h3>
     <small>{describeRule(r)}</small><small>{r.targets.map(t=>inventory.find(c=>c.id===t.id)?.name??t.id).join(' · ')}</small>
     {issue&&<small className="br-warn">Revise o vínculo dos orçamentos.</small>}</div>
     <div><b>{brl(r.cents)}</b><small>por campanha</small></div>
     <div><span className={'br-badge '+(r.active||restore?'br-good':'')}>{restore?'Exceção em vigor':r.active?'Ativa':ended?'Encerrada':'Pausada'}</span>
      <small>{restore?'Retorno em '+timeBR(restore.at):r.next?'Próxima em '+timeBR(r.next):'Sem agendamento'}</small>
      {last&&<small>Última em {stamp(last.at)} · {outcomes[last.outcome]}</small>}</div>
     <div className="br-actions">
      <button disabled={!!restore||config.isError||!r.active&&(!board.running||!ready||ended||issue)} onClick={()=>open({kind:'toggle',rule:r})}>{r.active?<Pause/>:<Play/>}{r.active?'Pausar':'Ativar'}</button>
      <button disabled={!!restore||!ready} aria-label={'Editar '+r.name} title="Editar" onClick={()=>open({kind:'save',rule:r})}><Pencil/></button>
      <button disabled={!!restore||config.isError} aria-label={'Excluir '+r.name} title="Excluir" onClick={()=>open({kind:'delete',rule:r})}><Trash2/></button>
     </div></article>;
   })}
  </section>
  {ready&&<BudgetForecast plan={board} inventory={inventory} now={board.now}/>}
  <EventLog history={board.history}/>
  {selection&&<BudgetDialog selection={selection} busy={mutation.isPending} cancel={()=>setSelection(null)} confirm={confirm}
   error={!mutation.isPending&&selection.board.revision!==board.revision?'A programação foi atualizada. Feche e confira os novos valores.':
    mutation.isError?(mutation.error instanceof ApiError?mutation.error.message:'Sem confirmação. Confira o histórico e os valores antes de repetir.')+' Feche esta janela para revisar os dados.':''}/>}
 </div>;
}
