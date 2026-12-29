import Fastify from 'fastify';
import {afterEach,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import type {MongoContext} from './connection.js';
import {registerCampaignControl} from './campaign-control.js';
import {GoogleCampaigns} from '../integrations/google-campaigns.js';
import {ReadGate} from '../integrations/read-transport.js';
import type {CampaignStatus} from '../../../shared/contracts.js';

vi.mock('./secrets.js',()=>({mongoGoogleTokens:()=>({get:async()=>'fake-token'})}));
const customerId='1234567890',id='98765432101',name='Campanha de teste',origin='https://crm.example.com';
const path='/api/v1/ads/campaigns';
const resourceName='customers/'+customerId+'/campaigns/'+id;

afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();vi.restoreAllMocks();});

function setup(initial:CampaignStatus='ENABLED'){
  vi.stubEnv('INTEGRATIONS_ENABLED','true');
  vi.stubEnv('GOOGLE_ADS_CUSTOMER_ID','123-456-7890');
  vi.stubEnv('GOOGLE_ADS_LOGIN_CUSTOMER_ID','');
  vi.stubEnv('GOOGLE_ADS_API_VERSION','v26');
  const app=Fastify();
  const audit={insertOne:vi.fn().mockResolvedValue({acknowledged:true}),updateOne:vi.fn().mockResolvedValue({matchedCount:1})};
  const lease=vi.fn().mockResolvedValue('owner'),renew=vi.fn().mockResolvedValue(true),release=vi.fn();
  const limits={findOne:async()=>null,updateOne:vi.fn()};
  const ctx={lease,renew,release,collection:(key:string)=>key==='google_campaign_changes'?audit:limits} as unknown as MongoContext;
  const header={connected:true,account:{id:customerId}};
  const campaign={id,name,status:initial,primaryStatus:'ELIGIBLE',advertisingChannelType:'SEARCH'};
  const write=vi.fn((body:any)=>{
    campaign.status=body.operations[0].update.status;
    return Response.json({results:[{resourceName}]});
  });
  const fetcher=vi.fn(async(input:URL,init:RequestInit)=>{
    const body=JSON.parse(String(init.body));
    if(input.href==='https://googleads.googleapis.com/v26/customers/'+customerId+'/googleAds:searchStream'){
      return Response.json([{results:[{customer:{id:customerId},campaign}]}]);
    }
    if(input.href==='https://googleads.googleapis.com/v26/customers/'+customerId+'/campaigns:mutate')return write(body);
    throw new Error('Unexpected request');
  });
  vi.stubGlobal('fetch',fetcher);
  app.addHook('onRequest',async req=>{req.username='usuario-da-sessao';});
  registerCampaignControl(app,ctx,async()=>header);
  const post=(body:Record<string,unknown>={},target=id,headers:Record<string,string>={origin})=>app.inject({
    method:'POST',url:path+'/'+target+'/status',headers,
    payload:{customerId,name,status:'PAUSED',requestId:randomUUID(),...body}
  });
  return {app,post,audit,lease,renew,release,header,fetcher,write,campaign};
}

it('lists current statuses independently of report dates and metrics',async()=>{
  const {app,fetcher,release,write}=setup('PAUSED');
  const result=await app.inject(path);
  expect(result.json()).toMatchObject({customerId,campaigns:[{id,name,status:'PAUSED',type:'SEARCH'}]});
  const query=JSON.parse(String(fetcher.mock.calls[0][1].body)).query;
  expect(query).toContain("campaign.status IN ('ENABLED', 'PAUSED')");
  expect(query).not.toMatch(/metrics|segments/);
  expect(write).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledWith('google','owner');
});

