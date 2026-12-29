import {createHash, randomBytes, scrypt, timingSafeEqual} from 'node:crypto';
import cookie from '@fastify/cookie';
import type {FastifyInstance} from 'fastify';
import {permissionKeys,validPermissions,type Access,type LoginUser,type Permission} from '../../shared/access.js';
import {forbidden,routeAllowed} from './authorization.js';
import type {MongoContext} from './mongo/connection.js';

const cookieName='__Host-jbr_session';
const sessionSeconds=12*60*60;
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const derive=(password:string,salt:string)=>new Promise<Buffer>((resolve,reject)=>{
 scrypt(password,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024},(error,key)=>error?reject(error):resolve(key));
});
export async function hashPassword(password:string){
 if(!password)throw new Error('Informe uma senha.');
 const salt=randomBytes(16).toString('hex');
 return `scrypt:${salt}:${(await derive(password,salt)).toString('hex')}`;
}
export async function verifyPassword(password:string,encoded:string){
 if(!/^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/.test(encoded)||!password)return false;
 const [,salt,expected]=encoded.split(':');
 return timingSafeEqual(await derive(password,salt),Buffer.from(expected,'hex'));
}
const userId=(username:string)=>digest(username.normalize('NFKC').trim().toLowerCase());
const publicUser=(row:any):LoginUser=>({id:row._id,username:row.username,active:row.active,permissions:row.permissions,revision:row.revision});
type Identity=Access&{username:string;revision?:number};

function registerUsers(app:FastifyInstance,ctx:MongoContext,master:string){
 const users=ctx.collection('auth_users'),reserved=userId(master);
 const path='/api/v1/users';
 const fields={password:{type:'string'},active:{type:'boolean'},
  permissions:{type:'array',items:{type:'string',enum:permissionKeys},uniqueItems:true,maxItems:permissionKeys.length}};
 type Fields={password?:string;active:boolean;permissions:Permission[]};
 app.get(path,async()=>{
  const rows=await users.find({_id:{$ne:reserved}},{projection:{passwordHash:0}}).sort({username:1}).toArray();
  return {master,users:rows.map(publicUser)};
 });
 app.post<{Body:Fields&{username:string;password:string}}>(path,{schema:{body:{
  type:'object',additionalProperties:false,required:['username','password','active','permissions'],
  properties:{...fields,username:{type:'string'}}
 }}},async(req,reply)=>{
  const {active,permissions,password}=req.body,username=req.body.username.trim(),_id=userId(username);
  if(!username||/[\r\n]/.test(username)||!password)return reply.code(400).send({message:'Preencha o login e a senha.'});
  if(!validPermissions(permissions))return reply.code(400).send({message:'Confira as permissões relacionadas.'});
  const conflict={message:'Este login já está em uso.'};
  if(_id===reserved)return reply.code(409).send(conflict);
  const row={_id,username,permissions,active,revision:1,passwordHash:await hashPassword(password),createdAt:new Date()};
  try{await users.insertOne(row);}
  catch(error){if((error as {code?:number}).code===11000)return reply.code(409).send(conflict);throw error;}
  return reply.code(201).send(publicUser(row));
 });
 app.put<{Params:{id:string};Body:Fields&{revision:number}}>(path+'/:id',{schema:{
  params:{type:'object',required:['id'],properties:{id:{type:'string',pattern:'^[a-f0-9]{64}$'}}},
  body:{type:'object',additionalProperties:false,required:['revision','active','permissions'],
   properties:{...fields,revision:{type:'integer',minimum:1}}}
 }},async(req,reply)=>{
  const {active,permissions,password,revision}=req.body;
  if(req.params.id===reserved)return reply.code(403).send(forbidden);
  if(!validPermissions(permissions))return reply.code(400).send({message:'Confira as permissões relacionadas.'});
  const change={active,permissions,updatedAt:new Date(),...(password?{passwordHash:await hashPassword(password)}:{})};
  // An old form cannot overwrite a newer edit. Changing revision also revokes all previous sessions.
  const row=await users.findOneAndUpdate({_id:req.params.id,revision},{$set:change,$inc:{revision:1}},{returnDocument:'after',projection:{passwordHash:0}});
  if(!row)return reply.code(409).send({message:'Este usuário mudou. Feche e abra a edição novamente.'});
  return publicUser(row);
 });
}

