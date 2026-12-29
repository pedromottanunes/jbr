import type {CampaignList,CampaignStatus,ManagedCampaign} from '../../../shared/contracts.js';
import {metaCardAccountId} from '../../../shared/meta.js';
import {validStatus,type CampaignService} from './campaigns.js';
import {MetaAdsReader,graphBase} from './meta-ads.js';
import type {ReadGate} from './read-transport.js';

export const validMetaId=(id:unknown):id is string=>typeof id==='string'&&/^[1-9]\d{0,39}$/.test(id);

// One instance per request. Only IDs seen in the live account list may be updated.
export class MetaCardCampaigns implements CampaignService {
 private allowed=new Set<string>();
 constructor(private reader:MetaAdsReader,private managementToken:string,private gate:ReadGate){}

 async list(account:string):Promise<CampaignList>{
  this.allowed.clear();
  if(account!==metaCardAccountId)throw new Error('Conta Meta não autorizada.');
  const rows=await this.reader.pages('act_'+metaCardAccountId+'/campaigns',{
   fields:'id,account_id,name,status,effective_status,objective'
  });
  const campaigns:ManagedCampaign[]=[];
  for(const row of rows){
   if(row?.account_id!==metaCardAccountId||!validMetaId(row.id)||typeof row.name!=='string')throw new Error('Campanha Meta inválida.');
   if(!['ACTIVE','PAUSED'].includes(row.status)||['DELETED','ARCHIVED'].includes(row.effective_status))continue;
   campaigns.push({id:row.id,name:row.name,type:row.objective??'',primaryStatus:row.effective_status,
    status:row.status==='ACTIVE'?'ENABLED':'PAUSED'});
  }
  this.allowed=new Set(campaigns.map(c=>c.id));
  return {customerId:metaCardAccountId,checkedAt:new Date().toISOString(),campaigns};
 }

 async setStatus(account:string,id:string,status:CampaignStatus,{validateOnly}:{validateOnly:false}){
  if(account!==metaCardAccountId||!validMetaId(id)||!validStatus(status)||validateOnly!==false||!this.allowed.delete(id)){
   throw new Error('Alteração de campanha não autorizada.');
  }
  // Graph only accepts the campaign ID here. The account was checked on every row above.
  const response=await this.gate.send(new URL(id,graphBase),{
   method:'POST',headers:{Authorization:'Bearer '+this.managementToken,'Content-Type':'application/x-www-form-urlencoded'},
   body:new URLSearchParams({status:status==='ENABLED'?'ACTIVE':'PAUSED'})
  },this.managementToken) as {success?:boolean};
  if(response?.success!==true)throw new Error('A Meta não confirmou a alteração.');
 }
}
