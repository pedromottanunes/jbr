import Fastify from 'fastify';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import type {MongoContext} from './connection.js';
import {metaReadConfigured,metaReadToken,verifyMetaAccess,metaControlState} from './meta-credentials.js';
import {ReadGate} from '../integrations/read-transport.js';
import {protectSecret} from './secrets.js';
import {collectMeta,registerMeta} from './meta.js';

const period={start:'2026-11-01',end:'2026-11-02'};
beforeEach(()=>{
 vi.stubEnv('INTEGRATIONS_ENABLED','true');
 vi.stubEnv('META_ADS_READ_TOKEN',undefined);
 vi.stubEnv('META_ADS_MANAGEMENT_TOKEN',undefined);
 vi.stubEnv('CREDENTIALS_ENCRYPTION_KEY',Buffer.alloc(32,5).toString('base64'));
});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});

function fixture(legacy?:string){
 const credentials=vi.fn(async()=>legacy?{encrypted:protectSecret(legacy,true)}:null);
 const jobs={findOne:vi.fn(async()=>null),updateOne:vi.fn()};
 const collection=(name:string)=>{
  if(name==='integration_credentials')return {findOne:credentials};
  if(name==='sync_jobs')return jobs;
  if(name==='meta_snapshots')return {find:()=>({maxTimeMS(){return this;},toArray:async()=>[]}),createIndex:vi.fn(),findOne:vi.fn()};
  return {createIndex:vi.fn(),findOne:async()=>name==='meta_cache_migrations'?{}:null,updateOne:vi.fn()};
 };
 const ctx={collection,transaction:async(work:(session:unknown)=>Promise<void>)=>work({})} as unknown as MongoContext;
 const app=Fastify();registerMeta(app,ctx);
 const sync=()=>app.inject({method:'POST',url:'/api/v1/meta/sync',payload:period});
 return {ctx,credentials,jobs,app,sync};
}

it('accepts only a read token in the environment for both enqueue and collection, without touching credentials in Atlas',async()=>{
 vi.stubEnv('META_ADS_READ_TOKEN','  read-token  ');
 const {ctx,credentials,jobs,app,sync}=fixture('old-token');
 const fetcher=vi.fn(async(_url:URL,_init:RequestInit)=>new Response('untrusted provider error',{status:401}));
 vi.stubGlobal('fetch',fetcher);
 try{
  const response=await sync();
  expect(response.statusCode).toBe(202);
  expect(JSON.stringify(jobs.updateOne.mock.calls)+response.body).not.toContain('read-token');
  expect(metaControlState()).toBe('pending');
  await expect(collectMeta(ctx,period,async()=>{})).rejects.toMatchObject({status:401});
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][1].headers).toMatchObject({Authorization:'Bearer read-token'});
  expect(credentials).not.toHaveBeenCalled();
 }finally{await app.close();}
});

it('keeps the original encrypted token working while management approval is pending',async()=>{
 vi.stubEnv('META_ADS_READ_TOKEN','   ');
 vi.stubEnv('META_ADS_MANAGEMENT_TOKEN',' ');
 const {ctx,app,sync}=fixture('legacy');
 const fetcher=vi.fn(async()=>Response.json({data:[{permission:'ads_read',status:'granted'}]}));
 try{
  expect((await sync()).statusCode).toBe(202);
  expect(await metaReadToken(ctx)).toBe('legacy');
  expect(await verifyMetaAccess(ctx,new ReadGate(0,fetcher))).toEqual({read:'ok',readSource:'atlas',management:'missing'});
  expect(fetcher).toHaveBeenCalledTimes(1);
 }finally{await app.close();}
});

it('recognizes the read scope when Meta lists both grants for the system user',async()=>{
 vi.stubEnv('META_ADS_READ_TOKEN','old-read');
 vi.stubEnv('META_ADS_MANAGEMENT_TOKEN','new-manager');
 const {ctx,app}=fixture();
 const calls:string[]=[];
 const gate=new ReadGate(0,async(url,init)=>{
  expect(init?.method).toBe('GET');
  calls.push(new Headers(init?.headers).get('Authorization')??'');
  if(String(url).includes('/me/permissions'))return Response.json({data:[
   {permission:'ads_read',status:'granted'},{permission:'ads_management',status:'granted'}
  ]});
  return Response.json({account_id:'523435535018960'});
 });
 try{
  expect(await verifyMetaAccess(ctx,gate)).toEqual({read:'ok',readSource:'environment',management:'ok'});
  expect(calls).toEqual(['Bearer old-read','Bearer new-manager','Bearer new-manager']);
 }finally{await app.close();}
});

it('never uses a management token in place of a missing read token',async()=>{
 vi.stubEnv('META_ADS_MANAGEMENT_TOKEN','manage-only');
 const {ctx,app,sync,jobs}=fixture();
 try{
  expect((await sync()).statusCode).toBe(409);
  expect(jobs.updateOne).not.toHaveBeenCalled();
  await expect(metaReadToken(ctx)).rejects.toMatchObject({code:'reconnect'});
 }finally{await app.close();}
});

it.each(['Bearer wrong','invalid\nheader','"quoted"','duplicate'])('rejects an invalid or duplicated credential (%s) without silent fallback',async token=>{
 vi.stubEnv('META_ADS_READ_TOKEN',token);
 vi.stubEnv('META_ADS_MANAGEMENT_TOKEN','duplicate');
 const {ctx,app,credentials}=fixture('legacy');
 try{
  expect(await metaReadConfigured(ctx)).toBe(false);
  await expect(metaReadToken(ctx)).rejects.toMatchObject({code:'configuration'});
  expect(credentials).not.toHaveBeenCalled();
 }finally{await app.close();}
});

it('keeps the tokens out of the API even when a provider echoes them in errors',async()=>{
 vi.stubEnv('META_ADS_READ_TOKEN','read-secret');
 vi.stubEnv('META_ADS_MANAGEMENT_TOKEN','manage-secret');
 const {ctx,app}=fixture();
 const fetcher=vi.fn(async()=>new Response('read-secret manage-secret',{status:403}));
 try{
  const result=await verifyMetaAccess(ctx,new ReadGate(0,fetcher));
  expect(result).toEqual({readSource:'environment',read:'denied',management:'denied'});
 }finally{await app.close();}
});
