import {can,forbidden} from '../authorization.js';
import {randomUUID} from 'node:crypto';
import type {FastifyInstance} from 'fastify';
import {type AnalysisJob,type AnalysisRow,type HistoryType,type HistoryItem,aiPageSize,emptyStats,filters,historyTypes} from '../../../shared/conversation-ai.js';
import {validPeriod} from '../../../shared/period.js';
import {localDay} from '../../../shared/business-hours.js';
import {aiEnabled,costMicros,monthlyLimit,model} from '../conversation-ai.js';
import {type MongoContext} from './connection.js';
import {dayStart,nextDay,periodBounds} from './attendance-period.js';
import {normalize} from './model.js';
import {digest,viewGeneration} from './datasets.js';
import {protectSecret} from './secrets.js';

// Old installations have TTL indexes. Documents without a date are ignored by Mongo TTL.
// Leave already expired records to the original cleanup process.
export const available=()=>({$or:[{expiresAt:null},{expiresAt:{$gt:new Date()}}]});
const prepared=new WeakMap<MongoContext,Promise<void>>();
export function prepareAi(ctx:MongoContext){
 let ready=prepared.get(ctx);
 if(!ready){
  const now=new Date();
  ready=Promise.all([
   ...['ai_cases','ai_jobs'].map(name=>ctx.collection(name).updateMany({expiresAt:{$gt:now}},{$unset:{expiresAt:''}})),
   ctx.collection('ai_jobs').createIndexes([
    {key:{org:1,scope:1},unique:true,partialFilterExpression:{active:true}},
    {key:{priority:-1,createdAt:1,nextAt:1},partialFilterExpression:{active:true}},
    {key:{org:1,priority:1,active:-1,createdAt:-1}},
    {key:{org:1,createdAt:-1,_id:-1}}
   ]),
   ctx.collection('ai_cases').createIndexes([
    {key:{job:1,pos:1},unique:true},{key:{fingerprint:1,expiresAt:-1}},
    {key:{org:1,chatId:1,job:1}}
   ])
  ]).then(()=>{}).catch(error=>{prepared.delete(ctx);throw error;});
  prepared.set(ctx,ready);
 }
 return ready;
}
export async function aiOrg(ctx:MongoContext){
 const row=await ctx.collection('integration_state').findOne({_id:'organizationId'});
 return typeof row?.value==='string'&&/^[-\w]{1,120}$/.test(row.value)?row.value:null;
}
export const budgetId=(org:string)=>org+':'+localDay(Date.now()).slice(0,7);
export function publicJob(r:any):AnalysisJob{
 return {id:r._id,period:r.period,createdAt:r.createdAt.toISOString(),total:r.total,done:r.done,
  state:r.state,stats:r.stats,note:r.note,cost:r.cost/1e6,executive:r.executive?JSON.parse(protectSecret(r.executive,false)):undefined};
}
const selectionKey=({org,scope,ids}:{org:string;scope:string;ids:string[]})=>digest([org,scope,ids]);
const scopeFields={chatId:{type:'string',pattern:'^[-a-zA-Z0-9_]+:[-a-zA-Z0-9_]+$',maxLength:200},
 start:{type:'string',maxLength:10},end:{type:'string',maxLength:10}};
const scopeSchema={type:'object',additionalProperties:false,properties:scopeFields};
const params={type:'object',required:['id'],properties:{id:{type:'string',pattern:'^[0-9a-f-]{36}$'}}};
const path='/api/v1/ai/analyses';
type Input={chatId?:string;start?:string;end?:string};
async function select(ctx:MongoContext,input:Input){
 const now=new Date(),org=await aiOrg(ctx);
 if(!org)return null;
 const revision=await ctx.collection('data_revisions').findOne({_id:'umbler'});
 if(!revision)return null;
 const chats=ctx.collection('conversations'),generation=viewGeneration(revision,'conversations');
 if(input.chatId){
  if(input.start!==undefined||input.end!==undefined||!input.chatId.startsWith(org+':')||
    !await chats.findOne({generation,id:input.chatId},{projection:{_id:1}}))return null;
  return {org,scope:input.chatId,ids:[input.chatId],since:'1970-01-01T00:00:00.000Z',until:now.toISOString(),period:undefined};
 }
 const period={start:input.start??'',end:input.end??''};
 if(!validPeriod(period)||period.end>localDay(+now))return null;
 const {since,until}=periodBounds(period,now);
 // Select by actual visible activity, including older chats that reopened in this interval.
 const rows=await ctx.collection('messages').aggregate([
  {$match:{generation:viewGeneration(revision,'messages'),at:{$gte:since,$lt:until},private:0}},
  {$group:{_id:'$chat_id',last:{$max:'$at'}}},{$sort:{last:-1,_id:1}}
 ],{maxTimeMS:12000}).toArray();
 const ids=rows.map(r=>String(r._id)).filter(id=>id.startsWith(org+':')&&/^[-\w]+:[-\w]+$/.test(id));
 return {org,scope:period.start+'/'+period.end,ids,since,until,period};
}
const clientQuery={type:'string',maxLength:80};
type HistoryInput={type?:HistoryType;page?:number;from?:string;to?:string;q?:string};
const historySchema={type:'object',additionalProperties:false,properties:{
 type:{type:'string',enum:[...historyTypes]},page:{type:'integer',minimum:0,maximum:100000},
 from:scopeFields.start,to:scopeFields.end,q:clientQuery
}};

