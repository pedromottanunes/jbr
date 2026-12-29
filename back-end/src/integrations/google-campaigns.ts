import {customerId,streamRows} from '../account-budget.js';
import {GoogleAdsReader} from './google-ads.js';
import type {CampaignList,CampaignStatus,GoogleCampaign} from '../../../shared/contracts.js';

export const validCampaignId=(id:unknown):id is string=>typeof id==='string'&&/^[1-9]\d{0,18}$/.test(id);
export const validStatus=(status:unknown):status is CampaignStatus=>status==='ENABLED'||status==='PAUSED';

// No date or metrics here. A paused campaign can have no rows in the selected report.
const campaignQuery="SELECT customer.id, campaign.id, campaign.name, campaign.status, campaign.primary_status, campaign.advertising_channel_type FROM campaign WHERE campaign.status IN ('ENABLED', 'PAUSED')";

export class GoogleCampaigns extends GoogleAdsReader {
  async list(account:string):Promise<CampaignList>{
    const id=customerId(account);
    const campaigns=streamRows(await this.query(id,campaignQuery)).map(({customer,campaign}):GoogleCampaign=>{
      if(customer?.id!==id||!validCampaignId(campaign?.id)||!validStatus(campaign.status)||typeof campaign.name!=='string'){
        throw new Error('Resposta de campanhas inválida.');
      }
      return {id:campaign.id,name:campaign.name,status:campaign.status,type:campaign.advertisingChannelType??'',primaryStatus:campaign.primaryStatus};
    });
    return {customerId:id,campaigns,checkedAt:new Date().toISOString()};
  }

  async setStatus(account:string,campaignId:string,status:CampaignStatus,{validateOnly}:{validateOnly:boolean}){
    if(!validCampaignId(campaignId)||!validStatus(status)||typeof validateOnly!=='boolean')throw new Error('Alteração inválida.');
    const id=customerId(account);
    const resourceName='customers/'+id+'/campaigns/'+campaignId;
    const {base,headers,token}=await this.credentials(id);
    // Never use query's automatic retries for a write, even on timeout.
    const result=await this.gate.send(new URL(base+'campaigns:mutate'),{
      method:'POST',headers,
      body:JSON.stringify({operations:[{updateMask:'status',update:{resourceName,status}}],validateOnly})
    },token) as {results?:{resourceName:string}[]};
    if(!validateOnly&&(result?.results?.length!==1||result.results[0]?.resourceName!==resourceName)){
      throw new Error('O Google não confirmou a alteração.');
    }
  }
}
