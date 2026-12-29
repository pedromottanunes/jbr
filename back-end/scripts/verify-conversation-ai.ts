// Production auth, real Mongo transactions and simulated providers. No external network.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {buildApp} from '../src/app.js';
import {hashPassword} from '../src/auth.js';
import {storeSecret} from '../src/mongo/secrets.js';
import {runAiOnce} from '../src/mongo/ai-worker.js';
import {emptyStats} from '../../shared/conversation-ai.js';
import {localReplica} from './local-replica.js';

const origin='https://crm.test',username='test-admin',password=randomUUID();
const path='/api/v1/ai/analyses',day='2026-05-15',period={start:day,end:day},single={chatId:'org:a'};
const since=day+'T03:00:00.000Z',until='2026-05-16T03:00:00.000Z';
Object.assign(process.env,{APP_MODE:'mongo',NODE_ENV:'production',EMBEDDED_WORKER:'false',
 INTEGRATIONS_ENABLED:'true',AI_ANALYSIS_ENABLED:'true',APP_ORIGIN:origin,
 AUTH_USERNAME:username,AUTH_PASSWORD_HASH:await hashPassword(password),MONGODB_URI:'',
 CREDENTIALS_ENCRYPTION_KEY:randomBytes(32).toString('base64'),DEEPSEEK_API_KEY:'mock',AI_MONTHLY_BUDGET_USD:'10'});
globalThis.fetch=async()=>{throw new Error('Chamadas externas bloqueadas.');};

