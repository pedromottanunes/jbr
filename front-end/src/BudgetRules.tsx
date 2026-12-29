import {useAccess} from './Auth';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {Link} from 'react-router-dom';
import {useMutation,useQuery} from '@tanstack/react-query';
import {ArrowRight,CalendarClock,ChevronLeft,ChevronRight,CircleHelp,Eye,History,Pause,Pencil,Play,Plus,RefreshCw,Settings2,SlidersHorizontal,Trash2,Wallet,X} from 'lucide-react';
import {brl,describeRule,due,eligible,localMinute,nextSlot,timeBR,
 type BudgetBoard,type BudgetEvent,type BudgetInventory,type Command,type RequestCommand} from '../../shared/budget-rules';
import {ApiError,getJson,sendJson} from './api';
import {GoogleAdsMark} from './Presentation';
import {BudgetDialog,type Choice,type Selection} from './BudgetDialog';
import {BudgetForecast,budgetModels} from './BudgetForecast';
import './budget-rules.css';

const path='/ads/budget-rules';
const outcomes:Record<BudgetEvent['outcome'],string>={
 saved:'Salvo',pending:'A conferir',confirmed:'Confirmado',partial:'Parcial',failed:'Falhou',unknown:'A conferir',unchanged:'Sem alteração'
};
const stamp=(iso:string)=>timeBR(localMinute(new Date(iso)));
const attention=(event:BudgetEvent)=>!!event.message||['pending','unknown','failed'].includes(event.outcome);

type View='campaigns'|'rules'|'forecast';
type Overlay='help'|'history'|{ruleId:string};
function InfoDialog({title,close,children,wide=false}:{title:string;close:()=>void;children:ReactNode;wide?:boolean}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const dialog=ref.current!;dialog.showModal();return()=>dialog.close();},[]);
 return <dialog ref={ref} className={'br-dialog br-info'+(wide?' br-wide':'')} aria-labelledby="br-info-title"
  onCancel={e=>{e.preventDefault();close();}} onClick={e=>{if(e.target===ref.current)close();}}>
  <div><header className="br-split"><h2 id="br-info-title">{title}</h2>
   <button aria-label="Fechar janela" onClick={close}><X/></button></header>
   {children}</div>
 </dialog>;
}

function Pager({count,page,move}:{count:number;page:number;move:(n:number)=>void}){
 if(count<=3)return null;
 return <div className="br-range">
  <button aria-label="Página anterior" disabled={!page} onClick={()=>move(page-1)}><ChevronLeft/></button>
  <b>{page+1} de {Math.ceil(count/3)}</b>
  <button aria-label="Próxima página" disabled={(page+1)*3>=count} onClick={()=>move(page+1)}><ChevronRight/></button>
 </div>;
}

