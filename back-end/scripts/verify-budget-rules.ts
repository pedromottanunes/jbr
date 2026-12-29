// Local integration test. Never loads dotenv, accepts a URI or contacts a provider.
// Uses a throwaway one-node replica set so transactions and indexes are real.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {basename,dirname,join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {MongoClient} from 'mongodb';
import {buildApp} from '../src/app.js';
import {hashPassword} from '../src/auth.js';
import {MongoContext} from '../src/mongo/connection.js';
import {storeSecret} from '../src/mongo/secrets.js';
import {runBudgetCycle} from '../src/mongo/budget-rules.js';
import {addDays,localMinute,type BudgetBoard,type RuleInput} from '../../shared/budget-rules.js';

async function localReplica(test:(ctx:MongoContext)=>Promise<void>){
 const server=createServer();
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const address=server.address();assert(address&&typeof address!=='string');
 const host='127.0.0.1:'+address.port;
 server.close();await once(server,'close');
 const root=await realpath(tmpdir());
 const dir=await mkdtemp(join(root,'jbr-regras-'));
 const replica='jbr_test';
 const db=spawn(process.env.MONGOD_BINARY||'mongod',['--dbpath',dir,'--bind_ip','127.0.0.1',
  '--port',String(address.port),'--replSet',replica,'--wiredTigerCacheSizeGB','0.25',
  '--logpath',join(dir,'test.log')],{windowsHide:true,stdio:'ignore'});
 const client=new MongoClient('mongodb://'+host+'/?directConnection=true',{
  ignoreUndefined:true,maxPoolSize:8,serverSelectionTimeoutMS:15000,writeConcern:{w:'majority'}
 });
 let ownServer=false;
 try{
  await once(db,'spawn');
  await client.connect();
  const admin=client.db('admin');
  assert.equal((await admin.command({serverStatus:1})).pid,db.pid);
  ownServer=true;
  await admin.command({replSetInitiate:{_id:replica,members:[{_id:0,host}]}});
  for(let n=0;!(await admin.command({hello:1})).isWritablePrimary;n++){
   assert(n<150,'O banco local não elegeu o nó primário.');await wait(100);
  }
  await test(new MongoContext(client,'test_google_rules'));
 }finally{
  if(db.pid&&db.exitCode===null){
   if(ownServer)await client.db('admin').command({shutdown:1,force:true,timeoutSecs:1},{timeoutMS:3500}).catch(()=>{});
   if(db.exitCode===null&&db.signalCode===null){
    const exited=once(db,'exit');
    if(!await Promise.race([exited.then(()=>true),wait(3000,false,{ref:false})])){
     db.kill();await exited;
    }
   }
  }
  await client.close();
  const resolved=await realpath(dir);
  assert(dirname(resolved)===root&&/^jbr-regras-[a-zA-Z0-9]+$/.test(basename(resolved)));
  await rm(resolved,{recursive:true,maxRetries:5,retryDelay:300});
 }
}

const origin='https://crm.test',account='1234567890',username='test-admin',password=randomUUID();
const path='/api/v1/ads/budget-rules';
const ids=['11','22'];
const targets=ids.map(id=>({id,budgetId:'9'+id}));
const budgets=new Map(targets.map(t=>[t.budgetId,10000]));
let writes=0,reads=0,mode:'ok'|'reject'|'timeout'|'unavailable'|'blocked'='ok';
const unexpected:string[]=[];
globalThis.fetch=async(url,init)=>{
 const endpoint=String(url);
 if(endpoint==='https://oauth2.googleapis.com/token')return Response.json({access_token:'mock',expires_in:3600});
 const base='https://googleads.googleapis.com/v26/customers/'+account+'/';
 const body=JSON.parse(String(init?.body));
 if(endpoint===base+'googleAds:searchStream'&&body.query.startsWith('SELECT ')){
  reads++;
  if(mode==='unavailable')return new Response(null,{status:403});
  return Response.json([{results:targets.map(({id,budgetId},i)=>{
   const resourceName='customers/'+account+'/campaignBudgets/'+budgetId;
   return {customer:{id:account,currencyCode:'BRL',timeZone:'America/Sao_Paulo'},
    campaign:{id,name:'Campanha '+id,status:i?'PAUSED':'ENABLED',campaignBudget:resourceName},
    campaignBudget:{resourceName,id:budgetId,period:'DAILY',status:'ENABLED',referenceCount:'1',
     explicitlyShared:mode==='blocked'&&i===1,amountMicros:String(budgets.get(budgetId)!*10000)}};
  })}]);
 }
 if(endpoint===base+'campaignBudgets:mutate'){
  writes++;
  assert.equal(body.partialFailure,false);assert.equal(body.validateOnly,false);
  if(mode==='reject')return new Response(null,{status:400});
  for(const op of body.operations){
   assert.equal(op.updateMask,'amountMicros');
   assert.deepEqual(Object.keys(op.update).sort(),['amountMicros','resourceName']);
   const id=op.update.resourceName.split('/').at(-1);assert(budgets.has(id));
   budgets.set(id,Number(op.update.amountMicros)/10000);
  }
  if(mode==='timeout')throw new Error('Resposta perdida após o envio');
  return Response.json({results:body.operations.map((o:{update:{resourceName:string}})=>({resourceName:o.update.resourceName}))});
 }
 unexpected.push(endpoint);
 throw new Error('Chamadas externas estão bloqueadas.');
};

