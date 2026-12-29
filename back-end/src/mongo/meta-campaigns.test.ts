import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import Fastify from 'fastify';
import {metaAccounts,metaCardAccountId} from '../../../shared/meta.js';
import type {MongoContext} from './connection.js';
import {registerMeta} from './meta.js';

vi.mock('./provider-gate.js',async()=>{
 const {ReadGate}=await import('../integrations/read-transport.js');
 return {PersistentReadGate:class extends ReadGate{
  constructor(_ctx:MongoContext,_provider:string,_interval:number,guard:()=>Promise<void>,fetcher:typeof fetch){
   super(0,async(input,init)=>{await guard();return fetcher(input,init);});
  }
 }};
});

const origin='https://crm.example.com',path='/api/v1/meta/campaigns',id='78945612345678901';
const other=metaAccounts[0].id;
beforeEach(()=>{
 vi.stubEnv('META_ADS_READ_TOKEN','reports-only');
 vi.stubEnv('META_ADS_MANAGEMENT_TOKEN','manage-only');
 vi.stubEnv('INTEGRATIONS_ENABLED','true');
});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});

function setup(initial='ACTIVE'){
 const app=Fastify(),audit={insertOne:vi.fn().mockResolvedValue({}),updateOne:vi.fn().mockResolvedValue({matchedCount:1})};
 const lease=vi.fn().mockResolvedValue('owner'),release=vi.fn(),renew=vi.fn().mockResolvedValue(true);
 const ctx={lease,release,renew,collection:(key:string)=>{
  if(key!=='meta_campaign_changes')throw new Error('Unexpected collection: '+key);
  return audit;
 }} as unknown as MongoContext;
 app.addHook('onRequest',async req=>{req.username='crm-admin';});
 registerMeta(app,ctx);
 const campaign={id,name:'Cartão • Teste',account_id:String(metaCardAccountId),status:initial,effective_status:'WITH_ISSUES'};
 const write=vi.fn((body:string)=>{
  campaign.status=new URLSearchParams(body).get('status')??'';
  return Response.json({success:true});
 });
 const permissions={manage:true,account:String(metaCardAccountId)};
 const fetcher=vi.fn(async(url:URL,init:RequestInit)=>{
  const auth=new Headers(init.headers).get('Authorization');
  if(url.origin!=='https://graph.facebook.com'||url.searchParams.has('access_token'))throw new Error('Bad destination');
  if(url.pathname==='/v27.0/me/permissions'){
   const data=[{permission:'ads_read',status:'granted'}];
   if(auth==='Bearer manage-only'&&permissions.manage)data.push({permission:'ads_management',status:'granted'});
   return Response.json({data});
  }
  if(url.pathname==='/v27.0/act_'+metaCardAccountId&&auth==='Bearer manage-only')
   return Response.json({account_id:permissions.account});
  if(url.pathname==='/v27.0/act_'+metaCardAccountId+'/campaigns'&&auth==='Bearer reports-only'&&init.method==='GET')
   return Response.json({data:[campaign,{...campaign,id:'88',status:'ARCHIVED'},{...campaign,id:'99',status:'DELETED'}]});
  if(url.pathname==='/v27.0/'+id&&auth==='Bearer manage-only'&&init.method==='POST')return write(String(init.body));
  throw new Error('Unexpected request');
 });
 vi.stubGlobal('fetch',fetcher);
 const post=(patch:Record<string,unknown>={},target=id)=>app.inject({method:'POST',url:path+'/'+target+'/status',headers:{origin},
  payload:{customerId:metaCardAccountId,status:'PAUSED',requestId:randomUUID(),name:campaign.name,...patch}});
 const verify=()=>app.inject({method:'POST',url:'/api/v1/meta/verify',headers:{origin},payload:{}});
 return {app,verify,post,fetcher,write,permissions,audit,lease,release,campaign};
}

it('stays read-only without the new token, even for a direct API call',async()=>{
 vi.stubEnv('META_ADS_MANAGEMENT_TOKEN',' ');
 const {app,fetcher,post,verify}=setup();
 try{
  expect((await app.inject(path)).statusCode).toBe(403);
  expect((await post()).statusCode).toBe(403);
  expect(fetcher).not.toHaveBeenCalled();
  expect((await verify()).json()).toEqual({read:'ok',readSource:'environment',management:'missing'});
  expect(fetcher).toHaveBeenCalledTimes(1);
 }finally{await app.close();}
});

