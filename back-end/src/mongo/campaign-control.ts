import type {FastifyInstance,FastifyReply} from 'fastify';
import type {CampaignChange,CampaignResult} from '../../../shared/contracts.js';
import {customerId} from '../account-budget.js';
import {GoogleCampaigns,validCampaignId} from '../integrations/google-campaigns.js';
import {validStatus,type CampaignService} from '../integrations/campaigns.js';
import {integrationActionRequired,ProviderReadError} from '../integrations/read-transport.js';
import type {MongoContext} from './connection.js';
import {PersistentReadGate} from './provider-gate.js';
import {mongoGoogleTokens} from './secrets.js';
import {pause} from './cancellation.js';

type Header={connected:boolean;account?:{id:string}};
export class CampaignError extends Error {
  constructor(readonly status:number,message:string){super(message);}
}

export function validChange(body:CampaignChange,accountId?:string){
  return body&&typeof body==='object'&&Object.keys(body).length===4&&validStatus(body.status)
    &&typeof body.customerId==='string'&&(accountId?body.customerId===accountId:/^\d{10}$/.test(body.customerId))
    &&typeof body.name==='string'&&body.name.length>0&&body.name.length<=512
    &&typeof body.requestId==='string'&&/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(body.requestId);
}

const uncertain='Não foi possível confirmar a alteração. Confira o status na plataforma antes de tentar novamente.';

export async function applyChange(ctx:MongoContext,provider:'google'|'meta',service:CampaignService,account:string,id:string,change:CampaignChange,actor:string):Promise<CampaignResult>{
  if(change.customerId!==account)throw new CampaignError(409,'A conta de anúncios mudou. Atualize a página.');
  const before=await service.list(account);
  if(before.customerId!==account)throw new CampaignError(403,'Conta de anúncios divergente.');
  const campaign=before.campaigns.find(c=>c.id===id);
  if(!campaign||campaign.name!==change.name)throw new CampaignError(409,'A campanha mudou ou ficou indisponível. Confira o status.');
  const audit=ctx.collection(provider+'_campaign_changes');
  const changed=campaign.status!==change.status;
  // A unique request ID prevents applying an old confirmation after a later reversal.
  try{
    await audit.insertOne({_id:change.requestId,actor,customerId:account,campaignId:id,name:campaign.name,
      before:campaign.status,requested:change.status,requestedAt:new Date(),
      ...(changed?{outcome:'pending'}:{outcome:'unchanged',after:campaign.status,completedAt:new Date()})});
  }catch(e){
    if((e as {code?:number}).code===11000)throw new CampaignError(409,'Esta solicitação já foi registrada. Confira o status.');
    throw new CampaignError(503,'Não foi possível registrar a solicitação. Nenhuma alteração foi enviada.');
  }
  if(!changed)return {...before,changed};
  let outcome='unconfirmed',after:string|undefined;
  try{
    try{await service.setStatus(account,id,change.status,{validateOnly:false});}
    catch(error){
      if(error instanceof ProviderReadError&&[400,401,403,404,429].includes(error.status)){
        outcome='rejected';
        if(error.status===400||error.status===404)throw new CampaignError(409,'A plataforma recusou a alteração. Verifique a campanha.');
        throw error;
      }
      throw new CampaignError(502,uncertain);
    }
    const refreshed=await service.list(account).catch(()=>{throw new CampaignError(502,uncertain);});
    if(refreshed.customerId!==account)throw new CampaignError(502,uncertain);
    after=refreshed.campaigns.find(c=>c.id===id)?.status;
    if(after!==change.status)throw new CampaignError(502,uncertain);
    outcome='confirmed';
    return {...refreshed,changed};
  }finally{
    await audit.updateOne({_id:change.requestId},{$set:{outcome,after,completedAt:new Date()}})
      .catch(()=>{throw new CampaignError(503,uncertain);});
  }
}

export function registerCampaignControl(app:FastifyInstance,ctx:MongoContext,header:()=>Promise<Header>){
  async function withGoogle(reply:FastifyReply,work:(google:GoogleCampaigns,account:string)=>Promise<unknown>){
    if(process.env.INTEGRATIONS_ENABLED!=='true')return reply.code(403).send({message:'Integrações desabilitadas.'});
    const signal=AbortSignal.timeout(24_000);
    try{
      const account=customerId(process.env.GOOGLE_ADS_CUSTOMER_ID??'');
      const owner=await ctx.lease('google');
      if(!owner)throw new CampaignError(409,'O Google Ads está sincronizando. Confira o status em instantes.');
      try{
        const published=await header();
        if(!published.connected||published.account?.id!==account)throw new CampaignError(403,'Confira a conta sincronizada no Google Ads.');
        const guard=async()=>{
          if(reply.raw.destroyed||!await ctx.renew('google',owner))throw new Error('Consulta encerrada.');
          signal.throwIfAborted();
        };
        const google=new GoogleCampaigns({
          tokenProvider:mongoGoogleTokens(ctx),version:process.env.GOOGLE_ADS_API_VERSION||'v26',
          loginCustomerId:process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,developerToken:process.env.GOOGLE_ADS_DEVELOPER_TOKEN
        },new PersistentReadGate(ctx,'google',1000,guard,fetch,signal),ms=>pause(ms,signal));
        return await work(google,account);
      }finally{await ctx.release('google',owner);}
    }catch(error){
      if(error instanceof CampaignError)return reply.code(error.status).send({message:error.message});
      if(integrationActionRequired(error))return reply.code(403).send({message:'Verifique a conexão e a permissão de edição da conta no Google Ads.'});
      if(error instanceof ProviderReadError&&error.status===429)return reply.code(503).send({message:'O Google Ads atingiu o limite de consultas. Aguarde e confira o status.'});
      return reply.code(502).send({message:'Falha ao consultar o Google Ads. Confira o status antes de tentar novamente.'});
    }
  }

  app.get('/api/v1/ads/campaigns',(_req,reply)=>withGoogle(reply,(google,account)=>google.list(account)));
  app.post<{Params:{id:string};Body:CampaignChange}>('/api/v1/ads/campaigns/:id/status',async(req,reply)=>{
    // Production validates the session and origin in registerAuth. Development is loopback-only.
    if(!req.headers.origin||(!req.username&&process.env.NODE_ENV==='production'))return reply.code(403).send({message:'Acesso negado.'});
    if(!validCampaignId(req.params.id)||!validChange(req.body))return reply.code(400).send({message:'Dados de campanha inválidos.'});
    return withGoogle(reply,(google,account)=>applyChange(ctx,'google',google,account,req.params.id,req.body,req.username||'local'));
  });
}
