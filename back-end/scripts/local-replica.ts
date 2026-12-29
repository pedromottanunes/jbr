// Local integration test. Never loads dotenv, accepts a URI or contacts a provider.
// Uses a throwaway one-node replica set so transactions and indexes are real.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {basename,dirname,join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {MongoClient} from 'mongodb';
import {MongoContext} from '../src/mongo/connection.js';

export async function localReplica(test:(ctx:MongoContext)=>Promise<void>){
 const server=createServer();
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const address=server.address();assert(address&&typeof address!=='string');
 const host='127.0.0.1:'+address.port;
 server.close();await once(server,'close');
 const root=await realpath(tmpdir());
 const dir=await mkdtemp(join(root,'jbr-test-'));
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
  await test(new MongoContext(client,'test_jbr'));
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
  assert(dirname(resolved)===root&&/^jbr-test-[a-zA-Z0-9]+$/.test(basename(resolved)));
  await rm(resolved,{recursive:true,maxRetries:5,retryDelay:300});
 }
}
