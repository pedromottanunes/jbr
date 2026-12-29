import type {MongoContext} from './connection.js';
import {UmblerReader} from '../integrations/umbler.js';
import {ProviderReadError,transientReadError} from '../integrations/read-transport.js';
import {PersistentReadGate} from './provider-gate.js';
import {checkSignal,pause} from './cancellation.js';
import {aiEnabled,AnalysisError,costMicros,fingerprint,monthlyLimit,payload,readLines,recordAssessment,requestAnalysis,requestExecutive,summaryPayload} from '../conversation-ai.js';
import {type Assessment} from '../../../shared/conversation-ai.js';
import {aiOrg,budgetId,prepareAi} from './ai-routes.js';
import {protectSecret,readSecret} from './secrets.js';
import {digest,viewGeneration} from './datasets.js';

type Options={signal?:AbortSignal;fetcher?:typeof fetch;intervalMs?:number};
type Outcome={result?:Assessment;partial?:boolean;fingerprint?:string;reused?:boolean;issue?:string;empty?:boolean};
const lane='conversation-ai';

const uncertain='A consulta à DeepSeek foi interrompida. A reserva foi mantida e o pedido não será repetido automaticamente.';

export async function runAiOnce(ctx:MongoContext,options:Options={}){
 if(!aiEnabled())return false;
 const signal=options.signal??new AbortController().signal;
 checkSignal(signal);
 await prepareAi(ctx);
 const jobs=ctx.collection('ai_jobs'),cases=ctx.collection('ai_cases');
 const now=new Date();
 const job=await jobs.findOne({active:true,nextAt:{$lte:now},expiresAt:{$gt:now}},{sort:{priority:-1,createdAt:1},
  projection:{org:1,period:1,since:1,until:1,done:1,stats:1,total:1,attempts:1,expiresAt:1,chatId:{$arrayElemAt:['$ids','$done']}}});
 if(!job)return false;
 const held=await ctx.lease(lane);
 if(!held)return false;
 const owner:string=held;
 const pos=job.done,chatId=job.chatId,org=job.org;
 const match={_id:job._id,done:pos,active:true,expiresAt:{$gt:now}};
 const guard=async()=>{
  checkSignal(signal);
  if(!aiEnabled()||!await ctx.renew(lane,owner)||!await jobs.findOne(match,{projection:{_id:1}}))throw new Error('Interrompido');
 };
 // Book the budget and dispatch marker together. Keep the marker until the result is durable.
 // An interrupted paid POST must never be retried as though it was an ordinary Umbler GET.
 async function paid<T>(body:string,send:()=>Promise<{result:T;cost:number|null}>){
  await guard();
  const amount=costMicros(Buffer.byteLength(body)+512,1000),usage=ctx.collection('ai_usage'),_id=budgetId(org);
  await usage.updateOne({_id},{$setOnInsert:{micros:0}},{upsert:true});
  await ctx.transaction(async session=>{
   const locked=await jobs.updateOne({...match,pending:{$exists:false}},{$set:{pending:owner},$inc:{cost:amount}},{session});
   if(!locked.matchedCount)throw new AnalysisError('Pedido interrompido.',true);
   const booked=await usage.updateOne({_id,micros:{$lte:Math.floor(monthlyLimit()*1e6)-amount}},{$inc:{micros:amount}},{session});
   if(!booked.matchedCount)throw new AnalysisError('O limite mensal de IA não comporta outra consulta.',true);
  });
  async function settle(charge:number|null){
   if(charge===null)return;
   // Reconcile even if the user cancelled while the request was in flight.
   await ctx.transaction(async session=>{
    const update=await jobs.updateOne({_id:job._id,pending:owner},{$inc:{cost:charge-amount},...(charge===0?{$unset:{pending:''}}:{})},{session});
    if(update.matchedCount)await usage.updateOne({_id},{$inc:{micros:charge-amount}},{session});
   });
  }
  try{await guard();}
  catch(error){await settle(0);throw error;}
  let response:{result:T;cost:number|null};
  try{response=await send();}
  catch(error){
   if(!(error instanceof AnalysisError))throw new AnalysisError(uncertain,true);
   await settle(error.charge);
   throw error;
  }
  await settle(response.cost);
  return response.result;
 }
 async function finalize(){
  const body=summaryPayload(job.stats),summaryKey=digest(body);
  let executive:string|undefined,note='';
  try{
   await guard();
   const cached=await jobs.findOne({org,summaryKey,executive:{$exists:true},expiresAt:{$gt:new Date()}},{projection:{executive:1}});
   if(cached)executive=cached.executive;
   else{
    const result=await paid(body,()=>requestExecutive(body,signal,options.fetcher));
    executive=protectSecret(JSON.stringify(result),true);
   }
  }catch{
   checkSignal(signal);
   note='Resumo geral indisponível. Os resultados por conversa estão abaixo.';
  }
  await guard();
  await jobs.updateOne(match,{$set:{active:false,state:'complete',executive,summaryKey,note},$unset:{ids:'',pending:''}});
 }
 async function commit(out:Outcome){
  await guard();
  const stats=job.stats,result=out.result,partial=!!out.partial,finished=pos+1===job.total;
  if(result)recordAssessment(stats,result,partial,!!out.reused);
  else if(out.empty)stats.empty++;
  else stats.failed++;
  const summarize=finished&&!!job.period&&stats.analyzed>1;
  const row={job:job._id,org,pos,chatId,partial,issue:out.issue,data:result?protectSecret(JSON.stringify(result),true):undefined,
   fingerprint:out.fingerprint,expiresAt:job.expiresAt,issues:!result,high:result?.interest==='Alto',
   proposals:result?.stage==='Proposta',recoverable:result?.recovery==='Alto'};
  await ctx.transaction(async session=>{
   const updated=await jobs.updateOne(match,{$set:{stats,done:pos+1,attempts:0,nextAt:new Date(),active:!finished||summarize,
    state:finished&&!summarize?'complete':'running',note:summarize?'Preparando o resumo do período.':''},$unset:{pending:'',...(finished?{ids:''}:{})}},{session});
   if(updated.matchedCount)await cases.insertOne(row,{session});
  });
 }
 async function processOne(){
  if(org!==await aiOrg(ctx))throw new AnalysisError('Organização da Umbler alterada.',true);
  if(pos===job.total)return finalize();
  if(!chatId?.startsWith(org+':'))throw new AnalysisError('Organização da Umbler alterada.',true);
  const revision=await ctx.collection('data_revisions').findOne({_id:'umbler'});
  const chat=revision&&await ctx.collection('conversations').findOne({generation:viewGeneration(revision,'conversations'),id:chatId},{projection:{label:1}});
  if(!chat)return commit({issue:'Conversa fora da base atual.',empty:true});
  // Share the same Umbler lease and pacing as the existing collector. Release before calling DeepSeek.
  if(!await ctx.lease('umbler',120000,owner)){
   await jobs.updateOne(match,{$set:{nextAt:new Date(Date.now()+5000),note:'Aguardando a sincronização da Umbler.'}});
   return;
  }
  let source;
  try{
   const token=await readSecret(ctx,'umbler-token').catch(()=>{throw new AnalysisError('Verifique a conexão com a Umbler.',true);});
   const gate=new PersistentReadGate(ctx,'umbler',options.intervalMs??3000,async()=>{
    await guard();
    if(!await ctx.renew('umbler',owner))throw new Error('Coleta interrompida');
   },options.fetcher,signal);
   const roster=await ctx.collection('umbler_crm_members').find({organization_id:org},{projection:{id:1,kind:1,name:1}}).toArray();
   const members=new Map(roster.map(m=>[m.id,{kind:m.kind,name:m.name}]));
   source=await readLines(new UmblerReader(token,gate),org,chatId.slice(org.length+1),job.since,job.until,[chat.label??''],members);
  }finally{await ctx.release('umbler',owner);}
  const {lines,partial}=source;
  if(!lines.some(m=>m.actor==='Cliente'))return commit({empty:true,issue:'Sem texto do cliente disponível para análise.'});
  const body=payload(lines,partial),key=fingerprint(chatId,body,lines);
  const cached=await cases.findOne({fingerprint:key,org,expiresAt:{$gt:new Date()}},{projection:{data:1}});
  if(cached)return commit({result:JSON.parse(protectSecret(cached.data,false)),fingerprint:key,reused:true,partial});
  const result=await paid(body,()=>requestAnalysis(body,lines,signal,options.fetcher));
  return commit({result,partial,fingerprint:key});
 }
 try{
  const claimed=await jobs.findOneAndUpdate(match,{$set:{state:'running'}},{projection:{pending:1}});
  if(!claimed)return false;
  if(claimed.pending)throw new AnalysisError(uncertain,true);
  await processOne();
 }catch(error){
  checkSignal(signal);
  if(!await ctx.renew(lane,owner))return false;
  const provider=error instanceof ProviderReadError,ai=error instanceof AnalysisError;
  const fatal=ai&&error.fatal||provider&&[401,403].includes(error.status);
  const temporary=transientReadError(error)||(ai&&error.retry);
  if(temporary&&job.attempts<2){
   const delay=Math.max(provider?error.retryAfterMs:0,10000*(job.attempts+1));
   await jobs.updateOne(match,{$inc:{attempts:1},$set:{nextAt:new Date(Date.now()+delay),note:'Serviço temporariamente indisponível. Nova tentativa em breve.'}});
  }else if(fatal||!ai&&!provider||temporary||job.total===1&&ai){
   const note=ai?error.message:provider?'Verifique a conexão com a Umbler.':'Processamento interrompido. Tente novamente.';
   await jobs.updateOne(match,{$set:{active:false,state:'error',note},$unset:{ids:''}});
  }else if(await jobs.findOne(match,{projection:{_id:1}})){
   await commit({issue:ai?error.message:'Não foi possível ler esta conversa.'});
  }
 }finally{await ctx.release(lane,owner);}
 return true;
}

export async function runAiLoop(ctx:MongoContext,signal:AbortSignal,report:(message:string)=>void){
 while(!signal.aborted){
  try{if(await runAiOnce(ctx,{signal}))continue;}
  catch{if(!signal.aborted)report('Processamento de análises aguardando recuperação.');}
  if(!signal.aborted)await pause(4500,signal).catch(()=>{});
 }
}
