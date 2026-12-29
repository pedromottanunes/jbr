import {it,expect,vi,afterEach} from 'vitest';
import {emptyStats} from '../../shared/conversation-ai.js';
import {aiEnabled,costMicros,fingerprint,mask,parseAssessment,payload,readLines,recordAssessment,requestAnalysis,summaryPayload,type Line} from './conversation-ai.js';

const at='2026-12-12T03:00:00.000Z',end='2026-12-13T03:00:00.000Z';
const lead:Line={at,actor:'Cliente',text:'Posso pagar em duas vezes?'};
const answer:Line={at:'2026-12-12T03:01:00.000Z',actor:'Equipe',text:'Podemos conferir as condições.'};
const sample={summary:'Cliente pediu parcelamento.',service:'Sem evidência',interest:'Alto',stage:'Proposta',
 objection:'Pagamento',reason:'Sem evidência',improvement:'Confirmar condições.',recovery:'Médio',
 suggestion:'Vamos conferir as opções?',checks:[true,true,false,null,true],evidence:[2,1]};
afterEach(()=>vi.unstubAllEnvs());
it('requires the backend flags and a key, without exposing a credential',()=>{
 vi.stubEnv('INTEGRATIONS_ENABLED','true');vi.stubEnv('AI_ANALYSIS_ENABLED','false');vi.stubEnv('DEEPSEEK_API_KEY','test-secret');
 expect(aiEnabled()).toBe(false);
 vi.stubEnv('AI_ANALYSIS_ENABLED','true');expect(aiEnabled()).toBe(true);
 vi.stubEnv('DEEPSEEK_API_KEY',' ');expect(aiEnabled()).toBe(false);
 vi.stubEnv('DEEPSEEK_API_KEY','test-secret');vi.stubEnv('INTEGRATIONS_ENABLED','false');expect(aiEnabled()).toBe(false);
});
it('selects the period by timestamp, strips private notes, media and contact fields, and sorts/de-duplicates messages',async()=>{
 const m={id:'id-one',source:'Contact',eventAtUTC:at,_t:'MessageModel',messageType:'Text',content:'Maria CPF 123.456.789-00 11987654321 mail@example.org',
  quotedMessage:{content:'PRIVATE_QUOTE'},attachments:[{url:'ATTACHMENT'}]};
 const hidden=['Bot','Member','Contact'].map((source,i)=>({...m,id:'p'+i,source,isPrivate:true,content:'PRIVATE_NOTE'}));
 const read=vi.fn(async()=>({messages:[...hidden,{...m,id:'deleted',messageState:'Deleted',content:'DELETED'},
  {...m,id:'media',messageType:'Audio',content:'PRIVATE_AUDIO'},{...m,id:'late',eventAtUTC:end,content:'LATE'},
  {...m,id:'early',eventAtUTC:'2026-12-12T02:59:59.999Z',content:'EARLY'},
  {...m,id:'team',eventAtUTC:answer.at,source:'Member',content:'Equipe',sentByOrganizationMember:{id:'STAFF_ID'}},m,m]}));
 const result=await readLines({read},'org','chat',at,end,['Maria'],new Map([
  ['STAFF_ID',{kind:'OrganizationHumanAgentReferenceModel',name:'Amanda'}]
 ]));
 expect(result.partial).toBe(true);
 expect(result.lines.map(l=>l.actor)).toEqual(['Cliente','Equipe']);
 expect(read).toHaveBeenCalledWith('/v1/chats/chat/relative-messages/',expect.objectContaining({FromEventUTC:end,organizationId:'org'}));
 const body=payload(result.lines,true);
 expect(body).not.toMatch(/PRIVATE_|id-one|Maria|11987654321|123\.456|example\.org|STAFF_ID|DELETED|ATTACHMENT|EARLY|LATE/);
 expect(mask('carro ABC1D23 https://test.invalid/cpf')).not.toMatch(/ABC1D23|test.invalid/);
});
it('rejects missing date bounds and data from another chat before preparing a prompt',async()=>{
 const read=vi.fn(async()=>({messages:[{id:'1',chat:{id:'other'},source:'Contact',_t:'MessageModel',eventAtUTC:at,messageType:'Text',content:'privado'}]}));
 for(const [start,stop] of [['',end],[at,''],[end,at],[at,at]]){
  await expect(readLines({read},'org','chat',start,stop,[])).rejects.toMatchObject({fatal:true});
 }
 expect(read).not.toHaveBeenCalled();
 await expect(readLines({read},'org','chat',at,end,[])).rejects.toThrow('outra conversa');
});
it('masks names across messages and withholds scores for unconfirmed staff and automation',async()=>{
 const msg={id:'1',source:'Contact',eventAtUTC:at,_t:'MessageModel',messageType:'Text',content:'Me chamo José quero renovar o RNTRC com Fabiana'};
 const read=async()=>({messages:[msg,{...msg,id:'2',eventAtUTC:answer.at,source:'Member',sentByOrganizationMember:{id:'1',name:'Fabiana'},content:'Olá'},
  {...msg,id:'3',eventAtUTC:'2026-12-12T04:00:00.000Z',source:'Member',scheduledMessage:true,content:'Retorno automático'}]});
 const {lines}=await readLines({read},'org','chat',at,end,[]);
 expect(lines.map(l=>l.actor)).toEqual(['Cliente','Origem não confirmada','Automação']);
 expect(lines[0].text).toContain('renovar o RNTRC');
 expect(payload(lines,false)).not.toMatch(/Fabiana|José/);
 expect(parseAssessment(JSON.stringify(sample),lines).score).toBeNull();
});
it('stops on the first message beyond the character budget instead of skipping to older pages',async()=>{
 const read=vi.fn(async()=>({messages:Array.from({length:250},(_,i)=>({id:String(i),source:'Contact',eventAtUTC:answer.at,_t:'MessageModel',messageType:'Text',content:'oi '.repeat(800)}))}));
 const {partial,lines}=await readLines({read},'org','chat',at,end,[]);
 expect(lines.length).toBe(10);expect(partial).toBe(true);expect(read).toHaveBeenCalledTimes(1);
});
it('marks short provider coverage and stalled pagination as partial',async()=>{
 const msg={id:'one',source:'Contact',eventAtUTC:at,_t:'MessageModel',messageType:'Text',content:'ajuda'};
 const read=vi.fn(async()=>({messages:Array(250).fill(msg)}));
 const {partial,lines}=await readLines({read},'org','chat',at,end,[]);
 expect(read).toHaveBeenCalledTimes(2);expect(partial).toBe(true);expect(lines).toHaveLength(1);
});
it('validates real evidence indexes and computes the score only from observable criteria',()=>{
 const data=parseAssessment(JSON.stringify(sample),[lead,answer]);
 expect(data.score).toBe(7.5);
 expect(data.evidence).toEqual([lead,answer]);
 expect(parseAssessment(JSON.stringify({...sample,evidence:[1]}),[lead]).score).toBeNull();
 for(const invalid of [{evidence:[0]},{evidence:[3]},{evidence:[]},{checks:[true]},{stage:'Venda'},{suggestion:123}]){
  expect(()=>parseAssessment(JSON.stringify({...sample,...invalid}),[lead,answer])).toThrow();
 }
 expect(()=>parseAssessment('   ',[lead])).toThrow();
 const stats=emptyStats();recordAssessment(stats,data,true,true);
 expect(stats).toMatchObject({analyzed:1,scored:1,high:1,partial:1,reused:1,proposals:1,gaps:[0,0,1,0,0]});
 expect(summaryPayload(stats)).not.toContain(lead.text);
 expect(summaryPayload(stats)).not.toContain(sample.summary);
});
it('uses a fixed endpoint, JSON mode, conservative estimates and message-sensitive cache identity',async()=>{
 vi.stubEnv('DEEPSEEK_API_KEY','test-secret');
 const lines=[lead,answer],body=payload(lines,false);
 const call=vi.fn(async(_url:unknown,_init?:RequestInit)=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(sample)}}],usage:{prompt_tokens:4000,completion_tokens:800}}));
 const result=await requestAnalysis(body,lines,new AbortController().signal,call);
 expect(call.mock.calls[0][0]).toBe('https://api.deepseek.com/chat/completions');
 expect(JSON.parse(body)).toMatchObject({response_format:{type:'json_object'},thinking:{type:'disabled'}});
 expect(body).not.toContain('test-secret');
 const {messages}=JSON.parse(body);
 expect(messages[0].role).toBe('system');
 expect(messages[0].content).toContain('Fechamento confirmado exige confirmação explícita');
 expect(messages[0].content).toContain('Se o cliente recusar contato');
 expect(messages[0].content).not.toContain(lead.text);
 expect(messages[1].role).toBe('user');
 expect(JSON.parse(messages[1].content).messages).toEqual([{id:1,actor:'Cliente',text:lead.text},{id:2,actor:'Equipe',text:answer.text}]);
 expect(result.cost).toBe(costMicros(4000,800));expect(result.cost).toBe(2160);
 const id=fingerprint('org:1',body,lines);
 expect(id).not.toEqual(fingerprint('other:1',body,lines));
 expect(id).not.toEqual(fingerprint('org:1',payload(lines,true),lines));
 expect(id).not.toEqual(fingerprint('org:1',body,[{...lead,at:end},answer]));
 const send=(res:Response)=>requestAnalysis(body,lines,new AbortController().signal,async()=>res);
 await expect(send(new Response('test-secret',{status:403}))).rejects.toMatchObject({fatal:true,charge:0});
 await expect(send(new Response(null,{status:429}))).rejects.toMatchObject({retry:true,charge:0});
 await expect(send(new Response(null,{status:502}))).rejects.toMatchObject({retry:false,fatal:true,charge:null});
 await expect(send(Response.json({choices:[{finish_reason:'stop',message:{content:'{}'}}],usage:{prompt_tokens:4000,completion_tokens:800}}))).rejects.toMatchObject({charge:2160});
});