function EventLog({history}:{history:BudgetEvent[]}){
 return <section className="br-log"><small>Até 60 registros recentes · Horário de Brasília</small>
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
 const {can}=useAccess(),edit=can('budgetEdit');
 const [overlay,setOverlay]=useState<Overlay|null>(null);
 const [view,setView]=useState<View>('rules');
 const [campaignPage,changeCampaignPage]=useState(0);
 const [rulePage,changeRulePage]=useState(0);
 const [simulating,setSimulating]=useState(false);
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
  onSuccess:event=>{
   setSelection(null);setNotice(event);setSimulating(false);
   if(selection?.choice.kind==='save'&&!selection.choice.rule&&selection.board.rules.length>=3)
    changeRulePage(Math.floor(selection.board.rules.length/3));
  },onSettled:refresh
 });
 if(!board)return <section className="panel br-page"><h2>Regras de orçamento</h2>{config.isPending?'Carregando programação…':
  <p className="br-alert">Não foi possível carregar a programação do Google Ads. <button onClick={()=>void config.refetch()}>Tentar novamente</button></p>}</section>;
 const notice=lastNotice&&(board.history.find(e=>e.id===lastNotice.id)??lastNotice);
 const inventory=live.data?.accountId===board.accountId?live.data.campaigns:[];
 const eligibleCampaigns=inventory.filter(c=>!c.blocked);
 const ready=!live.isError&&!config.isError&&eligibleCampaigns.length>0;
 const busy=live.isFetching||config.isFetching;
 const open=(choice:Choice)=>{
  mutation.reset();setNotice(null);setOverlay(null);setSelection({board,inventory,choice});
 };
 const confirm=(cmd:Command,reviewedNext?:string)=>mutation.mutate({...cmd,...(reviewedNext?{reviewedNext}:{}),confirmed:true,requestId:crypto.randomUUID(),
  accountId:selection!.board.accountId,revision:selection!.board.revision});
 const recent=board.history.find(e=>e.actor==='Agendador'||e.changes.length>0);
 const total=eligibleCampaigns.reduce((sum,c)=>sum+c.cents,0);
 const showingExample=simulating&&board.rules.length===0;
 const preview=(show:boolean)=>{setSimulating(show);setView(show?'forecast':'rules');};
 const rule=overlay&&typeof overlay==='object'?board.rules.find(r=>r.id===overlay.ruleId):undefined;
 const lastRun=rule&&board.history.find(e=>e.actor==='Agendador'&&e.ruleIds.includes(rule.id));
 const cp=Math.min(campaignPage,Math.max(0,Math.ceil(inventory.length/3)-1));
 const rp=Math.min(rulePage,Math.max(0,Math.ceil(board.rules.length/3)-1));
 const status=board.running?'Agendador online':'Agendador offline';
 const checked=live.data&&live.data.accountId===board.accountId?stamp(live.data.checkedAt):'';
 const active=board.rules.filter(r=>r.active).length;
 const hasPaused=inventory.some(c=>c.status==='PAUSED'&&!c.blocked);
 const history=()=>setOverlay('history');
 return <div className="br-page" data-view={view}>
  <header className="page-header br-heading">
   <div>
    <div className="br-crumb">{can('google')?<Link to="/trafego/google"><GoogleAdsMark/>Google Ads</Link>:<><GoogleAdsMark/>Google Ads</>}
     <ChevronRight size={13}/>Conta {board.accountId} · Brasília
     <span className={'br-status '+(board.running&&!board.workerIssue?'br-online':'')} title={board.heartbeatAt?'Última verificação em '+stamp(board.heartbeatAt):status}>
      {board.workerIssue?'Verificar agendador':status}</span>
    </div>
    <h1>Regras de orçamento</h1>
   </div>
   <div className="br-actions br-tools">
    <button className="br-text" disabled={busy} onClick={refresh} aria-label="Atualizar dados" title={checked?'Consultado em '+checked:'Atualizar dados'}>
     <RefreshCw className={busy?'br-spin':''}/>{busy?'Atualizando…':checked&&!live.isError?'Atualizado às '+checked.slice(-5):'Atualizar'}</button>
    <button onClick={()=>setOverlay('help')}><CircleHelp/>Como funciona</button>
    <button onClick={history}><History/>Histórico</button>
   </div>
  </header>
  <div aria-live="polite" className="br-notices">
   {notice&&<div className={'br-split '+(attention(notice)?'br-alert':'br-note')}>
    <span>{notice.label} · {outcomes[notice.outcome]}. {notice.message||notice.detail}</span>
    <button aria-label="Dispensar aviso" onClick={()=>setNotice(null)}><X/></button></div>}
   {config.isError&&<p className="br-alert">Programação desatualizada. Atualize os dados antes de continuar.</p>}
   {!board.running&&<p className="br-alert">O agendador está sem atividade recente. A ativação de regras está indisponível até a conexão voltar.</p>}
   {board.running&&board.workerIssue&&<p className="br-alert">{board.workerIssue}</p>}
   {due(board,board.now)&&<p className="br-alert">Há uma execução pendente. Confira a conexão e o histórico se o horário já passou.</p>}
   {recent&&attention(recent)&&<p className="br-alert">A última execução requer atenção. <button className="br-text" onClick={history}>Conferir histórico</button></p>}
  </div>
  <nav className="br-switch" aria-label="Áreas de orçamento">
   <button aria-pressed={view==='rules'} onClick={()=>setView('rules')}>Regras</button>
   <button aria-pressed={view==='campaigns'} onClick={()=>setView('campaigns')}>Campanhas</button>
   <button aria-pressed={view==='forecast'} onClick={()=>setView('forecast')}>Previsão</button>
  </nav>
  <section className="panel br-campaigns">
   <div className="br-split"><h2><Wallet/>Orçamentos atuais</h2>
    {edit?<button disabled={!ready} onClick={()=>open({kind:'manual'})}><SlidersHorizontal/>Ajustar agora</button>:<small>Somente leitura</small>}</div>
   {edit&&ready&&<p className="br-context">O valor muda no Google Ads assim que você confirma o ajuste.</p>}
   {live.isPending?<p className="br-empty">Consultando o Google Ads…</p>:live.isError||live.data?.accountId!==board.accountId?
    <p className="br-alert">Não foi possível consultar as campanhas. Verifique a conexão com o Google Ads e atualize os dados.</p>:
    !inventory.length?<p className="br-empty">Nenhuma campanha ativa ou pausada foi encontrada.</p>:
    <div className="br-budget-list">{inventory.slice(cp*3,cp*3+3).map(c=><div key={c.id} className="br-current">
     <div><h3>{c.name}</h3><small>
      <span className={'br-status '+(c.status==='ENABLED'?'br-online':'')}>{c.status==='ENABLED'?'Ativa':'Pausada'}</span>
      {c.blocked||'ID '+c.id}</small></div>
     <strong>{c.cents?brl(c.cents):'—'}<span>/dia</span></strong>
     {edit&&<button title="Ajustar orçamento agora" aria-label={'Ajustar '+c.name} disabled={!!c.blocked||config.isError||board.restores.some(t=>t.id===c.id)} onClick={()=>open({kind:'manual',id:c.id})}><Pencil/></button>}
    </div>)}</div>}
   <div className="br-split br-campaign-foot">
    {ready&&<div><span>{eligibleCampaigns.length===inventory.length?'Total diário':'Total elegível'}</span> <strong>{brl(total)}</strong></div>}
    <Pager count={inventory.length} page={cp} move={changeCampaignPage}/>
    {edit?<button className="br-text" onClick={()=>open({kind:'limit'})} disabled={config.isError}><Settings2/>Limite por campanha · {brl(board.limit)}</button>:<small>Limite por campanha · {brl(board.limit)}</small>}
   </div>
  </section>
  <section className="panel br-rules">
   <div className="br-split"><h2><CalendarClock/>Regras automáticas</h2>
    {edit&&<button disabled={!ready} className="br-primary" onClick={()=>open({kind:'save'})}><Plus/>Nova regra</button>}</div>
   {!board.rules.length&&!edit?<p className="br-empty">Nenhuma regra cadastrada.</p>:!board.rules.length?<div className="br-models">
    <p>Escolha um modelo da JBR para repetir o ajuste toda semana.</p>
    <div className="br-model-grid">
     {budgetModels.map(m=><button key={m.name} disabled={!ready} onClick={()=>open({kind:'save',model:m})}>
      <span>{m.label}</span><strong>{brl(m.cents)}</strong><span>Usar modelo <ArrowRight/></span>
     </button>)}
    </div>
    <div className="br-split"><small>Por campanha, à meia-noite.</small>
     <button className="br-text br-simulate" disabled={!ready} onClick={()=>preview(!showingExample)}>
      {showingExample?<><X/>Sair da simulação</>:<><Eye/>Simular os 3 modelos</>}</button>
    </div>
   </div>:<>
    <div className="br-rule-list">{board.rules.slice(rp*3,rp*3+3).map(r=>{
     const restore=board.restores.find(t=>t.ruleId===r.id);
     const ended=!r.active&&!nextSlot(r,board.now);
     const issue=ready&&r.targets.some(t=>!eligible(inventory,t));
     return <article className="br-rule" key={r.id}>
      <div><button className="br-rule-name" title={'Ver detalhes de '+r.name} onClick={()=>setOverlay({ruleId:r.id})}>
       <span>{r.name}</span><ChevronRight/></button>
       <small>{restore?'Retorno em '+timeBR(restore.at):describeRule(r)}</small>
       {issue&&<small className="br-warn">Revise o vínculo dos orçamentos.</small>}</div>
      <div><b>{brl(r.cents)}</b><small className={'br-status '+(r.active||restore?'br-online':'')}>{restore?'Em vigor':r.active?'Ativa':ended?'Encerrada':'Pausada'}</small></div>
      {edit&&<div className="br-actions">
       <button disabled={!!restore||config.isError||!r.active&&(!board.running||!ready||ended||issue)} onClick={()=>open({kind:'toggle',rule:r})}>{r.active?<Pause/>:<Play/>}{r.active?'Pausar':'Ativar'}</button>
       <button disabled={!!restore||!ready} aria-label={'Editar '+r.name} title="Editar" onClick={()=>open({kind:'save',rule:r})}><Pencil/></button>
       <button disabled={!!restore||config.isError} aria-label={'Excluir '+r.name} title="Excluir" onClick={()=>open({kind:'delete',rule:r})}><Trash2/></button>
      </div>}</article>;
    })}</div>
    <div className="br-split br-rule-foot"><small>{active===0?'Nenhuma regra ativa':active===1?'1 regra ativa':active+' regras ativas'} · Clique no nome para ver detalhes.</small>
     <Pager count={board.rules.length} page={rp} move={changeRulePage}/></div>
   </>}
  </section>
  {ready?<BudgetForecast key={showingExample?'example':'regular'} plan={board} inventory={inventory} now={board.now}
    example={showingExample} onExit={()=>preview(false)}/>:<section className="panel br-forecast">
    <p className="br-empty">{live.isPending?'Carregando previsão…':'A previsão exige uma campanha com orçamento individual disponível.'}</p></section>}
  {overlay==='history'&&<InfoDialog wide title="Histórico de alterações" close={()=>setOverlay(null)}><EventLog history={board.history}/></InfoDialog>}
  {overlay==='help'&&<InfoDialog title="Como funciona o orçamento?" close={()=>setOverlay(null)}>
   <div className="br-guide">
    {edit&&<><div><h3><SlidersHorizontal/>Para alterar agora</h3><p>Em <b>Ajustar agora</b>, escolha as campanhas, informe o valor diário de cada uma e confira o total. Só a confirmação envia o ajuste ao Google Ads.</p></div>
    <div><h3><CalendarClock/>Para programar uma mudança</h3><p>Use <b>Nova regra</b> ou um modelo. Selecione campanhas, dias e horário. Você pode simular e salvar a regra pausada. Ative quando quiser iniciar a programação.</p>
    <p className="br-note">Se você definir R$ 150 na segunda e R$ 100 na quinta, cada campanha mantém R$ 150 de segunda a quarta. Na quinta, passa a R$ 100 até o próximo ajuste.</p></div></>}
    <div><h3>O que entra na previsão?</h3><p>A tabela mostra o orçamento no fim de cada dia para as campanhas elegíveis{hasPaused?', inclusive as pausadas':''}. O gasto real pode variar. Ajustar o valor mantém o status da campanha.</p></div>
    <p className="br-alert">As automações criadas diretamente no Google Ads continuam independentes. Confira se já existe uma regra para o mesmo horário. O agendador do CRM precisa estar online.</p>
   </div>
  </InfoDialog>}
  {overlay&&typeof overlay==='object'&&<InfoDialog title={rule?.name??'Regra indisponível'} close={()=>setOverlay(null)}>
   {rule?<div className="br-guide"><p><b>{brl(rule.cents)} por campanha</b> · {describeRule(rule)}</p>
    <p>{rule.targets.map(t=>inventory.find(c=>c.id===t.id)?.name??t.id).join(' · ')}</p>
    <p>{rule.next?'Próxima execução em '+timeBR(rule.next):'Sem próxima execução'}</p>
    {board.restores.some(t=>t.ruleId===rule.id)&&<p>Retorno em {timeBR(board.restores.find(t=>t.ruleId===rule.id)!.at)}</p>}
    {lastRun&&<p>Última execução em {stamp(lastRun.at)} · {outcomes[lastRun.outcome]}</p>}
    <small>Atualizada por {rule.updatedBy} em {stamp(rule.updatedAt)} · Brasília</small></div>:<p>Esta regra foi removida.</p>}
  </InfoDialog>}
  {selection&&<BudgetDialog selection={selection} busy={mutation.isPending} cancel={()=>setSelection(null)} confirm={confirm}
   error={!mutation.isPending&&selection.board.revision!==board.revision?'A programação foi atualizada. Feche e confira os novos valores.':
    mutation.isError?(mutation.error instanceof ApiError?mutation.error.message:'Sem confirmação. Confira o histórico e os valores antes de repetir.')+' Feche esta janela para revisar os dados.':''}/>}
 </div>;
}