Object.assign(process.env,{APP_MODE:'mongo',NODE_ENV:'production',EMBEDDED_WORKER:'false',
 INTEGRATIONS_ENABLED:'true',SYNC_SCHEDULER_ENABLED:'false',APP_ORIGIN:origin,
 AUTH_USERNAME:username,AUTH_PASSWORD_HASH:await hashPassword(password),MONGODB_URI:'',
 CREDENTIALS_ENCRYPTION_KEY:randomBytes(32).toString('base64'),GOOGLE_ADS_CUSTOMER_ID:account,
 GOOGLE_ADS_API_VERSION:'v26',GOOGLE_ADS_LOGIN_CUSTOMER_ID:'',GOOGLE_ADS_DEVELOPER_TOKEN:'',
 GOOGLE_ADS_CLIENT_ID:'test',GOOGLE_ADS_CLIENT_SECRET:'test'});

await localReplica(async ctx=>{
 // Start from a pre-existing schema v2 with no budget collections.
 await ctx.collection('schema_migrations').insertOne({_id:'schema_v2',version:2});
 await ctx.collection('data_revisions').insertMany([{_id:'google',header:{connected:true,account:{id:account}}},
  {_id:'umbler',meta:{},totals:{}}]);
 await storeSecret(ctx,'google-refresh','test-only');
 const plans=ctx.collection('google_budget_plans'),events=ctx.collection('google_budget_events');
 const cycle=()=>runBudgetCycle(ctx,new AbortController().signal);
 let app=buildApp({mongo:ctx});
 try{
  const login=await app.inject({method:'POST',url:'/api/v1/auth/login',headers:{origin},payload:{username,password}});
  assert.equal(login.statusCode,200);
  const headers={origin,cookie:login.cookies[0].name+'='+login.cookies[0].value};
  async function board():Promise<BudgetBoard>{
   const response=await app.inject({url:path,headers});
   assert.equal(response.statusCode,200);return response.json();
  }
  const post=(revision:number,cmd:object,requestId=randomUUID())=>app.inject({
   method:'POST',url:path,headers,payload:{...cmd,revision,accountId:account,requestId,confirmed:true}
  });
  assert.equal((await board()).running,false);
  await cycle();
  assert.equal((await board()).running,true);
  assert.equal(await plans.countDocuments(),0);
  assert.equal(reads,0);assert.equal(writes,0);
  assert.equal((await events.indexes()).length,3);
  const inventory=await app.inject({url:path+'/campaigns',headers});
  assert.equal(inventory.statusCode,200);
  assert.deepEqual(inventory.json().campaigns.map((c:{cents:number})=>c.cents),[10000,10000]);
  const today=localMinute().slice(0,10),start=addDays(today,1);
  const rule:RuleInput={name:'Semanal',targets,frequency:'daily',time:'00:00',days:[],monthDay:1,cents:15000,start,end:null};
  const requestId=randomUUID();
  const draft=await post(0,{op:'save',activate:false,rule},requestId);
  assert.equal(draft.statusCode,200,draft.body);
  const initial=await board();assert.equal(initial.revision,1);
  const id=initial.rules[0].id;
  const limit={op:'limit',cents:60000};
  assert.equal((await post(1,limit,requestId)).statusCode,409);
  assert.equal((await board()).revision,1,'A transação duplicada precisa reverter o plano.');
  const race=await Promise.all([post(1,limit),post(1,limit)]);
  assert.deepEqual(race.map(r=>r.statusCode).sort(),[200,409]);
  assert.equal((await board()).history.length,2);
  const toggle={op:'toggle',activate:true,id,reviewedNext:start+'T00:00'};
  assert.equal((await post(2,{...toggle,reviewedNext:today+'T00:00'})).statusCode,409);
  await ctx.collection('google_budget_workers').updateOne({_id:account},{$set:{checkedAt:new Date(0)}});
  assert.equal((await post(2,toggle)).statusCode,409);
  await cycle();
  assert.equal((await post(2,toggle)).statusCode,200);
  assert.equal(writes,0);
  const expire=()=>plans.updateOne({_id:account},{$set:{'rules.0.start':today,'rules.0.next':today+'T00:00'}});
  await expire();
  const manual={op:'manual',targets:targets.map(t=>({...t,before:10000})),cents:9000};
  assert.equal((await post(3,manual)).statusCode,409);
  mode='unavailable';
  await assert.rejects(cycle);assert.equal((await board()).revision,3);
  mode='ok';
  await Promise.allSettled([cycle(),cycle()]);
  assert.equal(writes,1);assert.deepEqual([...budgets.values()],[15000,15000]);
  await cycle();
  assert.equal((await board()).history[0].outcome,'confirmed');
  assert.equal((await post(4,manual)).statusCode,409);
  await expire();mode='blocked';budgets.set('911',12000);await cycle();
  assert.equal(writes,1);assert.equal((await board()).history[0].outcome,'failed');
  mode='timeout';await expire();await cycle();
  assert.equal(writes,2);
  const timeout=(await board()).history[0];
  assert.equal(timeout.outcome,'unknown');
  await app.close();
  app=buildApp({mongo:ctx});
  mode='ok';await cycle();
  assert.equal((await board()).history[0].outcome,'confirmed');
  assert.equal(writes,2,'Conferir a resposta perdida nunca deve repetir a alteração.');
  // Simulate a process exit between the durable reservation and provider dispatch.
  await events.updateOne({_id:timeout.id},{$set:{outcome:'pending'},$unset:{recheckedAt:1}});
  budgets.set('911',12000);await cycle();
  assert.equal((await board()).history[0].outcome,'unknown');
  assert.equal(writes,2);
  const holiday={...rule,frequency:'holiday',start:today,end:today,cents:1000};
  const markHoliday=()=>plans.updateOne({_id:account},{$set:{'rules.0':{
   ...holiday,id,active:true,next:today+'T00:00',updatedAt:new Date().toISOString(),updatedBy:username
  }}});
  await markHoliday();mode='reject';await cycle();
  assert.equal((await board()).restores.length,0);
  assert.equal((await board()).history[0].outcome,'failed');
  await markHoliday();mode='ok';await cycle();
  assert.equal((await board()).restores.length,2);
  assert.deepEqual([...budgets.values()],[1000,1000]);
  await plans.updateOne({_id:account},{$set:{'restores.$[].at':today+'T00:00'}});
  await cycle();assert.deepEqual([...budgets.values()],[12000,15000]);
  assert.equal((await board()).restores.length,0);
  assert.equal(writes,5);assert.equal(await events.countDocuments({outcome:'pending'}),0);
  // Exercise the Render configuration too. No idle heartbeat writes to Atlas.
  process.env.EMBEDDED_WORKER='true';
  await ctx.collection('google_budget_workers').deleteOne({_id:account});
  assert.equal((await board()).running,false);
  const count=reads;
  await cycle();
  assert.equal((await board()).running,true);
  assert.equal(await ctx.collection('google_budget_workers').countDocuments(),0);
  assert.equal(reads,count);
  assert.equal(await ctx.collection('integration_leases').countDocuments(),0);
  assert.deepEqual(unexpected,[]);
  console.log('OK · API, sessão, índices v2, transações, concorrência, agendador, retomada e retorno de feriado. Google simulado.');
 }finally{await app.close();}
});
