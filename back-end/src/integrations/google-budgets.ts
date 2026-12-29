import {customerId,streamRows} from '../account-budget.js';
import {GoogleAdsReader} from './google-ads.js';
import {validCampaignId} from './google-campaigns.js';
import {validStatus} from './campaigns.js';
import {budgetZone,maxLimit,type Adjustment,type BudgetCampaign,type BudgetInventory} from '../../../shared/budget-rules.js';

const query="SELECT customer.id, customer.currency_code, customer.time_zone, campaign.id, campaign.name, campaign.status, campaign.campaign_budget, campaign_budget.id, campaign_budget.amount_micros, campaign_budget.period, campaign_budget.explicitly_shared, campaign_budget.reference_count, campaign_budget.status FROM campaign WHERE campaign.status IN ('ENABLED', 'PAUSED')";
const resource=(account:string,budget:string)=>'customers/'+account+'/campaignBudgets/'+budget;

export class GoogleBudgets extends GoogleAdsReader {
 async inventory(account:string):Promise<BudgetInventory>{
  const id=customerId(account);
  const seen=new Set<string>();
  const campaigns=streamRows(await this.query(id,query)).map(({customer,campaign,campaignBudget:b}):BudgetCampaign=>{
   if(customer?.id!==id||customer.currencyCode!=='BRL'||customer.timeZone!==budgetZone||
      !validCampaignId(campaign?.id)||!validStatus(campaign.status)||typeof campaign.name!=='string'||
      !validCampaignId(b?.id)||campaign.campaignBudget!==resource(id,b.id)||b.resourceName!==campaign.campaignBudget||
      seen.has(campaign.id))throw new Error('Conta ou campanha divergente.');
   seen.add(campaign.id);
   const cents=Number(b.amountMicros)/10000;
   const blocked=b.period!=='DAILY'||b.status!=='ENABLED'?'Sem orçamento diário disponível':
    b.explicitlyShared!==false||Number(b.referenceCount)!==1?'Orçamento compartilhado ou com vínculo incerto':
    !Number.isSafeInteger(cents)||cents<1?'Valor incompatível com centavos':undefined;
   return {id:campaign.id,name:campaign.name,status:campaign.status,budgetId:b.id,
    cents:Number.isSafeInteger(cents)&&cents>0?cents:0,blocked};
  });
  const links=new Set<string>();
  for(const c of campaigns){
   if(!c.blocked&&links.has(c.budgetId))throw new Error('Orçamento repetido.');
   links.add(c.budgetId);
  }
  return {accountId:id,campaigns,checkedAt:new Date().toISOString()};
 }

 // The caller resolves all links from a fresh inventory under the Google lease.
 // Batch updates are atomic. No retries, no status or campaign association changes.
 async updateAmounts(account:string,changes:Adjustment[],validateOnly:boolean){
  const id=customerId(account);
  if(!changes.length||typeof validateOnly!=='boolean'||new Set(changes.map(c=>c.budgetId)).size!==changes.length)
   throw new Error('Lote de orçamentos inválido.');
  const operations=changes.map(c=>{
   if(!validCampaignId(c.budgetId)||!validCampaignId(c.id)||!Number.isSafeInteger(c.after)||c.after<1||c.after>maxLimit)
    throw new Error('Valor ou orçamento inválido.');
   return {update:{resourceName:resource(id,c.budgetId),amountMicros:String(c.after*10000)},updateMask:'amountMicros'};
  });
  const {base,headers,token}=await this.credentials(id);
  const response=await this.gate.send(new URL(base+'campaignBudgets:mutate'),{
   method:'POST',headers,body:JSON.stringify({operations,partialFailure:false,validateOnly})
  },token) as {results?:{resourceName:string}[]};
  if(!validateOnly&&(response?.results?.length!==operations.length||
    operations.some((op,i)=>response.results?.[i]?.resourceName!==op.update.resourceName)))throw new Error('Resposta de alteração divergente.');
 }
}
