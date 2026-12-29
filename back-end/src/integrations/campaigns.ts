import type {CampaignList,CampaignStatus} from '../../../shared/contracts.js';

export const validStatus=(status:unknown):status is CampaignStatus=>status==='ENABLED'||status==='PAUSED';

export interface CampaignService {
  list(account:string):Promise<CampaignList>;
  setStatus(account:string,id:string,status:CampaignStatus,options:{validateOnly:false}):Promise<void>;
}