it.each(['ENABLED','PAUSED'] as const)('changes only status to %s and confirms it with a new read',async status=>{
  const before=status==='PAUSED'?'ENABLED':'PAUSED';
  const {post,write,fetcher,audit}=setup(before);
  const result=await post({status});
  expect(result.statusCode).toBe(200);
  expect(result.json()).toMatchObject({changed:true,campaigns:[{id,status}]});
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(write).toHaveBeenCalledExactlyOnceWith({validateOnly:false,operations:[{updateMask:'status',update:{resourceName,status}}]});
  expect(audit.insertOne).toHaveBeenCalledWith(expect.objectContaining({before,requested:status,actor:'usuario-da-sessao',outcome:'pending'}));
  expect(audit.insertOne.mock.invocationCallOrder[0]).toBeLessThan(write.mock.invocationCallOrder[0]);
  expect(audit.updateOne.mock.calls[0][1].$set).toMatchObject({outcome:'confirmed',after:status});
});

it('skips the write when the desired status is already set',async()=>{
  const {post,write,audit}=setup('PAUSED');
  expect((await post()).json().changed).toBe(false);
  expect(write).not.toHaveBeenCalled();
  expect(audit.insertOne.mock.calls[0][0].outcome).toBe('unchanged');
});

it('rejects forged or malformed input, incorrect account and disabled integration before contacting Google',async()=>{
  const {post,fetcher,header}=setup();
  for(const body of [{status:'REMOVED'},{status:['ENABLED']},{requestId:'x'},{actor:'admin'},{budget:100},{customerId:1234567890}]){
    expect((await post(body)).statusCode).toBe(400);
  }
  expect((await post({},'not-a-campaign')).statusCode).toBe(400);
  expect((await post({},id,{})).statusCode).toBe(403);
  expect((await post({customerId:'9999999999'})).statusCode).toBe(409);
  header.account.id='9999999999';
  expect((await post()).statusCode).toBe(403);
  header.account.id=customerId;
  vi.stubEnv('INTEGRATIONS_ENABLED','false');
  expect((await post()).statusCode).toBe(403);
  expect(fetcher).not.toHaveBeenCalled();
});

it('blocks overlapping sync, stale selections, duplicate requests and unavailable audit storage',async()=>{
  const {post,lease,write,audit,release}=setup();
  lease.mockResolvedValueOnce(null);
  expect((await post()).statusCode).toBe(409);
  expect(release).not.toHaveBeenCalled();
  expect((await post({},'123')).statusCode).toBe(409);
  expect((await post({name:'Nome antigo'})).statusCode).toBe(409);
  audit.insertOne.mockRejectedValueOnce({code:11000}).mockRejectedValueOnce(new Error());
  expect((await post()).statusCode).toBe(409);
  expect((await post()).statusCode).toBe(503);
  expect(write).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledTimes(4);
});

it.each(['denied','timeout','stale'] as const)('does not repeat or claim an unconfirmed write on %s',async reason=>{
  const {post,write,audit,release}=setup();
  write.mockImplementationOnce(()=>{
    if(reason==='denied')return new Response('sensitive text',{status:403});
    if(reason==='timeout')throw new TypeError('sensitive text');
    return Response.json({results:[{resourceName}]});
  });
  const result=await post();
  expect(result.statusCode).toBe(reason==='denied'?403:502);
  expect(result.body).not.toContain('sensitive text');
  expect(write).toHaveBeenCalledTimes(1);
  expect(audit.updateOne.mock.calls[0][1].$set.outcome).toBe(reason==='denied'?'rejected':'unconfirmed');
  expect(release).toHaveBeenCalled();
});

it('supports validation only and rejects inconsistent account data returned by Google',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json([{results:[{customer:{id:'9999999999'},campaign:{id,name,status:'PAUSED'}}]}]));
  const google=new GoogleCampaigns({version:'v26',accessToken:'fake'},new ReadGate(0,fetcher));
  await google.setStatus(customerId,id,'PAUSED',{validateOnly:true});
  expect(JSON.parse(fetcher.mock.calls[0][1].body).validateOnly).toBe(true);
  await expect(google.list(customerId)).rejects.toThrow('inválida');
});
