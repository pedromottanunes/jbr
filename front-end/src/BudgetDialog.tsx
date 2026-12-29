import {useEffect,useRef,useState} from 'react';
import {X,ArrowRight} from 'lucide-react';
import {addDays,brl,dateBR,describeRule,eligible,hasPending,maxLimit,nextSlot,timeBR,weekdays,
 type BudgetBoard,type BudgetCampaign,type Command,type Frequency,type Rule,type RuleInput} from '../../shared/budget-rules';
import {BudgetForecast,simulateRules} from './BudgetForecast';

export type Choice={kind:'save';rule?:Rule}|{kind:'toggle'|'delete';rule:Rule}|{kind:'manual';id?:string}|{kind:'limit'};
export type Selection={choice:Choice;board:BudgetBoard;inventory:BudgetCampaign[]};
const presets=[
 {name:'Aumentar segunda',days:[1],amount:'150,00'},
 {name:'Diminuir quinta',days:[4],amount:'100,00'},
 {name:'Diminuir final de semana',days:[6,0],amount:'10,00'}
];
const frequencies:Record<Frequency,string>={weekly:'Semanal',daily:'Diária',monthly:'Mensal',once:'Uma vez',holiday:'Feriado ou período especial'};
const decimal=(cents:number)=>(cents/100).toFixed(2).replace('.',',');
export const parseMoney=(value:string)=>/^\d{1,6}([,.]\d{1,2})?$/.test(value.trim())?Math.round(Number(value.replace(',','.'))*100):0;

