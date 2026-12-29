import type {ManagedCampaign} from '../../shared/contracts';
import {emptyMeta,metaCardAccountId,type MetaRow} from '../../shared/meta';

export type MetaTableRow=MetaRow&{noMetrics?:true};

// Keep the union out of totals and charts. Missing report rows are selectable, not zero spend.
export function metaCampaignRows(rows:MetaRow[],live:Map<string,ManagedCampaign>):MetaTableRow[]{
 const merged=new Map<string,MetaTableRow>(rows.map(row=>[row.accountId+':'+row.id,row]));
 for(const c of live.values()){
  const key=metaCardAccountId+':'+c.id;
  const row=merged.get(key);
  const base:MetaTableRow=row??{...emptyMeta(),accountId:metaCardAccountId,id:c.id,campaignId:c.id,
   campaignName:c.name,name:c.name,adsetName:'',adsetId:'',noMetrics:true};
  merged.set(key,{...base,name:c.name,campaignName:c.name,objective:c.type||base.objective,
   status:c.status==='ENABLED'?'ACTIVE':'PAUSED'});
 }
 return [...merged.values()];
}
