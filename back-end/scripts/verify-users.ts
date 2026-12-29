// Isolated authentication + authorization exercise, no dotenv, Atlas or ad providers.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {buildApp} from '../src/app.js';
import {hashPassword,verifyPassword} from '../src/auth.js';
import {emptyStats} from '../../shared/conversation-ai.js';
import {permissionKeys,type LoginUser} from '../../shared/access.js';
import {localReplica} from './local-replica.js';

const origin='https://crm.test',master='test-admin',secret=randomUUID();
Object.assign(process.env,{NODE_ENV:'production',APP_MODE:'mongo',EMBEDDED_WORKER:'false',APP_ORIGIN:origin,
 AUTH_USERNAME:master,AUTH_PASSWORD_HASH:await hashPassword(secret),MONGODB_URI:'',
 GOOGLE_ADS_CUSTOMER_ID:'1234567890',INTEGRATIONS_ENABLED:'false',AI_ANALYSIS_ENABLED:'false'});
let external=0;
globalThis.fetch=async()=>{external++;throw new Error('Chamadas externas bloqueadas.');};

await localReplica(async ctx=>{
 await ctx.collection('schema_migrations').insertOne({_id:'schema_v2',version:2});
 await ctx.collection('integration_state').insertOne({_id:'organizationId',value:'org'});
 const day='2026-05-15',period={start:day,end:day},at=day+'T15:00:00Z';
 await ctx.collection('data_revisions').insertMany([
  {_id:'umbler',generation:'test',meta:{publishedAt:at,sync:{status:'complete'}},totals:{contacts:1}},
  {_id:'google',generation:'test',header:{connected:true,period},availability:{}}
 ]);
 await ctx.collection('contacts').insertOne({generation:'test',id:'lead',label:'Cliente Teste',phone:'11999999999',first_inbound_at:at,tags:[]});
 await ctx.collection('conversations').insertOne({generation:'test',id:'org:chat',label:'Exemplo',contact_id:'lead',entry:at});
 const jobs=ctx.collection('ai_jobs');
 const single={_id:randomUUID(),scope:'org:chat',org:'org',priority:1,active:true,state:'queued',createdAt:new Date(),total:1,done:0,stats:emptyStats(),cost:0};
 const batch={...single,_id:randomUUID(),scope:day+'/'+day,priority:0,period};
 await jobs.insertMany([single,batch]);
 const app=buildApp({mongo:ctx});
 async function request(cookie:string,path:string,status:number,method:'POST'|'PUT'|'GET'|'HEAD'='GET',payload?:object){
  const res=await app.inject({method,url:'/api/v1'+path,headers:{origin,cookie},payload});
  assert.equal(res.statusCode,status,method+' '+path+' '+res.statusCode+' '+(res.statusCode>=400?res.body:''));
  return res;
 }
 async function login(username:string,password:string,status=200){
  const res=await request('','/auth/login',status,'POST',{username,password});
  if(status!==200)return '';
  assert.equal(res.json().master,username===master);
  return String(res.headers['set-cookie']).split(';')[0];
 }
 try{
  await request('','/users',401);
  let admin=await login(master,secret);
  const draft={username:'a',password:'1',permissions:['overview','aiSingle','budgets','google','meta'],active:true};
  assert.deepEqual((await request(admin,'/users',200)).json(),{master,users:[]});
  await request(admin,'/users',409,'POST',{...draft,username:'  TEST-ADMIN '});
  await request(admin,'/users',400,'POST',{...draft,password:''});
  await request(admin,'/users',400,'POST',{...draft,permissions:['master']});
  await request(admin,'/users',400,'POST',{...draft,permissions:['budgetEdit']});
  const created=(await request(admin,'/users',201,'POST',{...draft,master:true})).json<LoginUser>();
  assert(!('passwordHash' in created)&&!('password' in created)&&!('master' in created));
  assert.equal(created.revision,1);
  const row=await ctx.collection('auth_users').findOne({_id:created.id});
  assert(row&&!('password' in row)&&await verifyPassword('1',row.passwordHash));
  assert(!('passwordHash' in (await request(admin,'/users',200)).json().users[0]));
  await request(admin,'/users',409,'POST',{...draft,username:' Ａ '});
  const a=await login('A','1'),edit='/users/'+created.id;
  assert.equal((await ctx.collection('auth_sessions').distinct('credentialVersion')).length,2);
  const session=(await request(a,'/auth/session',200)).json();
  assert.equal(session.master,false);assert.deepEqual(session.permissions,draft.permissions);
  assert.equal((await request(a,'/status',200)).json().googleAds.campaignControl,false);
  await request(a,'/ads/budget-rules',200);
  await request(a,'/ads',200);
  for(const path of ['/users','/leads','/leads/tags','/leads/lead','/contacts','/conversations','/conversations/org:chat',
   '/attendance','/attendance/config','/attendance/agents','/ads/campaigns','/meta/campaigns','/diagnoses','/historical-report/cases',
   '/settings/message-storage','/ai/analyses?chatId=org:chat','/ai/history?type=period','/ai/analyses/'+batch._id])
   await request(a,path,403);
  await request(a,'/users',403,'HEAD');
  for(const path of ['/users','/ads/campaigns/123/status','/ads/budget-rules','/meta/campaigns/123/status','/meta/verify',
   '/attendance/ensure','/ai/analyses','/ai/analyses/'+single._id+'/cancel'])await request(a,path,403,'POST',{});
  for(const path of [edit,'/attendance/config','/settings/message-storage','/ads/balance/limits'])await request(a,path,403,'PUT',{});
  const funnel='/funnel?start='+day+'&end='+day;
  const full=(await request(admin,funnel,200)).json();
  assert.equal(full.items[0].label,'Cliente Teste');assert.equal(full.ads.available,true);
  const brief=(await request(a,funnel,200)).json();
  assert.equal(brief.metrics.leads,1);assert.deepEqual(brief.items,[]);assert.equal(brief.total,0);
  assert.equal((await request(admin,funnel,200)).json().items.length,1);
  const history=(await request(a,'/ai/history',200)).json();
  assert.equal(history.total,1);assert.equal(history.items[0].job.id,single._id);
  await request(a,'/ai/analyses/'+single._id,200);
  const change={revision:1,permissions:['attendance','aiPeriod','aiPeriodCreate','overview'],active:true};
  await request(admin,edit,200,'PUT',change);
  await request(admin,edit,409,'PUT',change);
  await request(a,'/status',401);
  assert.equal((await request(a,'/auth/session',200)).json().authenticated,false);
  const b=await login('a','1');
  assert.equal((await request(b,funnel,200)).json().ads.available,false);
  assert.equal((await request(b,'/ai/history?type=all',200)).json().items[0].job.id,batch._id);
  await request(b,'/ai/analyses/'+single._id,403);
  await request(b,'/ai/analyses?chatId=org:chat',403);
  await request(b,'/ai/analyses',403,'POST',{chatId:'org:chat',confirmed:true,selection:'a'.repeat(64),count:1});
  await request(b,'/ai/analyses/'+single._id+'/cancel',409,'POST',{});
  assert.equal((await jobs.findOne({_id:single._id}))?.active,true);
  await request(b,'/ai/analyses/'+batch._id+'/cancel',200,'POST',{});
  await request(admin,edit,200,'PUT',{...change,permissions:permissionKeys,revision:2,password:' '});
  await request(b,'/status',401);
  await login('a','1',401);
  const c=await login('a',' ');
  await request(c,'/leads',200);
  await request(c,'/attendance/config',200);
  await request(c,'/users',403);
  await request(c,edit,403,'PUT',change);
  const passwordPath='/auth/master-password',newPassword='é',body={currentPassword:secret,newPassword};
  const other=await login(master,secret);
  await request('',passwordPath,401,'PUT',body);
  await request(c,passwordPath,403,'PUT',body);
  assert.equal((await app.inject({method:'PUT',url:'/api/v1'+passwordPath,headers:{cookie:admin},payload:body})).statusCode,403);
  await request(admin,passwordPath,400,'PUT',{...body,newPassword:''});
  await request(admin,passwordPath,400,'PUT',{...body,currentPassword:'wrong'});
  assert.equal(await ctx.collection('auth_master').countDocuments(),0);
  const updated=await request(admin,passwordPath,200,'PUT',body);
  assert.deepEqual(updated.json(),{ok:true});
  await request(admin,'/users',401);
  await request(other,'/users',401);
  await request(c,'/leads',200);
  admin=String(updated.headers['set-cookie']).split(';')[0];
  await request(admin,'/users',200);
  const override=await ctx.collection('auth_master').findOne({});
  assert(override&&await verifyPassword(newPassword,override.passwordHash));
  assert.deepEqual(Object.keys(override).sort(),['_id','passwordHash','updatedAt']);
  await login(master,secret,401);
  const restarted=buildApp({mongo:ctx});
  try{
   const auth=await restarted.inject({method:'POST',url:'/api/v1/auth/login',headers:{origin},payload:{username:master,password:newPassword}});
   assert.equal(auth.statusCode,200);
   assert(!('passwordHash' in auth.json()));
   const newLogin=String(auth.headers['set-cookie']).split(';')[0];
   const next=await request(admin,passwordPath,200,'PUT',{currentPassword:newPassword,newPassword:'uma frase de teste'});
   admin=String(next.headers['set-cookie']).split(';')[0];
   assert.equal((await restarted.inject({url:'/api/v1/users',headers:{cookie:newLogin}})).statusCode,401);
   await login(master,newPassword,401);
   await login(master,'uma frase de teste');
   assert.equal(await ctx.collection('auth_master').countDocuments(),1);
   await request(c,'/leads',200);
  }finally{await restarted.close();}
  await request(admin,edit,200,'PUT',{...change,revision:3,active:false});
  await request(c,'/leads',401);
  await login('a',' ',401);
  await request(admin,'/users',200);
  assert.equal(external,0);
  console.log('OK • senha master, reinício, cadastro, sessões, painéis, permissões de leitura/escrita e escopos de IA verificados localmente.');
 }finally{await app.close();}
});
