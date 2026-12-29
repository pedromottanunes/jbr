import {expect,it} from 'vitest';
import {metaCampaignRows} from './metaCampaignRows';
import {metaAccounts,metaCardAccountId,emptyMeta} from '../../shared/meta';
import type {ManagedCampaign} from '../../shared/contracts';

it('keeps live JBR CARTÃO campaigns and metrics isolated from the other ad accounts',()=>{
 const base={...emptyMeta(),accountId:metaCardAccountId,campaignId:'12',id:'12',name:'Coleta',campaignName:'Coleta',
  adsetId:'',adsetName:'',spend:300,status:'PAUSED'};
 const other={...base,accountId:metaAccounts[0].id,name:'Outra conta'};
 const live=new Map<string,ManagedCampaign>([
  ['12',{id:'12',name:'Nome atual',status:'ENABLED',type:'OUTCOME_LEADS'}],
  ['88',{id:'88',name:'Sem coleta',status:'PAUSED',type:'OUTCOME_SALES'}]
 ]);
 const rows=metaCampaignRows([base,other],live);
 expect(rows).toHaveLength(3);
 expect(rows[0]).toMatchObject({accountId:metaCardAccountId,status:'ACTIVE',spend:300,name:'Nome atual'});
 expect(rows[1]).toEqual(other);
 expect(rows[2]).toMatchObject({accountId:metaCardAccountId,status:'PAUSED',noMetrics:true});
 expect(base.status).toBe('PAUSED');
 expect(metaCampaignRows([base,other],new Map())).toEqual([base,other]);
});
