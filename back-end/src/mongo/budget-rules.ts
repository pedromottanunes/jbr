import {randomUUID} from 'node:crypto';
import type {ClientSession,Collection} from 'mongodb';
import type {FastifyInstance,FastifyReply,FastifyRequest} from 'fastify';
import {advance,due,eligible,emptyPlan,localMinute,type BudgetBoard,type BudgetEvent,type Plan,type RequestCommand} from '../../../shared/budget-rules.js';
import {customerId} from '../account-budget.js';
import {GoogleBudgets} from '../integrations/google-budgets.js';
import {ProviderReadError,integrationActionRequired} from '../integrations/read-transport.js';
import {commandPlan,RuleError,validateEnvelope} from './budget-rule-commands.js';
import {pause} from './cancellation.js';
import type {MongoContext} from './connection.js';
import {prepareBudgetStorage} from './schema.js';
import {MongoReads} from './datasets.js';
import {PersistentReadGate} from './provider-gate.js';
import {mongoGoogleTokens} from './secrets.js';

const plans='google_budget_plans',events='google_budget_events',workers='google_budget_workers',path='/api/v1/ads/budget-rules';
const accountId=()=>customerId(process.env.GOOGLE_ADS_CUSTOMER_ID??'');
type Service=Pick<GoogleBudgets,'updateAmounts'|'inventory'>;
const stale=()=>new RuleError('A programação mudou ou a solicitação já foi registrada. Atualize e confira o histórico.',409);
const ambiguous='Não foi possível confirmar o resultado. Confira os orçamentos no Google antes de repetir a operação.';

async function readPlan(ctx:MongoContext,account:string,session?:ClientSession):Promise<Plan>{
 const plan=await ctx.collection(plans).findOne({_id:account},{projection:{_id:0},session}) as Plan|null;
 if(plan&&plan.accountId!==account)throw new RuleError('Conta da programação divergente.',409);
 return plan??emptyPlan(account);
}

// The embedded worker shares the API process. Keep its heartbeat local to avoid
// periodic Atlas writes when no rules are due. Dedicated workers publish theirs.
const embedded=new WeakMap<MongoContext,{_id:string;checkedAt:Date;issue:string}>();
async function workerState(ctx:MongoContext,account:string){
 const current=embedded.get(ctx);
 const row=current?._id===account?current:await ctx.collection(workers).findOne({_id:account});
 const heartbeatAt=row?.checkedAt instanceof Date?row.checkedAt:undefined;
 const running=!!(enabled()&&heartbeatAt&&Date.now()-heartbeatAt.getTime()<120000);
 return {running,heartbeatAt:heartbeatAt?.toISOString(),workerIssue:row?.issue as string|undefined};
}

async function withGoogle<T>(ctx:MongoContext,account:string,work:(service:Service)=>Promise<T>,stop?:AbortSignal){
 if(process.env.INTEGRATIONS_ENABLED!=='true')throw new RuleError('Integrações desabilitadas.',403);
 const signal=AbortSignal.any([AbortSignal.timeout(24000),...(stop?[stop]:[])]);
 const owner=await ctx.lease('google');
 if(!owner)throw new RuleError('O Google Ads está sincronizando. Tente novamente em instantes.',409);
 try{
  const header=await new MongoReads(ctx).adsHeader();
  if(!header.connected||header.account?.id!==account)throw new RuleError('Verifique a conta sincronizada no Google Ads.',403);
  const guard=async()=>{
   signal.throwIfAborted();
   if(!await ctx.renew('google',owner))throw new Error('Sessão de edição encerrada.');
  };
  const google=new GoogleBudgets({
   tokenProvider:mongoGoogleTokens(ctx,signal),version:process.env.GOOGLE_ADS_API_VERSION||'v26',
   loginCustomerId:process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,developerToken:process.env.GOOGLE_ADS_DEVELOPER_TOKEN
  },new PersistentReadGate(ctx,'google',1000,guard,fetch,signal),ms=>pause(ms,signal));
  return await work(google);
 }finally{await ctx.release('google',owner);}
}

