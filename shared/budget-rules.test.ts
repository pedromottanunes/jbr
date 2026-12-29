import {describe,expect,it} from 'vitest';
import {advance,conflict,due,emptyPlan,localMinute,nextSlot,type Rule,type BudgetCampaign} from './budget-rules';

const today='2026-12-28';
const targets=[{id:'1',budgetId:'21'},{id:'2',budgetId:'22'}];
const inventory:BudgetCampaign[]=targets.map((t,i)=>({...t,status:i?'PAUSED':'ENABLED',cents:12000,name:'Campanha '+i}));
function rule(id:string,options:Partial<Rule>={}):Rule{
 const input:Rule={id,targets,name:id,frequency:'weekly',active:true,start:today,time:'00:00',end:null,
 days:[1],monthDay:1,cents:15000,next:null,updatedAt:'',updatedBy:'',...options};
 input.next=nextSlot(input,'2026-12-27T20:00');
 return input;
}
const plan=(...rules:Rule[])=>({...emptyPlan('1234567890'),rules});
describe('programação do Google Ads em Brasília',()=>{
 it('interpreta a meia-noite local e pula horários que já passaram',()=>{
  expect(localMinute(new Date('2026-12-28T02:59:59Z'))).toBe('2026-12-27T23:59');
  expect(localMinute(new Date('2026-12-28T03:00:00Z'))).toBe(today+'T00:00');
  expect(nextSlot(rule('Segunda'),today+'T00:00')).toBe('2027-01-04T00:00');
  expect(nextSlot(rule('mensal',{frequency:'monthly',monthDay:31}),'2027-01-31T00:00')).toBe('2027-03-31T00:00');
  expect(nextSlot(rule('diária',{frequency:'daily',end:today}),today+'T00:00')).toBeNull();
 });
 it('bloqueia coincidências de calendário apenas para a mesma campanha',()=>{
  const monday=rule('Segunda');
  expect(conflict(monday,rule('Diária',{frequency:'daily'}))).toBe(true);
  expect(conflict(monday,rule('Uma',{frequency:'once',start:'2026-12-29'}))).toBe(false);
  expect(conflict(monday,rule('Mensal',{frequency:'monthly',monthDay:28}))).toBe(true);
  expect(conflict(monday,rule('Outra',{time:'09:00'}))).toBe(false);
  expect(conflict(monday,rule('Outra',{targets:[{id:'5',budgetId:'6'}]}))).toBe(false);
  expect(conflict(monday,rule('Outra',{active:false}))).toBe(false);
  const holiday=rule('Recesso',{frequency:'holiday',end:'2026-12-30'});
  expect(conflict(monday,holiday)).toBe(false);
  expect(conflict(holiday,{...holiday,id:'x'})).toBe(true);
 });
 it('aplica apenas o último valor pendente após uma interrupção, sem reexecutar',()=>{
  const source=plan(rule('Segunda'),rule('Quinta',{days:[4],cents:10000}),rule('Fim',{days:[6,0],cents:1000}));
  expect(due(source,'2026-12-27T23:59')).toBe(false);
  const result=advance(source,inventory,'2027-01-03T08:42');
  expect(result.changes.map(c=>c.after)).toEqual([1000,1000]);
  expect(due(result.plan,'2027-01-03T08:42')).toBe(false);
  expect(source.rules[0].next).toBe(today+'T00:00');
  expect(result.plan.rules[0].next).toBe('2027-01-04T00:00');
 });
 it('guarda o valor normal durante o feriado e restaura a última programação válida',()=>{
  const holiday=rule('Recesso',{frequency:'holiday',end:'2027-01-01',cents:1000});
  const first=advance(plan(rule('Segunda'),holiday,rule('Quinta',{days:[4],cents:10000})),inventory,today+'T00:00');
  expect(first.changes.map(c=>c.after)).toEqual([1000,1000]);
  expect(first.plan.restores.map(c=>c.cents)).toEqual([15000,15000]);
  const reduced=inventory.map(c=>({...c,cents:1000}));
  const during=advance(first.plan,reduced,'2026-12-31T00:01');
  expect(during.changes).toEqual([]);
  expect(during.plan.restores.map(c=>c.cents)).toEqual([10000,10000]);
  const restored=advance(during.plan,reduced,'2027-01-02T00:01');
  expect(restored.changes.map(c=>c.after)).toEqual([10000,10000]);
  expect(restored.plan.restores).toEqual([]);
  const external=advance(during.plan,inventory,'2027-01-02T00:01');
  expect(external.changes).toEqual([]);
  expect(external.errors.length).toBeGreaterThan(0);
 });
 it('bloqueia o grupo inteiro se apenas um vínculo mudar e preserva regras independentes',()=>{
  const campaign={...inventory[0],id:'3',budgetId:'23'};
  const result=advance(plan(rule('Grupo'),rule('Outra',{targets:[{id:'3',budgetId:'23'}]})),
   [inventory[0],{...inventory[1],blocked:'Compartilhado'},campaign],today+'T00:02');
  expect(result.errors.join(' ')).toMatch(/todo o grupo/);
  expect(result.changes.map(c=>c.id)).toEqual(['3']);
 });
 it('reavalia o retorno vencido antes de aplicar a próxima regra, em um único ajuste',()=>{
  const first=advance(plan(rule('Feriado',{frequency:'holiday',end:today,cents:1000}),
   rule('Terça',{days:[2],cents:18500})),inventory,today+'T00:00');
  const after=advance(first.plan,inventory.map(c=>({...c,cents:1000})),'2026-12-29T10:00');
  expect(after.changes.map(c=>[c.before,c.after])).toEqual([[1000,18500],[1000,18500]]);
  expect(after.plan.restores).toEqual([]);
 });
 it('não executa exceção já encerrada nem altera um orçamento trocado ou compartilhado',()=>{
  const expired=advance(plan(rule('Uma',{frequency:'once',end:today})),inventory,'2026-12-29T09:00');
  expect(expired.changes).toEqual([]);
  expect(expired.plan.rules[0].active).toBe(false);
  const invalid=advance(plan(rule('Segunda')),[{...inventory[0],budgetId:'99'},{...inventory[1],blocked:'compartilhado'}],today+'T00:00');
  expect(invalid.errors.length).toBeGreaterThan(0);
  expect(invalid.changes).toEqual([]);
 });
});
