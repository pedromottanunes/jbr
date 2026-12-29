import {randomUUID} from 'node:crypto';
import {describe,expect,it,vi} from 'vitest';
import {emptyPlan,localMinute,nextSlot,type BudgetCampaign,type Command,type Plan,type RequestCommand,type RuleInput} from '../../../shared/budget-rules.js';
import {ProviderReadError,ReadGate} from '../integrations/read-transport.js';
import {GoogleBudgets} from '../integrations/google-budgets.js';
import {commandPlan,validateEnvelope} from './budget-rule-commands.js';
import {commitBudget,executeDue} from './budget-rules.js';
import type {MongoContext} from './connection.js';

const account='1234567890';
const inventory:BudgetCampaign[]=[{id:'12',budgetId:'99',name:'Fretes',cents:10000,status:'PAUSED'}];
const target={id:'12',budgetId:'99'};
const input:RuleInput={name:'Segunda',frequency:'weekly',days:[1],monthDay:1,targets:[target],cents:15000,time:'00:00',start:'2026-12-28',end:null};
const request=(cmd:Command,revision=0):RequestCommand=>({...cmd,confirmed:true,accountId:account,revision,requestId:randomUUID()});
function apply(cmd:Command,plan=emptyPlan(account),campaigns=inventory){
 const envelope=request(cmd,plan.revision);
 const now='2026-12-27T23:59';
 if((cmd.op==='save'||cmd.op==='toggle')&&cmd.activate){
  const rule=cmd.op==='save'?cmd.rule:plan.rules.find(r=>r.id===cmd.id)!;
  envelope.reviewedNext=nextSlot(rule,now)??'';
 }
 return commandPlan(plan,envelope,campaigns,'pedro',now,'2026-12-28T02:59:00Z');
}
const save:Command={op:'save',rule:input,activate:true};
const manual:Command={op:'manual',targets:[{...target,before:10000}],cents:12000};
describe('comandos de orçamento',()=>{
 it('salva pausada, edita, ativa, pausa e exclui sem emitir ajuste imediato',()=>{
  const draft=apply({...save,activate:false});
  const id=draft.plan.rules[0].id;
  expect(draft.plan.rules[0].next).toBeNull();
  const edited=apply({...save,rule:{...input,cents:1000},id,activate:false},draft.plan);
  const live=apply({op:'toggle',id,activate:true},edited.plan);
  expect(live.plan.rules).toMatchObject([{id,active:true,next:'2026-12-28T00:00',cents:1000,updatedBy:'pedro'}]);
  expect(live.event.changes).toEqual([]);
  const off=apply({op:'toggle',id,activate:false},live.plan,[]);
  expect(off.plan.rules[0].active).toBe(false);
  expect(apply({op:'delete',id},off.plan,[]).plan.rules).toEqual([]);
 });
 it('rejeita conflito ativo, excesso, dados divergentes e datas inválidas',()=>{
  const live=apply(save);
  expect(()=>apply(save,live.plan)).toThrow(/Conflito/);
  expect(()=>apply({op:'limit',cents:1000},live.plan)).toThrow(/limite/);
  for(const extra of [{cents:50001},{cents:0},{cents:0.1},{time:'24:30'},{days:[]},{days:[7]},
   {end:'2027-02-29'},{frequency:'holiday'},{targets:[target,target]},{targets:[]},{provider:'meta'}]){
   expect(()=>apply({...save,rule:{...input,...extra} as RuleInput})).toThrow();
  }
  for(const invalid of [{confirmed:false},{requestId:'x'},{accountId:'1234567891'},{actor:'Outro'},{op:'status'}]){
   expect(()=>validateEnvelope({...request(save),...invalid} as RequestCommand,account)).toThrow();
  }
  expect(()=>commandPlan(emptyPlan(account),{...request(save,3),reviewedNext:'2026-12-28T00:00'},inventory,'','','')).toThrow(/atualizada/);
 });
 it('exige que o horário conferido na tela continue válido quando o Google responder',()=>{
  const cmd={...request(save),reviewedNext:'2026-12-28T00:00'};
  expect(()=>commandPlan(emptyPlan(account),cmd,inventory,'admin','2026-12-28T00:01','')).toThrow(/horário revisado/);
  expect(()=>validateEnvelope(request(save),account)).toThrow(/próxima execução/);
  const live=apply(save);
  expect(()=>commandPlan(live.plan,request(manual),inventory,'admin','2026-12-28T00:01','')).toThrow(/execução pendente/);
 });
 it('confere o valor atual, conta, vínculo e limite antes de registrar o ajuste manual',()=>{
  expect(apply(manual).event.changes).toMatchObject([{id:'12',budgetId:'99',before:10000,after:12000}]);
  for(const changes of [{cents:9500},{budgetId:'42'},{blocked:'compartilhado'}]){
   expect(()=>apply(manual,emptyPlan(account),[{...inventory[0],...changes}])).toThrow();
  }
  expect(()=>apply({...manual,cents:50001})).toThrow(/limite/);
  expect(()=>apply({...manual,cents:10000})).toThrow(/já está/);
 });
 it('preserva o retorno de uma exceção em andamento',()=>{
  const {plan}=apply({...save,rule:{...input,frequency:'holiday',end:input.start}});
  const id=plan.rules[0].id;
  plan.restores.push({...target,at:'2026-12-29T00:00',cents:10000,expected:15000,ruleId:id,name:input.name});
  expect(()=>apply({op:'delete',id},plan)).toThrow(/retorno/);
  expect(()=>apply(manual,plan)).toThrow(/exceção/);
  expect(()=>apply({...save,rule:{...input,frequency:'holiday',end:input.start}},plan)).toThrow(/exceç|Conflito/);
 });
});