// Reserve the next schedule and the unique audit entry together. A transaction retry
// can only repeat MongoDB work. It can never replay a provider call.
export async function commitBudget(ctx:MongoContext,plan:Plan,event:BudgetEvent,google?:Service){
 const {accountId,revision}=plan;
 const sending=event.changes.length>0;
 if(sending&&!google)throw new Error('Conexão ausente.');
 if(sending)event.outcome='pending';
 try{
  await ctx.transaction(async session=>{
   const result=await ctx.collection(plans).replaceOne({_id:accountId,revision},
    {_id:accountId,...plan,revision:revision+1},{session,upsert:revision===0});
   if(!result.matchedCount&&!result.upsertedCount)throw stale();
   await ctx.collection(events).insertOne({_id:event.id,accountId,...event},{session});
  });
 }catch(e){
  if((e as {code?:number}).code===11000)throw stale();
  throw e;
 }
 if(!sending)return event;
 let sent=false;
 try{
  await google!.updateAmounts(accountId,event.changes,false);
  sent=true;
  const fresh=await google!.inventory(accountId);
  if(fresh.accountId!==accountId||event.changes.some(c=>eligible(fresh.campaigns,c)?.cents!==c.after))throw new Error();
  event.outcome=event.message?'partial':'confirmed';
 }catch(error){
  const rejected=!sent&&error instanceof ProviderReadError&&[400,401,403,404,429].includes(error.status);
  event.outcome=rejected?'failed':'unknown';
  event.message=[event.message,rejected?'O Google recusou o ajuste. Revise as permissões e os valores.':ambiguous].filter(Boolean).join(' ');
 }
 try{
  const cancelled=event.outcome==='failed'?plan.restores.filter(t=>event.changes.some(c=>c.id===t.id&&c.budgetId===t.budgetId)):[];
  await ctx.transaction(async session=>{
   // A rejected atomic batch never established these temporary budgets. Remove only
   // their returns, preserving any simultaneous edits to unrelated rules.
   if(cancelled.length){
    const collection=ctx.collection(plans) as Collection<Plan&{_id:string}>;
    await collection.updateOne({_id:accountId},{
     $pull:{restores:{id:{$in:cancelled.map(t=>t.id)},ruleId:{$in:cancelled.map(t=>t.ruleId)}}},$inc:{revision:1}
    },{session});
   }
   const result=await ctx.collection(events).updateOne({_id:event.id,accountId,outcome:'pending'},
    {$set:{outcome:event.outcome,message:event.message??''}},{session});
   if(!result.matchedCount)throw new Error();
  });
 }catch{throw new RuleError(ambiguous,503);}
 return event;
}

const outstanding=(accountId:string)=>({accountId,outcome:{$in:['pending','unknown']},recheckedAt:{$exists:false}});

// A crash after reservation can leave a pending audit entry even if Google applied
// the batch. Resolve from a fresh read under the same lease. Never resend it.
export async function reconcileBudget(ctx:MongoContext,account:string,inventory:Awaited<ReturnType<Service['inventory']>>){
 if(inventory.accountId!==account)throw new RuleError('Conta do Google divergente.',403);
 const rows=await ctx.collection(events).find(outstanding(account)).limit(20).toArray();
 for(const row of rows){
  const event=row as BudgetEvent;
  const matched=event.changes.length>0&&event.changes.every(c=>eligible(inventory.campaigns,c)?.cents===c.after);
  const prior=event.message?.replace(ambiguous,'').trim();
  const message=matched?'':
   'Os valores não puderam ser confirmados após uma interrupção. Confira o Google Ads. Nenhum ajuste foi reenviado.';
  await ctx.collection(events).updateOne({_id:row._id,...outstanding(account)},{$set:{
   outcome:matched?(prior?'partial':'confirmed'):'unknown',recheckedAt:inventory.checkedAt,
   message:[prior,message].filter(Boolean).join(' ')
  }});
 }
}

async function execute(ctx:MongoContext,account:string,cmd:RequestCommand,actor:string,google?:Service){
 const plan=await readPlan(ctx,account);
 if(cmd.revision!==plan.revision)throw stale();
 const activating=(cmd.op==='save'||cmd.op==='toggle')&&cmd.activate;
 if(activating&&!(await workerState(ctx,account)).running)throw new RuleError('Agendador sem atividade recente. Salve pausada até a conexão voltar.',409);
 const inventory=google?await google.inventory(account):null;
 if(inventory&&inventory.accountId!==account)throw new RuleError('Conta do Google divergente.',403);
 if(cmd.op==='manual'&&inventory)await reconcileBudget(ctx,account,inventory);
 const now=new Date();
 const result=commandPlan(plan,cmd,inventory?.campaigns??[],actor,localMinute(now),now.toISOString());
 return commitBudget(ctx,result.plan,result.event,google);
}

export async function executeDue(ctx:MongoContext,account:string,google:Service){
 const plan=await readPlan(ctx,account);
 const pending=await ctx.collection(events).findOne(outstanding(account),{projection:{_id:1}});
 if(!due(plan,localMinute())&&!pending)return;
 const inventory=await google.inventory(account);
 if(inventory.accountId!==account)throw new RuleError('Conta do Google divergente.',403);
 if(pending)await reconcileBudget(ctx,account,inventory);
 const now=new Date();
 if(!due(plan,localMinute(now)))return;
 const result=advance(plan,inventory.campaigns,localMinute(now));
 const event:BudgetEvent={
  id:randomUUID(),at:now.toISOString(),actor:'Agendador',label:'Execução programada',
  detail:result.names.join(' · '),changes:result.changes,ruleIds:result.ruleIds,
  outcome:result.errors.length?'failed':'unchanged',message:result.errors.join('. ')
 };
 return commitBudget(ctx,result.plan,event,google);
}