export function BudgetDialog({selection,busy,error,cancel,confirm}:{
 selection:Selection;busy:boolean;error:string;cancel:()=>void;confirm:(cmd:Command,reviewedNext?:string)=>void;
}){
 const {choice,board,inventory}=selection;
 const {kind}=choice;
 const previous='rule'in choice?choice.rule:undefined;
 const today=board.now.slice(0,10);
 const [name,setName]=useState(previous?.name??'');
 const [amount,setAmount]=useState(kind==='limit'?decimal(board.limit):previous?decimal(previous.cents):'');
 const [ids,setIds]=useState(previous?.targets.map(c=>c.id)??(choice.kind==='manual'&&choice.id?[choice.id]:[]));
 const [frequency,setFrequency]=useState<Frequency>(previous?.frequency??'weekly');
 const [days,setDays]=useState(previous?.days??[1]);
 const [monthDay,setMonthDay]=useState(previous?.monthDay??1);
 const [time,setTime]=useState(previous?.time??'00:00');
 const [start,setStart]=useState(previous?.start??today);
 const [end,setEnd]=useState(previous?.end??'');
 const [activate,setActive]=useState(kind==='toggle'?!previous?.active:!!previous?.active&&board.running);
 const form=kind==='save'||kind==='manual'||kind==='limit';
 const [review,setReview]=useState(!form);
 const [issue,setIssue]=useState('');
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const el=ref.current!;el.showModal();return()=>el.close();},[]);
 useEffect(()=>{ref.current!.scrollTo(0,0);},[review]);
 const title=kind==='limit'?'Limite por campanha':kind==='manual'?'Ajustar orçamento agora':kind==='delete'?'Excluir regra':
  kind==='toggle'?activate?'Ativar regra':'Pausar regra':previous?'Editar regra':'Nova regra';
 const selected=inventory.filter(c=>ids.includes(c.id)&&!c.blocked);
 const holiday=frequency==='holiday',once=frequency==='once';
 const cents=parseMoney(amount),limit=kind==='limit'?maxLimit:board.limit;
 const rule:RuleInput={name:name.trim(),targets:selected.map(({id,budgetId})=>({id,budgetId})),frequency,days,monthDay,
  start,end:once?start:end||null,time:holiday?'00:00':time,cents};
 const trial:Rule={...(kind==='toggle'?previous!:rule),id:previous?.id??'draft',active:true,next:null,updatedAt:'',updatedBy:''};
 const upcoming=kind==='save'||kind==='toggle'&&activate?nextSlot(trial,board.now):null;
 const scheduling=activate&&(kind==='save'||kind==='toggle');
 const activationError=!scheduling?'':!board.running?'O agendador está sem atividade recente. Salve pausada até a conexão voltar.':
  !upcoming?'Escolha uma programação com pelo menos uma execução futura.':
  holiday&&selected.some(c=>c.cents>board.limit)?'O valor de retorno excede o limite por campanha.':
  simulateRules(board,board.now,inventory,false,trial).errors[0]??'';
 const oldTotal=selected.reduce((s,c)=>s+c.cents,0);
 const action=kind==='limit'?'Confirmar limite':kind==='manual'?'Aplicar no Google Ads':kind==='save'?
  activate?'Salvar e ativar':'Salvar pausada':title;
 const validate=()=>{
  if(kind==='save'&&!rule.name)return 'Dê um nome à regra.';
  if(!cents||cents>limit)return 'Informe um valor entre R$ 0,01 e '+brl(limit)+', com até duas casas decimais.';
  if(kind==='limit')return board.rules.some(r=>r.active&&r.cents>cents)||board.restores.some(t=>t.cents>cents)?
   'O limite precisa cobrir as regras ativas e os retornos de exceções.':'';
  if(!selected.length||selected.length!==ids.length)return 'Escolha campanhas disponíveis e revise a seleção.';
  if(selected.length>50)return 'Selecione no máximo 50 campanhas.';
  if(kind==='manual'&&hasPending(board,ids,board.now))return 'Aguarde a execução pendente antes de ajustar o orçamento.';
  if(kind==='manual')return selected.some(c=>c.cents!==cents)?'':'Os orçamentos já estão nesse valor.';
  if(frequency==='weekly'&&!days.length)return 'Selecione pelo menos um dia da semana.';
  if(!start||!rule.time||holiday&&!end||rule.end&&rule.end<start)return 'Revise as datas e o horário.';
  if(!upcoming)return 'Escolha uma programação com pelo menos uma execução futura.';
  return activationError;
 };
 function submit(){
  let cmd:Command;
  switch(choice.kind){
   case 'save':cmd={op:'save',...(previous?{id:previous.id}:{}),rule,activate};break;
   case 'limit':cmd={op:'limit',cents};break;
   case 'manual':cmd={op:'manual',cents,targets:selected.map(({id,budgetId,cents:before})=>({id,budgetId,before}))};break;
   case 'toggle':cmd={op:'toggle',id:choice.rule.id,activate};break;
   case 'delete':cmd={op:'delete',id:choice.rule.id};break;
  }
  confirm(cmd,scheduling&&upcoming?upcoming:undefined);
 }
 return <dialog ref={ref} className="br-dialog" aria-labelledby="br-title" onCancel={e=>{e.preventDefault();if(!busy)cancel();}}>
  <header className="br-split"><div><small>Google Ads · {board.accountId} · Brasília</small><h2 id="br-title">{review&&form?'Revisar · ':''}{title}</h2></div>
   <button aria-label="Fechar janela" disabled={busy} onClick={cancel}><X/></button></header>
  {!review?<form id="br-editor" className="br-editor" onSubmit={e=>{
   e.preventDefault();const msg=validate();setIssue(msg);if(!msg)setReview(true);
  }}>
   {kind==='save'&&<>
    {!previous&&<label>Começar com um modelo
     <select value="" onChange={e=>{
      if(e.target.value==='')return;
      const preset=presets[Number(e.target.value)];
      setName(preset.name);setAmount(preset.amount);setDays(preset.days);setFrequency('weekly');setStart(today);setEnd('');setTime('00:00');setActive(false);
     }}><option value="">Escolher modelo da JBR (opcional)</option>
      {presets.map((p,i)=><option value={i} key={p.name}>{p.name} · R$ {p.amount}</option>)}</select></label>}
    <label>Nome da regra<input required maxLength={80} placeholder="Ex. Reduzir no fim de semana" value={name} onChange={e=>setName(e.target.value)}/></label>
   </>}
   {kind!=='limit'&&<fieldset><legend>Campanhas</legend>
    {inventory.map(c=>{
     const reason=c.blocked||(kind==='manual'&&board.restores.some(r=>r.id===c.id)?'Exceção em vigor':'');
     const selected=ids.includes(c.id);
     return <label className="br-check br-option" key={c.id}><input type="checkbox" disabled={!!reason&&!selected} checked={selected}
      onChange={()=>setIds(selected?ids.filter(id=>id!==c.id):[...ids,c.id])}/><span>{c.name}<small>{reason||(c.status==='ENABLED'?'Ativa':'Pausada')}</small></span><b>{brl(c.cents)}</b></label>;
    })}
    {ids.some(id=>!inventory.some(c=>c.id===id))&&<button type="button" onClick={()=>setIds(ids.filter(id=>inventory.some(c=>c.id===id)))}>Remover campanhas indisponíveis</button>}
    {previous?.targets.some(t=>!eligible(inventory,t))&&<p className="br-alert">O vínculo da campanha mudou. Confira os orçamentos antes de salvar.</p>}
   </fieldset>}
   <label>{kind==='limit'?'Novo limite por campanha (R$)':'Orçamento diário por campanha (R$)'}
    <input required type="text" inputMode="decimal" placeholder="0,00" value={amount} onChange={e=>setAmount(e.target.value)}/>
    <small>{kind==='limit'?'Vale para ajustes feitos pelo CRM. Os orçamentos atuais permanecem como estão.':
     'Limite de '+brl(limit)+' por campanha · Total selecionado de '+brl(selected.length*cents)+'/dia'}</small></label>
   {kind==='save'&&<>
    <div className="br-pair">
     <label>Frequência<select value={frequency} onChange={e=>{
      const value=e.target.value as Frequency;
      setFrequency(value);
      if(value==='holiday'){
       const day=start>today?start:addDays(today,1);setStart(day);setEnd(day);
      }else if(holiday||once)setEnd('');
     }}>{Object.entries(frequencies).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
     {!holiday&&<label>Horário de Brasília<input required type="time" value={time} onChange={e=>setTime(e.target.value)}/></label>}
    </div>
    {frequency==='weekly'&&<fieldset><legend>Dias da semana</legend><div className="br-days">{[1,2,3,4,5,6,0].map(d=><button key={d}
     type="button" aria-pressed={days.includes(d)} onClick={()=>setDays(days.includes(d)?days.filter(v=>v!==d):[...days,d])}>{weekdays[d]}</button>)}</div></fieldset>}
    {frequency==='monthly'&&<label>Dia do mês<select value={monthDay} onChange={e=>setMonthDay(Number(e.target.value))}>
     {Array.from({length:31},(_,i)=><option key={i}>{i+1}</option>)}</select>{monthDay>28&&<small>Meses sem esse dia serão pulados.</small>}</label>}
    <div className="br-pair"><label>{once?'Data':'Início'}<input type="date" min="2000-01-01" max="2099-12-31" required value={start} onChange={e=>{
     setStart(e.target.value);if(holiday&&e.target.value>end)setEnd(e.target.value);
    }}/></label>
    {!once&&<label>{holiday?'Último dia da exceção':'Fim (opcional)'}<input type="date" min={start} max="2099-12-31" required={holiday} value={end} onChange={e=>setEnd(e.target.value)}/></label>}</div>
    <small>{holiday?'À meia-noite a exceção passa a valer. No dia seguinte ao fim, volta o valor normal, considerando as regras do CRM que vencerem no período.':
     'O valor continua até outro ajuste. O fim da vigência interrompe as execuções futuras sem desfazer a última alteração.'}</small>
    <label className="br-check"><input type="checkbox" checked={activate} disabled={!board.running} onChange={e=>setActive(e.target.checked)}/>Ativar a programação ao salvar</label>
    {!board.running&&<small>Agendador sem atividade recente. Por enquanto é possível salvar pausada.</small>}
   </>}
   {issue&&<p role="alert" className="br-alert">{issue}</p>}
  </form>:<div className="br-editor">
   {kind==='limit'?<p>Limite diário por campanha no CRM <b>{brl(board.limit)} → {brl(cents)}</b></p>:<>
    {kind!=='manual'&&<div><h3>{name}</h3><p>{describeRule(trial)} · {brl(cents)} por campanha</p>
     {!once&&!holiday&&<p>Vigência de {dateBR(start)} {end?'até '+dateBR(end):'em diante'}</p>}
     {upcoming&&<p>{activate?'Próxima execução':'Se ativada, primeira execução'} em <b>{timeBR(upcoming)}</b></p>}
     {holiday&&end&&<p>Retorno programado para {timeBR(addDays(end,1)+'T00:00')}.</p>}</div>}
    {kind==='save'||kind==='manual'||activate&&kind==='toggle'?<>
     <div className="br-summary"><small>Orçamento atual → valor proposto por dia</small>
      {selected.map(c=><div className="br-split" key={c.id}><span>{c.name}{c.status==='PAUSED'?' (pausada)':''}</span>
       <b>{brl(c.cents)} → {brl(cents)}</b></div>)}
      <div className="br-split"><strong>Total selecionado</strong><strong>{brl(oldTotal)} → {brl(selected.length*cents)}</strong></div></div>
     {kind==='manual'?<p className="br-alert">A confirmação envia os novos orçamentos ao Google Ads agora. O status das campanhas será mantido. Regras futuras poderão alterar esses valores.</p>:<>
      <p className={activate?'br-alert':'br-note'}>{activate?'A programação fará ajustes reais no Google Ads. Confira e evite regras duplicadas no painel do Google.':'A regra ficará pausada. A simulação abaixo mostra como ficaria se fosse ativada.'}</p>
      <BudgetForecast plan={board} inventory={inventory} now={board.now} trial={trial}/>
     </>}
    </>:<p className="br-alert">{kind==='delete'?'A exclusão é definitiva. O histórico será mantido.':'As próximas execuções serão interrompidas.'} O orçamento atual será mantido.</p>}
   </>}
  </div>}
  {review&&activationError&&<p role="alert" className="br-alert">{activationError}</p>}
  {error&&<p role="alert" className="br-alert">{error}</p>}
  <footer className="br-actions"><button disabled={busy} onClick={cancel}>Cancelar</button>
   {review&&form&&!error&&<button disabled={busy} onClick={()=>{setReview(false);setIssue('');}}>Voltar</button>}
   {review?<button className={kind==='delete'?'br-danger':'br-primary'} disabled={busy||!!error||!!activationError} onClick={submit}>{busy?'Registrando…':action}</button>:
    <button form="br-editor" type="submit" className="br-primary">{kind==='save'?'Revisar e simular':'Revisar'} <ArrowRight/></button>}</footer>
 </dialog>;
}