export function authConfig(){
 const username=process.env.AUTH_USERNAME??'',passwordHash=process.env.AUTH_PASSWORD_HASH??'';
 if(!/^[a-zA-Z0-9_.@-]{3,80}$/.test(username)||!/^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/.test(passwordHash))throw new Error('Configure AUTH_USERNAME e AUTH_PASSWORD_HASH para acessar os dados reais no servidor.');
 let origin:URL;
 try{origin=new URL(process.env.APP_ORIGIN??'');}catch{throw new Error('Configure APP_ORIGIN com a URL HTTPS do CRM.');}
 if(origin.protocol!=='https:'||origin.origin!==process.env.APP_ORIGIN)throw new Error('APP_ORIGIN deve ser a origem HTTPS do CRM, sem caminho ou barra final.');
 return {username,passwordHash,origin:origin.origin,version:digest(username+'\n'+passwordHash)};
}
export async function registerAuth(app:FastifyInstance,ctx:MongoContext,config:ReturnType<typeof authConfig>){
 await app.register(cookie);
 app.decorateRequest('username','');
 app.decorateRequest('access');
 const sessions=ctx.collection('auth_sessions'),users=ctx.collection('auth_users');
 const master:Identity={username:config.username,master:true,permissions:[]};
 const reserved=userId(config.username);
 // A previous, single-login server must never accept a delegated session during a rollback.
 const delegatedVersion=digest('delegated:'+config.version);
 await sessions.createIndex({expiresAt:1},{expireAfterSeconds:0,name:'session_expiry'});
 const options={path:'/',httpOnly:true,secure:true,sameSite:'lax' as const};
 const session=async(token:string|undefined):Promise<Identity|null>=>{
  if(!token||!/^[a-f0-9]{64}$/.test(token))return null;
  const row=await sessions.findOne({_id:digest(token),expiresAt:{$gt:new Date()}},
   {projection:{credentialVersion:1,username:1,userId:1,userRevision:1},maxTimeMS:5000});
  if(!row)return null;
  // Existing sessions for the configured login predate userId.
  if(row.userId===undefined)return row.credentialVersion===config.version&&row.username===config.username?master:null;
  if(row.credentialVersion!==delegatedVersion||row.userId===reserved||!Number.isInteger(row.userRevision))return null;
  const user=await users.findOne({_id:row.userId,revision:row.userRevision,active:true},
   {projection:{username:1,permissions:1,revision:1},maxTimeMS:5000});
  if(!user||user.username!==row.username||!validPermissions(user.permissions))return null;
  return {username:user.username,master:false,permissions:user.permissions,revision:user.revision};
 };
 app.addHook('onRequest',async(req,reply)=>{
  const origin=req.headers.origin;
  if((origin&&origin!==config.origin)||(!['GET','HEAD','OPTIONS'].includes(req.method)&&origin!==config.origin))return reply.code(403).send({message:'Origem da solicitação inválida.'});
  const route=req.routeOptions.url;
  if(route==='/api/ready'||route==='/api/v1/auth/session'||route==='/api/v1/auth/login')return;
  const current=await session(req.cookies[cookieName]);
  if(!current)return reply.code(401).send({message:'Entre no CRM para continuar.'});
  req.username=current.username;
  req.access=current;
  if(!routeAllowed(current,req.method,route))return reply.code(403).send(forbidden);
 });
 app.get('/api/v1/auth/session',async(req)=>{
  const current=await session(req.cookies[cookieName]);
  return {required:true,authenticated:!!current,...current};
 });
 const loginAttempts=app.createRateLimit({max:5,timeWindow:'1 minute',keyGenerator:req=>userId((req.body as {username:string}).username)});
 app.post<{Body:{username:string;password:string}}>('/api/v1/auth/login',{
  // Bound scrypt work globally and throttle each login across IPs and spelling variants.
  config:{rateLimit:{max:25,timeWindow:'1 minute',keyGenerator:()=> 'crm-login'}},
  schema:{body:{type:'object',required:['username','password'],additionalProperties:false,properties:{username:{type:'string'},password:{type:'string'}}}}
 },async(req,reply)=>{
  const limit=await loginAttempts(req);
  if(!limit.isAllowed&&limit.isExceeded)return reply.header('Retry-After',limit.ttlInSeconds).code(429).send({message:'Aguarde para tentar novamente.'});
  const id=userId(req.body.username);
  const user=id===reserved?null:await users.findOne({_id:id},{maxTimeMS:5000});
  const valid=await verifyPassword(req.body.password,user?.passwordHash??config.passwordHash);
  const current:Identity|null=id===reserved?master:user?.active&&user.passwordHash&&validPermissions(user.permissions)
   ?{username:user.username,master:false,permissions:user.permissions,revision:user.revision}:null;
  if(!valid||!current)return reply.code(401).send({message:'Usuário ou senha incorretos.'});
  const old=req.cookies[cookieName];
  if(old&&/^[a-f0-9]{64}$/.test(old))await sessions.deleteOne({_id:digest(old)});
  const token=randomBytes(32).toString('hex');
  await sessions.insertOne({_id:digest(token),username:current.username,
   ...(current.master?{credentialVersion:config.version}:{credentialVersion:delegatedVersion,userId:id,userRevision:current.revision}),
   expiresAt:new Date(Date.now()+sessionSeconds*1000)});
  reply.setCookie(cookieName,token,{...options,maxAge:sessionSeconds});
  return {required:true,authenticated:true,...current};
 });
 registerUsers(app,ctx,config.username);
 app.post('/api/v1/auth/logout',async(req,reply)=>{
  const token=req.cookies[cookieName];
  if(token)await sessions.deleteOne({_id:digest(token)});
  reply.clearCookie(cookieName,options);
  return {ok:true};
 });
}