const enabled=()=>process.env.NODE_ENV==='production'&&process.env.APP_MODE==='mongo'&&process.env.INTEGRATIONS_ENABLED==='true';
export async function runBudgetCycle(ctx:MongoContext,signal:AbortSignal){
 if(!enabled()||!process.env.GOOGLE_ADS_CUSTOMER_ID||signal.aborted)return;
 const account=accountId();
 await prepareBudgetStorage(ctx);
 // Only read the full plan and contact the provider if there is actual work.
 const now=localMinute();
 const plan=await ctx.collection(plans).findOne({_id:account,$or:[
  {rules:{$elemMatch:{active:true,next:{$type:'string',$lte:now}}}}, {'restores.at':{$lte:now}}
 ]},{projection:{_id:1}});
 const pending=plan||await ctx.collection(events).findOne(outstanding(account),{projection:{_id:1}});
 let issue='';
 if(pending){
  try{await withGoogle(ctx,account,google=>executeDue(ctx,account,google),signal);}
  catch(error){
   if(signal.aborted)return;
   issue=error instanceof RuleError?error.message:'Confira a conexão com o Google Ads e o histórico de execuções.';
  }
 }
 if(signal.aborted)return;
 const checkedAt=new Date();
 if(process.env.EMBEDDED_WORKER==='true')embedded.set(ctx,{_id:account,checkedAt,issue});
 else await ctx.collection(workers).updateOne({_id:account},{$set:{checkedAt,issue}},{upsert:true});
 if(issue)throw new Error(issue);
}
export async function runBudgetLoop(ctx:MongoContext,signal:AbortSignal,report:(message:string)=>void){
 if(!enabled()||!process.env.GOOGLE_ADS_CUSTOMER_ID)return;
 while(!signal.aborted){
  try{await runBudgetCycle(ctx,signal);}
  catch{if(!signal.aborted)report('Programação de orçamentos do Google Ads pendente. Consulte o histórico.');}
  if(!signal.aborted)await pause(30000,signal).catch(error=>{if(!signal.aborted)throw error;});
 }
}

export function registerBudgetRules(app:FastifyInstance,ctx:MongoContext){
 async function handle(req:FastifyRequest,reply:FastifyReply,work:(account:string)=>Promise<unknown>){
  if((process.env.NODE_ENV==='production'&&(!req.username||req.username!==process.env.AUTH_USERNAME))||
    (req.method==='POST'&&!req.headers.origin))return reply.code(403).send({message:'Acesso negado.'});
  reply.header('Cache-Control','no-store');
  try{return await work(accountId());}
  catch(error){
   if(error instanceof RuleError)return reply.code(error.code).send({message:error.message});
   if(integrationActionRequired(error))return reply.code(403).send({message:'Verifique a conexão e as permissões do Google Ads.'});
   return reply.code(502).send({message:'Falha na operação. Atualize e confira os valores e o histórico antes de repetir.'});
  }
 }
 app.get(path,(req,reply)=>handle(req,reply,async account=>{
  // Rules and audit entries must describe the same committed revision, even
  // when a scheduled change runs while the user refreshes the page.
  const snapshot=await ctx.transaction(async session=>{
   const plan=await readPlan(ctx,account,session);
   const history=await ctx.collection(events).find({accountId:account},{projection:{_id:0,accountId:0},session})
    .sort({at:-1}).limit(60).toArray() as BudgetEvent[];
   return {...plan,history};
  });
  return {...snapshot,now:localMinute(),...await workerState(ctx,account)} satisfies BudgetBoard;
 }));
 app.get(path+'/campaigns',(req,reply)=>handle(req,reply,account=>withGoogle(ctx,account,g=>g.inventory(account))));
 app.post<{Body:RequestCommand}>(path,{bodyLimit:32768},(req,reply)=>handle(req,reply,async account=>{
  const cmd=req.body;
  validateEnvelope(cmd,account);
  await prepareBudgetStorage(ctx);
  const run=(google?:Service)=>execute(ctx,account,cmd,req.username||'local',google);
  if(cmd.op==='delete'||cmd.op==='limit'||(cmd.op==='toggle'&&!cmd.activate))return run();
  return withGoogle(ctx,account,run);
 }));
}