async function chatLabels(ctx:MongoContext,ids:string[]){
 const labels=new Map<string,string>();
 if(!ids.length)return labels;
 const revision=await ctx.collection('data_revisions').findOne({_id:'umbler'});
 if(!revision)return labels;
 const chats=await ctx.collection('conversations').find({generation:viewGeneration(revision,'conversations'),id:{$in:ids}},
  {projection:{id:1,label:1}}).toArray();
 for(const c of chats)if(c.label)labels.set(c.id,c.label);
 return labels;
}

// Match against the CRM's current contact index. No extra customer names or phone numbers in AI storage.
async function findChats(ctx:MongoContext,org:string,q:string):Promise<string[]>{
 const revision=await ctx.collection('data_revisions').findOne({_id:'umbler'});
 if(!revision)return [];
 const term=normalize(q).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 const digits=/^[+\d\s().-]+$/.test(q)?q.replace(/\D/g,''):'';
 const ids=await ctx.collection('contacts').distinct('id',{generation:viewGeneration(revision,'contacts'),
  $or:[{search:{$regex:term}},...(digits?[{phone:{$regex:digits.split('').join('[^0-9]*')}}]:[])]},{maxTimeMS:10000});
 if(!ids.length)return [];
 const chats=await ctx.collection('conversations').distinct('id',{generation:viewGeneration(revision,'conversations'),
  contact_id:{$in:ids}},{maxTimeMS:10000});
 return chats.filter(id=>typeof id==='string'&&id.startsWith(org+':'));
}

