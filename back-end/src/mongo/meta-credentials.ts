import type {MetaAccessCheck,MetaAccessState} from '../../../shared/meta.js';
import {BudgetError} from '../account-budget.js';
import {MetaAdsReader} from '../integrations/meta-ads.js';
import {MetaCardCampaigns} from '../integrations/meta-campaigns.js';
import {ProviderReadError,type ReadGate} from '../integrations/read-transport.js';
import type {MongoContext} from './connection.js';
import {readSecret} from './secrets.js';

const legacyId='meta-ads-token';
const readEnv=()=>process.env.META_ADS_READ_TOKEN?.trim();
const managementEnv=()=>process.env.META_ADS_MANAGEMENT_TOKEN?.trim();
const validToken=(value:string)=>/^[\x21-\x7e]+$/.test(value)&&!/["']/.test(value);
const validRead=(value:string)=>validToken(value)&&value!==managementEnv();

// The queue only needs to check availability. Do not decrypt or persist tokens in jobs.
export async function metaReadConfigured(ctx:MongoContext){
 const token=readEnv();
 if(token)return validRead(token);
 return !!await ctx.collection('integration_credentials').findOne({_id:legacyId},{projection:{_id:1}});
}

async function resolveRead(ctx:MongoContext){
 // An explicit value always wins. Never switch credentials after a provider rejection.
 return readEnv()||(await readSecret(ctx,legacyId)).trim();
}

export async function metaReadToken(ctx:MongoContext){
 const token=await resolveRead(ctx);
 if(!validRead(token))throw new BudgetError('configuration');
 return token;
}

function failure(error:unknown):MetaAccessState{
 if(error instanceof BudgetError)return error.code==='reconnect'?'missing':'invalid';
 if(error instanceof ProviderReadError&&[400,401,403].includes(error.status))return 'denied';
 return 'unavailable';
}

export function metaControlState(){
 if(process.env.INTEGRATIONS_ENABLED!=='true')return 'disabled';
 return managementEnv()?'configured':'pending';
}

export async function metaCampaignService(ctx:MongoContext,gate:ReadGate){
 const token=managementEnv();
 if(!token||!validToken(token))throw new BudgetError('configuration');
 const read=await metaReadToken(ctx);
 if(!await new MetaAdsReader(token,gate).hasPermission('ads_management'))throw new BudgetError('permission');
 return new MetaCardCampaigns(new MetaAdsReader(read,gate),token,gate);
}

export async function verifyMetaAccess(ctx:MongoContext,gate:ReadGate):Promise<MetaAccessCheck>{
 let read:MetaAccessState,management:MetaAccessState;
 let reportToken:string|undefined;
 try{
  reportToken=await resolveRead(ctx);
  read=!validRead(reportToken)?'invalid':
   await new MetaAdsReader(reportToken,gate).hasPermission('ads_read')?'ok':'denied';
 }catch(error){read=failure(error);}

 const token=managementEnv();
 if(!token)management='missing';
 else if(!validToken(token)||token===reportToken)management='invalid';
 else{
  try{
   management=await new MetaAdsReader(token,gate).hasPermission('ads_management')?'ok':'denied';
  }catch(error){management=failure(error);}
 }
 return {readSource:read==='missing'?null:readEnv()?'environment':'atlas',read,management};
}
