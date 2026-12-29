import {useEffect,useRef,useState} from 'react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {Pause,Play,RefreshCw} from 'lucide-react';
import type {AdMetrics,AdRow,CampaignChange,CampaignList,CampaignResult,ManagedCampaign} from '../../shared/contracts';
import {ApiError,getJson,sendJson} from './api';
import './campaign-control.css';

type Platform='google'|'meta';
const primaryLabels:Record<string,string>={
  ENDED:'Encerrada',PENDING:'Início pendente',LIMITED:'Veiculação limitada',
  NOT_ELIGIBLE:'Sem veiculação',MISCONFIGURED:'Requer atenção',LEARNING:'Em aprendizado',
  WITH_ISSUES:'Com pendências',IN_PROCESS:'Em processamento',PAUSED:'Veiculação pausada'
};
type Selection={campaign:ManagedCampaign;customerId:string};
export type TableRow=Omit<AdRow,keyof AdMetrics>&Partial<AdMetrics>;

export function campaignRows(rows:AdRow[]|null,current:Map<string,ManagedCampaign>,selected:string):TableRow[]|null{
  if(!rows&&!current.size)return null;
  const all=new Map<string,TableRow>(rows?.map(row=>[row.id,row]));
  for(const c of current.values()){
    if(selected&&selected!==c.id)continue;
    all.set(c.id,{group:'',...all.get(c.id),id:c.id,name:c.name,campaign:c.name,campaignId:c.id,type:c.type,status:c.status});
  }
  return [...all.values()].filter(row=>!selected||row.id===selected);
}

function ConfirmCampaign({selection,busy,cancel,confirm,platform}:{
  selection:Selection;busy:boolean;cancel:()=>void;confirm:()=>void;platform:Platform;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  const {campaign,customerId}=selection;
  const activate=campaign.status==='PAUSED';
  return <dialog className="campaign-dialog" ref={dialog} aria-labelledby="campaign-question" aria-describedby="campaign-impact"
    onCancel={e=>{e.preventDefault();if(!busy)cancel();}}>
    <span>{platform==='meta'?'Meta Ads · JBR CARTÃO ·':'Google Ads · Conta'} {customerId}</span>
    <h2 id="campaign-question">{activate?'Ativar':'Pausar'} campanha?</h2>
    <div className="campaign-target"><strong>{campaign.name}</strong><span>ID {campaign.id}</span></div>
    <p id="campaign-impact">{activate
      ?'A campanha poderá voltar a exibir anúncios e gerar custos com o orçamento configurado na plataforma.'
      :'A campanha deixará de exibir anúncios até ser reativada. O histórico será mantido.'}</p>
    <div className="campaign-buttons">
      <button type="button" disabled={busy} onClick={cancel}>Cancelar</button>
      <button type="button" className={activate?'activate':'pause'} disabled={busy} onClick={confirm}>
        {busy?'Confirmando…':activate?'Ativar campanha':'Pausar campanha'}
      </button>
    </div>
  </dialog>;
}

export function useCampaignControl(enabled:boolean,selected:string,platform:Platform='google'){
  const meta=platform==='meta';
  const queryKey=[platform+'-campaigns'];
  const path=meta?'/meta/campaigns':'/ads/campaigns';
  const provider=meta?'na Meta':'no Google Ads';
  const client=useQueryClient();
  const [selection,setSelection]=useState<Selection|null>(null);
  const list=useQuery({
    queryKey,enabled:enabled&&!selection,queryFn:({signal})=>getJson<CampaignList>(path,signal),
    staleTime:30_000,refetchOnWindowFocus:true,refetchOnMount:'always',
    retry:(count,error)=>error instanceof ApiError&&error.status===409&&count<3,retryDelay:5000
  });
  const change=useMutation({
    retry:false,networkMode:'always',
    mutationFn:async({campaign,customerId}:Selection)=>{
      const body:CampaignChange={customerId,name:campaign.name,requestId:crypto.randomUUID(),status:campaign.status==='ENABLED'?'PAUSED':'ENABLED'};
      return sendJson<CampaignResult>(path+'/'+campaign.id+'/status','POST',body);
    },
    onSuccess:({customerId,campaigns,checkedAt})=>client.setQueryData<CampaignList>(queryKey,{customerId,campaigns,checkedAt}),
    onSettled:()=>setSelection(null)
  });
  const current=new Map((enabled?list.data?.campaigns??[]:[]).map(c=>[c.id,c]));
  const busy=change.isPending||list.isFetching;
  const refresh=async()=>{
    const result=await list.refetch();
    if(result.isSuccess)change.reset();
  };
  const readMessage=list.error instanceof ApiError&&list.error.status===409
    ?'Sincronização em andamento. Atualize o status em instantes.'
    :meta?'Status indisponível. Verifique os acessos da Meta em Configurações.':'Status indisponível. Verifique a conexão com o Google Ads.';
  const error=change.isError?(change.error instanceof ApiError?change.error.message:
    'Alteração sem confirmação. Confira o status antes de tentar novamente.'):list.isError?readMessage:null;
  const target=change.variables?.campaign;
  const updated=change.data&&change.data.checkedAt===list.data?.checkedAt&&(!selected||selected===target?.id)&&target;
  const statusText=updated&&((change.data?.changed?' foi ':' já estava ')+(updated.status==='PAUSED'?'ativada':'pausada'));
  const unverified=(id:string)=>list.isError||(change.isError&&target?.id===id);
  const controls=enabled&&<>
    <div className="campaign-tools">
      {meta&&<b>JBR CARTÃO</b>}
      <span role="status">{list.isFetching?(list.failureCount?'Aguardando sincronização…':'Consultando status '+provider+'…')
        :error?'Alterações indisponíveis':list.data?'Status consultado em '+new Date(list.data.checkedAt).toLocaleString('pt-BR'):'Status indisponível'}</span>
      <button type="button" disabled={busy} onClick={refresh}><RefreshCw size={13} aria-hidden/>Atualizar status</button>
    </div>
    {error?<p className="campaign-notice failure" role="alert">{change.isError&&<strong>{target?.name} · </strong>}{error}</p>
      :updated&&<p className="campaign-notice" role="status"><strong>{updated.name}</strong>{statusText} {provider}.</p>}
    {selection&&<ConfirmCampaign selection={selection} platform={platform} busy={change.isPending}
      cancel={()=>setSelection(null)} confirm={()=>{if(!change.isPending)change.mutate(selection);}}/>}
  </>;
  const action=(id:string)=>{
    const c=current.get(id);
    if(!c||!list.data)return null;
    const activate=c.status==='PAUSED',Icon=activate?Play:Pause,verb=activate?'Ativar':'Pausar';
    const hint=!unverified(id)&&!activate&&primaryLabels[c.primaryStatus??''];
    return <>
      <button type="button" className={'campaign-action '+(activate?'activate':'pause')} disabled={busy||!!error}
        aria-label={verb+' campanha '+c.name} onClick={()=>setSelection({campaign:c,customerId:list.data.customerId})}>
        <Icon size={12} fill="currentColor" aria-hidden/>{verb}
      </button>
      {hint&&<small>{hint}</small>}
    </>;
  };
  return {current,controls,action,unverified};
}
