import {expect,it} from 'vitest';
import type {AdRow,ManagedCampaign} from '../../shared/contracts';
import {campaignRows} from './CampaignControl';

const historical:AdRow={
  id:'1',name:'Nome antigo',campaign:'Nome antigo',campaignId:'1',group:'',status:'ENABLED',type:'SEARCH',
  impressions:100,clicks:10,conversions:2,spend:30,budget:100
};
const current=new Map<string,ManagedCampaign>([
  ['1',{id:'1',name:'Nome atual',status:'PAUSED',type:'SEARCH'}],
  ['2',{id:'2',name:'Outra campanha',status:'PAUSED',type:'SEARCH'}]
]);

it('uses current campaign identity and status while preserving report values and source data',()=>{
  const rows=campaignRows([historical],current,'');
  expect(rows).toHaveLength(2);
  expect(rows?.[0]).toMatchObject({name:'Nome atual',status:'PAUSED',spend:30,budget:100,clicks:10});
  expect(rows?.[1]).not.toHaveProperty('clicks');
  expect(historical.status).toBe('ENABLED');
});

it('keeps paused campaigns selectable outside report coverage and respects the campaign filter',()=>{
  expect(campaignRows(null,current,'2')).toMatchObject([{id:'2',status:'PAUSED'}]);
  expect(campaignRows([historical],current,'2')).toMatchObject([{id:'2'}]);
  expect(campaignRows(null,new Map(),'')).toBeNull();
  expect(campaignRows([historical],new Map(),'')).toEqual([historical]);
});