await localReplica(async ctx=>{
 await ctx.collection('schema_migrations').insertOne({_id:'schema_v2',version:2});
 await ctx.collection('integration_state').insertOne({_id:'organizationId',value:'org'});
 await ctx.collection('data_revisions').insertOne({_id:'umbler',generation:'new'});
 await storeSecret(ctx,'umbler-token','test-only');
 const jobs=ctx.collection('ai_jobs'),cases=ctx.collection('ai_cases');
 for(const collection of [jobs,cases])await collection.createIndex({expiresAt:1},{expireAfterSeconds:0});
 const future=new Date(Date.now()+86400000);
 const old=Array.from({length:12},(_,i)=>({_id:randomUUID(),scope:'org:a',org:'org',active:false,state:'complete',priority:1,
  createdAt:new Date(Date.parse(since)-i*60000),expiresAt:future,stats:{...emptyStats(),empty:1},cost:0,note:'',total:1,done:1}));
 const foreign={...old[0],_id:randomUUID(),org:'other',scope:'other:a'};
 await jobs.insertMany([...old,foreign]);
 await cases.insertMany(old.map(r=>({job:r._id,chatId:r.scope,org:r.org,pos:0,expiresAt:future,issue:'Sem texto',issues:true})));
 await ctx.collection('contacts').insertOne({generation:'new',id:'lead-a',label:'Maria José',search:'maria jose',phone:'(11) 90000-0000'});
 for(const id of ['org:a','org:b','org:private','org:outside','org:stale','other:a']){
  await ctx.collection('conversations').insertOne({generation:'new',id,label:'Maria',contact_id:id==='org:a'?'lead-a':'lead-b'});
  await ctx.collection('messages').insertOne({generation:id==='org:stale'?'old':'new',chat_id:id,
   private:id==='org:private'?1:0,at:id==='org:outside'?until:since});
 }
 let calls=0,reads=0;
 const fetcher:typeof fetch=async(url,init)=>{
  const u=new URL(String(url));
  if(u.hostname==='app-utalk.umbler.com'){
   reads++;
   assert.equal(init?.method,'GET');
   assert.equal(u.searchParams.get('organizationId'),'org');
   assert.equal(u.searchParams.get('FromEventUTC'),until);
   const message={_t:'MessageModel',source:'Contact',messageType:'Text',eventAtUTC:since,content:'FORA'};
   return Response.json({messages:[{...message,id:'1',eventAtUTC:'2026-05-15T02:59:59.999Z'},
    {...message,id:'2',content:'Maria pede parcelamento.'},{...message,id:'3',isPrivate:true},{...message,id:'4',eventAtUTC:until}]});
  }
  assert.equal(u.hostname,'api.deepseek.com');assert.equal(init?.method,'POST');
  const body=String(init.body);
  assert.doesNotMatch(body,/FORA|Maria/);
  const executive=body.includes('insight');
  assert.equal(body.includes('parcelamento'),!executive);
  calls++;
  const data=executive?{insight:'Há interesse.',action:'Confirmar condições.'}:
   {summary:'Pedido de parcelamento.',service:'Sem evidência',interest:'Alto',stage:'Proposta',objection:'Pagamento',
    recovery:'Indefinido',reason:'Sem evidência',improvement:'Rever as opções.',checks:[null,null,null,null,null],suggestion:'',evidence:[1]};
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(data)}}],usage:{prompt_tokens:2000,completion_tokens:400}});
 };
 const once=()=>runAiOnce(ctx,{fetcher,intervalMs:0});
 const app=buildApp({mongo:ctx});
 try{
  assert.equal((await app.inject({url:path+'?chatId=org:a'})).statusCode,401);
  assert.equal((await app.inject({url:'/api/v1/ai/history'})).statusCode,401);
  const login=await app.inject({method:'POST',url:'/api/v1/auth/login',headers:{origin},payload:{username,password}});
  assert.equal(login.statusCode,200);
  const headers={origin,cookie:login.cookies[0].name+'='+login.cookies[0].value};
  async function api(tail:string,payload?:object,expected=200){
   const res=await app.inject({method:payload?'POST':'GET',url:path+tail,headers,payload});
   assert.equal(res.statusCode,expected,res.body);
   return res.json();
  }
  async function history(params='',expected=200){
   const res=await app.inject({url:'/api/v1/ai/history?'+params,headers});
   assert.equal(res.statusCode,expected,res.body);
   return res.json();
  }
  process.env.AI_ANALYSIS_ENABLED='false';
  const first=await history('type=single');
  assert.equal(first.total,12);assert.equal(first.items.length,10);assert.equal(first.enabled,false);
  assert.equal(first.items[0].label,'Maria');
  assert.equal((await history('page=1')).items[1].job.id,old[11]._id);
  assert.equal((await history('from='+day+'&to='+day)).total,1);
  assert.equal((await history('to=2026-05-14')).total,11);
  await history('from=2026-05-15&to=2026-05-14',400);
  await history('from=2026-02-30',400);
  assert.equal((await history('q=JOS%C3%89')).total,12);
  assert.equal((await history('q=11900000000')).total,12);
  assert.equal((await history('q=.*')).total,0);
  assert.equal((await api('/'+old[11]._id)).items[0].issue,'Sem texto');
  await api('/'+foreign._id,undefined,404);
  for(const collection of [jobs,cases])assert.equal(await collection.countDocuments({expiresAt:{$exists:true}}),0);
  process.env.AI_ANALYSIS_ENABLED='true';
  await api('?chatId=other:a',undefined,400);
  const preview=await api('?start='+day+'&end='+day);
  assert.equal(preview.count,2);assert.equal(reads,0);
  const request={...period,confirmed:true,count:2,selection:preview.selection};
  await api('',{...request,selection:'0'.repeat(64)},409);
  const job=await api('',request,202);
  assert.equal((await api('',request)).id,job.id);
  for(let i=0;i<3;i++)await once();
  const result=await api('/'+job.id+'?filter=high');
  assert.equal(result.matches,2);assert.equal(result.items.length,2);assert.ok(result.job.executive);
  assert.equal(result.job.cost,0.00324);
  assert.doesNotMatch(JSON.stringify(await ctx.collection('ai_cases').find().toArray()),/parcelamento|Maria/);
  const cached=await api('',request,202);
  for(let i=0;i<3;i++)await once();
  assert.equal((await api('/'+cached.id)).job.stats.reused,2);
  const archive=await history('type=period&q=jose');
  assert.equal(archive.total,2);
  assert.doesNotMatch(JSON.stringify(archive),/parcelamento|executive|requestedBy|scope|org:a/);
  const byName=await api('/'+job.id+'?q=jose');
  assert.equal(byName.matches,1);assert.equal(byName.items[0].chatId,'org:a');
  assert.equal(byName.job.stats.analyzed,2);
  assert.deepEqual(result.items.map((row:{numberInJob:number})=>row.numberInJob),[1,2]);
  assert.equal(byName.items[0].numberInJob,1);
  assert.equal((await api('/'+job.id+'?q=jose&filter=high')).matches,1);
  assert.equal((await api('/'+job.id+'?q=jose&filter=issues')).matches,0);
  assert.equal((await api('/'+job.id+'?q=jose&filter=all')).matches,1);
  assert.equal((await api('/'+old[0]._id+'?filter=all')).matches,1);
  for(const collection of [jobs,cases])assert.equal(await collection.countDocuments({expiresAt:{$exists:true}}),0);
  assert.equal(calls,3);
  const input={...single,confirmed:true,count:1,selection:(await api('?chatId=org:a')).selection};
  const usage=async()=>(await ctx.collection('ai_usage').findOne({}))?.micros;
  const simulate=async(send:()=>Promise<Response>,signal?:AbortSignal)=>runAiOnce(ctx,{intervalMs:0,signal,
   fetcher:async url=>String(url).startsWith('https://api.deepseek.com/')?send():Response.json({messages:[
    {_t:'MessageModel',id:'1',eventAtUTC:since,source:'Contact',messageType:'Text',content:'Outro pedido.'}
   ]})});
  const limited=await api('',input,202);
  process.env.AI_MONTHLY_BUDGET_USD='0';
  await simulate(async()=>assert.fail('No budget'));
  assert.match((await api('/'+limited.id)).job.note,/limite mensal/);
  process.env.AI_MONTHLY_BUDGET_USD='10';
  const rejected=await api('',input,202);
  await simulate(async()=>new Response(null,{status:401}));
  assert.equal((await api('/'+rejected.id)).job.cost,0);assert.equal(await usage(),3240);
  const interrupted=await api('',input,202),controller=new AbortController();
  await assert.rejects(simulate(async()=>{controller.abort();throw new Error('Shutdown');},controller.signal),{name:'WorkerStopping'});
  const reserved=await usage();assert.ok(reserved>3240);
  await once();
  assert.match((await api('/'+interrupted.id)).job.note,/não será repetido/);
  assert.equal(await usage(),reserved);assert.equal(calls,3);assert.equal(reads,4);
  const cancelled=await api('',input,202);
  await api('/'+cancelled.id+'/cancel',{});
  assert.equal(await once(),false);
  console.log('OK: histórico, migração de registros, filtros, autenticação, período, privacidade, cache, custo, cancelamento e reinício da fila de IA.');
 }finally{await app.close();}
});