it('checks both permissions and only lists live campaigns of JBR CARTÃO',async()=>{
 const {app,verify,write}=setup();
 try{
  expect((await verify()).json()).toEqual({read:'ok',readSource:'environment',management:'ok'});
  const res=await app.inject(path);
  expect(res.json()).toMatchObject({customerId:metaCardAccountId,campaigns:[{id,status:'ENABLED',primaryStatus:'WITH_ISSUES'}]});
  expect(res.body).not.toMatch(/reports-only|manage-only/);
  expect(write).not.toHaveBeenCalled();
 }finally{await app.close();}
});

it.each(['ENABLED','PAUSED'])('sends status only for %s and confirms it in a new read',async status=>{
 const {app,post,write,audit,fetcher,release}=setup(status==='ENABLED'?'PAUSED':'ACTIVE');
 try{
  const result=await post({status});
  expect(result.json()).toMatchObject({changed:true,campaigns:[{id,status}]});
  expect(write).toHaveBeenCalledExactlyOnceWith('status='+(status==='ENABLED'?'ACTIVE':'PAUSED'));
  expect(fetcher.mock.calls.map(c=>c[1].method)).toEqual(['GET','GET','GET','POST','GET']);
  expect(audit.insertOne.mock.calls[0][0]).toMatchObject({actor:'crm-admin',customerId:metaCardAccountId,requested:status,outcome:'pending'});
  expect(audit.updateOne.mock.calls[0][1].$set).toMatchObject({outcome:'confirmed',after:status});
  expect(JSON.stringify(audit.insertOne.mock.calls)).not.toMatch(/reports-only|manage-only/);
  expect(release).toHaveBeenCalledWith('meta','owner');
 }finally{await app.close();}
});

it('rejects other accounts, malformed actions, missing scope and stale campaign details before writes',async()=>{
 const {post,app,fetcher,write,campaign,permissions,lease}=setup();
 try{
  for(const body of [{customerId:other},{customerId:metaAccounts[2].id},{status:'ARCHIVED'},{budget:500},{requestId:'x'}])
   expect((await post(body)).statusCode).toBe(400);
  expect((await post({},'act_123')).statusCode).toBe(400);
  expect(fetcher).not.toHaveBeenCalled();
  lease.mockResolvedValueOnce(null);
  expect((await post()).statusCode).toBe(409);
  permissions.manage=false;
  expect((await post()).statusCode).toBe(403);
  permissions.manage=true;permissions.account=other;
  expect((await post()).statusCode).toBe(403);
  permissions.account=metaCardAccountId;
  expect((await post({name:'Outro nome'})).statusCode).toBe(409);
  expect((await post({},'88')).statusCode).toBe(409);
  expect((await post({},'12345')).statusCode).toBe(409);
  campaign.account_id=other;
  expect((await post()).statusCode).toBe(502);
  expect(write).not.toHaveBeenCalled();
 }finally{await app.close();}
});

it('avoids repeat writes for an unchanged status or a replayed confirmation',async()=>{
 const {post,app,write,audit,campaign}=setup('PAUSED');
 try{
  expect((await post()).json().changed).toBe(false);
  campaign.status='ACTIVE';
  audit.insertOne.mockRejectedValueOnce({code:11000});
  expect((await post()).statusCode).toBe(409);
  expect(write).not.toHaveBeenCalled();
 }finally{await app.close();}
});

it.each(['timeout','denied','stale'])('never retries or reports an unconfirmed Meta write as successful on %s',async kind=>{
 const {post,app,write,audit}=setup();
 try{
  write.mockImplementationOnce(()=>{
   if(kind==='timeout')throw new TypeError('manage-only');
   if(kind==='denied')return new Response('manage-only',{status:403});
   return Response.json({success:true});
  });
  const response=await post();
  expect(response.statusCode).toBe(kind==='denied'?403:502);
  expect(response.body).not.toContain('manage-only');
  expect(write).toHaveBeenCalledTimes(1);
  expect(audit.updateOne.mock.calls[0][1].$set.outcome).toBe(kind==='denied'?'rejected':'unconfirmed');
 }finally{await app.close();}
});
