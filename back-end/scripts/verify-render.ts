// Local production configuration + real Atlas reads, without querying providers.
import {readFile} from 'node:fs/promises';
import {parse} from 'dotenv';
import {buildApp} from '../src/app.js';
import {connectMongo} from '../src/mongo/connection.js';
import {readSecret} from '../src/mongo/secrets.js';
import {authConfig} from '../src/auth.js';
import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import assert from 'node:assert/strict';

async function loginPassword(changed:boolean){
 if(!changed){
  const login=await readFile('local-data/render-login.txt','utf8');
  return login.match(/^Senha: (.+)$/m)?.[1]??'';
 }
 // After a password change, do not read or update the original file. Never echo the new secret.
 if(!process.stdin.isTTY){
  console.error('A senha do master mudou. Execute a verificação em um terminal interativo.');
  throw new Error('Terminal indisponível.');
 }
 const silent=new Writable({write(_chunk,_encoding,done){done();}});
 const input=createInterface({input:process.stdin,output:silent,terminal:true,historySize:0});
 process.stderr.write('Informe a senha atual do master (oculta): ');
 try{return await input.question('');}
 finally{input.close();process.stderr.write('\n');}
}

async function main(){
 Object.assign(process.env,parse(await readFile('.env.render','utf8')));
 process.env.EMBEDDED_WORKER='false';
 const ctx=await connectMongo();
 const app=buildApp({mongo:ctx});
 const originalFetch=globalThis.fetch;let providerRequests=0;
 globalThis.fetch=async()=>{providerRequests++;throw new Error('External HTTP is forbidden during this verification.');};
 try{
  for(const id of ['google-refresh','umbler-token'])assert.ok((await readSecret(ctx,id)).length>0,'Credencial de integração indisponível.');
  assert.equal((await app.inject('/api/v1/leads')).statusCode,401);
  const override=await ctx.collection('auth_master').findOne({_id:authConfig().version},{projection:{_id:1}});
  const password=await loginPassword(!!override);
  const authorized=await app.inject({method:'POST',url:'/api/v1/auth/login',headers:{origin:process.env.APP_ORIGIN},payload:{username:process.env.AUTH_USERNAME,password}});
  assert.equal(authorized.statusCode,200,'Login indisponível.');
  const cookie=String(authorized.headers['set-cookie']).split(';')[0];
  try{
   for(const url of ['/api/ready','/api/v1/status','/api/v1/overview','/api/v1/ads/detail','/api/v1/leads?limit=1','/api/v1/settings/message-storage']){
    const response=await app.inject({url,headers:{cookie}});
    assert.equal(response.statusCode,200,url);
    if(url==='/api/v1/status')assert.equal(response.json().mode,'mongo');
    if(url==='/api/v1/settings/message-storage')assert.equal(response.json().storeContent,false,'A retenção de conteúdo precisa continuar desativada.');
    console.log('OK '+url);
   }
   const period={start:'2026-11-01',end:'2026-11-26'},params=new URLSearchParams(period);
   for(const path of ['/ads/detail','/meta/detail','/funnel','/attendance','/attendance/agents']){
    const response=await app.inject({url:'/api/v1'+path+'?'+params,headers:{cookie}});
    assert.equal(response.statusCode,200,path);
    assert.deepEqual(response.json().period,period,'O período deve ser preservado em '+path);
    console.log('OK período compartilhado '+path);
   }
   assert.equal(providerRequests,0,'Leituras do painel não devem consultar provedores.');
  }finally{await app.inject({method:'POST',url:'/api/v1/auth/logout',headers:{cookie,origin:process.env.APP_ORIGIN},payload:{}});}
  assert.equal((await app.inject({url:'/api/v1/status',headers:{cookie}})).statusCode,401);
  console.log('Configuração do Render validada localmente com Atlas: login, períodos, leituras reais, tokens descriptografados e logout. Sem chamadas aos provedores.');
 }finally{globalThis.fetch=originalFetch;await app.close();await ctx.close();}
}
main().catch(()=>{console.error('Validação Render incompleta. Confira a rede Atlas, a configuração e o login master. Nenhuma credencial foi exibida.');process.exitCode=1;});