export function registerAi(app:FastifyInstance,ctx:MongoContext){
 const jobs=ctx.collection('ai_jobs'),cases=ctx.collection('ai_cases');
 // Keep existing reports even on installations where paid analysis has since been switched off.
 app.addHook('onListen',done=>{
  // The CRM's other workers can start immediately. AI routes and the AI worker await the shared preparation.
  void prepareAi(ctx).catch(()=>app.log.error('Falha ao preparar o histórico de IA. A próxima consulta repetirá a preparação.'));
  done();
 });
 app.get<{Querystring:HistoryInput}>('/api/v1/ai/history',{schema:{querystring:historySchema}},async(req,reply)=>{
  const {type:requested='all',page=0,from,to}=req.query,q=req.query.q?.trim();
  const single=can(req,'aiSingle'),period=can(req,'aiPeriod');
  if((requested==='single'&&!single)||(requested==='period'&&!period))return reply.code(403).send(forbidden);
  const type=!single?'period':!period?'single':requested;
  const validDate=(s:string)=>validPeriod({start:s,end:s})&&s<='9999-12-30'&&s>='1900-01-01';
  if((from&&!validDate(from))||(to&&!validDate(to))||(from&&to&&from>to))
   return reply.code(400).send({message:'Confira as datas de criação.'});
  const org=await aiOrg(ctx);
  if(!org)return {items:[],total:0,enabled:false};
  await prepareAi(ctx);
  const chats=q?await findChats(ctx,org,q):null;
  const byClient=chats?.length&&type!=='single'?await cases.distinct('job',{org,chatId:{$in:chats},...available()},{maxTimeMS:10000}):[];
  const query={org,...available(),...(type==='all'?{}:{priority:type==='period'?0:1}),
   ...(from||to?{createdAt:{...(from?{$gte:new Date(dayStart(from))}:{}),...(to?{$lt:new Date(dayStart(nextDay(to)))}:{})}}:{}),
   ...(chats?{$and:[{$or:[{scope:{$in:chats}},{_id:{$in:byClient}}]}]}:{})};
  const [total,records]=await Promise.all([
   jobs.countDocuments(query,{maxTimeMS:10000}),
   jobs.find(query,{projection:{ids:0,executive:0}}).sort({createdAt:-1,_id:-1}).skip(page*aiPageSize).limit(aiPageSize).maxTimeMS(10000).toArray()
  ]);
  const labels=await chatLabels(ctx,records.filter(r=>!r.period).map(r=>r.scope));
  const items:HistoryItem[]=records.map(r=>({job:publicJob(r),label:r.period?undefined:labels.get(r.scope)??'Atendimento individual'}));
  return {items,total,enabled:aiEnabled()};
 });
 app.get<{Querystring:Input}>(path,{schema:{querystring:scopeSchema}},async(req,reply)=>{
  if(!can(req,req.query.chatId?'aiSingleCreate':'aiPeriodCreate'))return reply.code(403).send(forbidden);
  const found=await select(ctx,req.query);
  if(!found)return reply.code(400).send({message:'Verifique a conversa ou o período selecionado.'});
  const {org,scope,ids,period}=found;
  const query=period?{priority:0}:{scope};
  const [history,usage]=await Promise.all([
   jobs.find({org,...query,...available()},{projection:{ids:0,executive:0}}).sort({active:-1,createdAt:-1}).limit(10).toArray(),
   ctx.collection('ai_usage').findOne({_id:budgetId(org)})
  ]);
  return {enabled:aiEnabled(),selection:selectionKey(found),count:ids.length,estimate:(ids.length*costMicros(4000,800)+(period&&ids.length>1?costMicros(750,250):0))/1e6,monthlyLimit:monthlyLimit(),
   spent:(usage?.micros??0)/1e6,recent:history.map(publicJob)};
 });
 app.post<{Body:Input&{count:number;confirmed:boolean;selection:string}}>(path,{config:{rateLimit:{max:12,timeWindow:'1 minute'}},
  schema:{body:{...scopeSchema,required:['count','confirmed','selection'],properties:{...scopeFields,selection:{type:'string',pattern:'^[a-f0-9]{64}$'},count:{type:'integer',minimum:1},confirmed:{const:true}}}}},async(req,reply)=>{
  if(!can(req,req.body.chatId?'aiSingleCreate':'aiPeriodCreate'))return reply.code(403).send(forbidden);
  if(!aiEnabled())return reply.code(409).send({message:'A integração com a DeepSeek está desativada.'});
  const found=await select(ctx,req.body);
  if(!found||found.ids.length!==req.body.count||selectionKey(found)!==req.body.selection)return reply.code(409).send({message:'A seleção mudou. Confira os dados atualizados e tente novamente.'});
  await prepareAi(ctx);
  const {org,scope,ids,period}=found,createdAt=new Date();
  const job={...found,_id:randomUUID(),state:'queued',active:true,createdAt,
   requestedBy:req.username??'local',model,priority:period?0:1,stats:emptyStats(),total:ids.length,done:0,cost:0,note:'',attempts:0,nextAt:createdAt};
  try{await jobs.insertOne(job);}
  catch(e){
   if((e as any).code!==11000)throw e;
   const running=await jobs.findOne({org,scope,active:true});
   if(running)return publicJob(running);
   return reply.code(409).send({message:'Tente abrir a análise novamente.'});
  }
  return reply.code(202).send(publicJob(job));
 });
 app.get<{Params:{id:string};Querystring:{page?:number;filter?:string;q?:string}}>(path+'/:id',{schema:{params,querystring:{type:'object',
  properties:{q:clientQuery,page:{type:'integer',minimum:0,maximum:100000},filter:{type:'string',enum:[...filters]}}}}},async(req,reply)=>{
  const org=await aiOrg(ctx);
  const job=org&&await jobs.findOne({_id:req.params.id,org,...available()},{projection:{ids:0}});
  if(!org||!job)return reply.code(404).send({message:'Análise indisponível.'});
  if(!can(req,job.period?'aiPeriod':'aiSingle'))return reply.code(403).send(forbidden);
  const {filter='all',page=0}=req.query;
  const q=job.period?req.query.q?.trim():'';
  const chatIds=q?await findChats(ctx,org,q):null;
  // A name search initially includes failed cases. Selecting a metric narrows the same search.
  const includeIssues=chatIds&&req.query.filter===undefined;
  const query={org,job:job._id,...available(),pos:{$lt:job.done},...(chatIds?{chatId:{$in:chatIds}}:{}),
   ...(filter==='all'?(job.period&&!includeIssues?{issues:false}:{}):{[filter]:true})};
  // commit() updates counters and rows in one transaction. Avoid a second scan on each poll.
  const matches=chatIds?await cases.countDocuments(query,{maxTimeMS:10000}):filter==='all'?(job.period?job.stats.analyzed:job.done):
   filter==='issues'?job.stats.failed+job.stats.empty:job.stats[filter];
  const rows=matches?await cases.find(query).sort({pos:1}).skip(page*aiPageSize).limit(aiPageSize).toArray():[];
  const contacts=await chatLabels(ctx,rows.map(r=>r.chatId));
  const items:AnalysisRow[]=rows.map(r=>({numberInJob:r.pos+1,chatId:r.chatId,label:contacts.get(r.chatId)??'Conversa '+(r.pos+1),
   partial:r.partial,issue:r.issue,result:r.data?JSON.parse(protectSecret(r.data,false)):undefined}));
  return {job:publicJob(job),items,matches,enabled:aiEnabled()};
 });
 app.post<{Params:{id:string}}>(path+'/:id/cancel',{schema:{params}},async(req,reply)=>{
  const org=await aiOrg(ctx);
  const scope=can(req,'aiSingleCreate')?(can(req,'aiPeriodCreate')?{}:{priority:1}):{priority:0};
  const job=org&&await jobs.findOneAndUpdate({_id:req.params.id,org,active:true,...scope},{$set:{active:false,state:'cancelled',note:'Processamento interrompido.'},$unset:{ids:''}},{returnDocument:'after'});
  if(!job)return reply.code(409).send({message:'A análise já terminou.'});
  return publicJob(job);
 });
}