function stub(initial:Plan=emptyPlan(account)){
 let stored=initial;
 const audits=new Map<string,string>();
 const cancelled=vi.fn();
 const db={
  transaction:async(fn:(session:unknown)=>Promise<void>)=>fn({}),
  collection:(name:string)=>({
   findOne:async()=>name==='google_budget_plans'?structuredClone(stored):null,
   replaceOne:async({revision}:{revision:number},updated:Plan)=>{
    if(revision!==stored.revision)return {matchedCount:0};
    stored=structuredClone(updated);return {matchedCount:1};
   },
   insertOne:async(row:{id:string;outcome:string})=>{
    expect(name).toBe('google_budget_events');
    if(audits.has(row.id))throw {code:11000};
    audits.set(row.id,row.outcome);
   },
   updateOne:async({_id}:{_id:string},{$set,$pull}:{$set:{outcome:string};$pull?:unknown})=>{
    if(name==='google_budget_plans'){cancelled($pull);return {matchedCount:1};}
    expect(audits.get(_id)).toBe('pending');
    audits.set(_id,$set.outcome);
    return {matchedCount:1};
   }
  })
 } as unknown as MongoContext;
 const google={
  inventory:vi.fn(async()=>({accountId:account,campaigns:inventory,checkedAt:''})),
  updateAmounts:vi.fn(async()=>{expect([...audits.values()].at(-1)).toBe('pending');})
 };
 return {db,google,audits,cancelled};
}
describe('reserva e confirmação',()=>{
 it('envia uma vez após a reserva e exige releitura do valor antes de confirmar',async()=>{
  const {db,google,audits}=stub();
  const {plan,event}=apply(manual);
  google.inventory.mockResolvedValue({accountId:account,checkedAt:'',campaigns:[{...inventory[0],cents:12000}]});
  const result=await commitBudget(db,plan,event,google);
  expect(result.outcome).toBe('confirmed');
  expect(audits.get(event.id)).toBe('confirmed');
  await expect(commitBudget(db,plan,{...event},google)).rejects.toThrow(/atualize/i);
  expect(google.updateAmounts).toHaveBeenCalledExactlyOnceWith(account,event.changes,false);
  expect(google.inventory).toHaveBeenCalledTimes(1);
 });
 it('informa resultado parcial se uma regra independente foi bloqueada no mesmo horário',async()=>{
  const {db,google}=stub();
  const {plan,event}=apply(manual);
  event.message='Outra regra foi ignorada por vínculo inválido.';
  google.inventory.mockResolvedValue({accountId:account,checkedAt:'',campaigns:[{...inventory[0],cents:12000}]});
  expect((await commitBudget(db,plan,event,google)).outcome).toBe('partial');
 });
 it('não repete escritas ambíguas ou recusadas, nem expõe o erro do provedor',async()=>{
  for(const [error,outcome] of [[new Error('segredo'),'unknown'],[new ProviderReadError(400,'segredo'),'failed'],[null,'unknown']] as const){
   const {db,google}=stub();
   const {plan,event}=apply(manual);
   if(error)google.updateAmounts.mockRejectedValue(error);
   const result=await commitBudget(db,plan,event,google);
   expect(result.outcome).toBe(outcome);
   expect(result.message).not.toContain('segredo');
   expect(google.updateAmounts).toHaveBeenCalledTimes(1);
  }
 });
 it('descarta o retorno apenas da exceção recusada pelo Google',async()=>{
  const {db,google,cancelled}=stub();
  const {plan,event}=apply(manual);
  const at='2027-01-01T00:00';
  plan.restores.push({...target,at,ruleId:'feriado',name:'Feriado',cents:10000,expected:12000},
   {id:'22',budgetId:'33',at,ruleId:'feriado',name:'Feriado',cents:20000,expected:12000});
  google.updateAmounts.mockRejectedValue(new ProviderReadError(400,'inválido'));
  expect((await commitBudget(db,plan,event,google)).outcome).toBe('failed');
  expect(cancelled).toHaveBeenCalledExactlyOnceWith({restores:{id:{$in:['12']},ruleId:{$in:['feriado']}}});
 });
 it('só consome a ocorrência após ler a conta, sem duplicar a execução no segundo ciclo',async()=>{
  const {plan}=apply(save);
  const day=localMinute().slice(0,10);
  Object.assign(plan.rules[0],{next:day+'T00:00',frequency:'daily',start:day});
  const {db,google}=stub(plan);
  google.inventory.mockRejectedValueOnce(new Error('Sem conexão'));
  await expect(executeDue(db,account,google)).rejects.toThrow();
  expect(google.updateAmounts).not.toHaveBeenCalled();
  const result=await executeDue(db,account,google);
  expect(result?.actor).toBe('Agendador');
  expect(await executeDue(db,account,google)).toBeUndefined();
  expect(google.updateAmounts).toHaveBeenCalledTimes(1);
 });
});
describe('Google Ads com transporte simulado',()=>{
 const resourceName='customers/'+account+'/campaignBudgets/99';
 const adapter=(send:typeof fetch)=>new GoogleBudgets({accessToken:'teste',version:'v26'},new ReadGate(0,send));
 it('usa somente amountMicros em um lote atômico e não envia status',async()=>{
  const send=vi.fn(async()=>Response.json({results:[{resourceName}]}));
  const {event}=apply(manual);
  await adapter(send).updateAmounts(account,event.changes,false);
  expect(send).toHaveBeenCalledExactlyOnceWith(new URL('https://googleads.googleapis.com/v26/customers/'+account+'/campaignBudgets:mutate'),
   expect.objectContaining({method:'POST',body:JSON.stringify({operations:[{update:{resourceName,amountMicros:'120000000'},updateMask:'amountMicros'}],partialFailure:false,validateOnly:false})}));
 });
 it('impede orçamento compartilhado, não diário ou sem comprovação do vínculo',async()=>{
  const campaignBudget={id:'99',resourceName,status:'ENABLED',period:'DAILY',amountMicros:'100000000',referenceCount:'1',explicitlyShared:false};
  for(const extra of [{},{explicitlyShared:true},{referenceCount:'2'},{referenceCount:undefined},{period:'CUSTOM_PERIOD'}]){
   const google=adapter(async()=>Response.json([{results:[{customer:{id:account,timeZone:'America/Sao_Paulo',currencyCode:'BRL'},
    campaign:{id:'12',name:'Fretes',campaignBudget:resourceName,status:'PAUSED'},campaignBudget:{...campaignBudget,...extra}}]}]));
   const result=await google.inventory(account);
   expect(result.campaigns[0].cents).toBe(10000);
   expect(!!result.campaigns[0].blocked).toBe(Object.keys(extra).length>0);
  }
 });
});
