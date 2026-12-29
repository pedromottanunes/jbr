import {expect,it} from 'vitest';
import {emptyPlan,type Rule,type BudgetCampaign} from '../../shared/budget-rules';
import {forecast,simulateRules} from './BudgetForecast';
import {parseMoney} from './BudgetDialog';

it('simula as três regras da JBR sem salvar ou ativar nada',()=>{
 const plan=emptyPlan('1234567890');
 const targets=[{id:'101',budgetId:'201'},{id:'102',budgetId:'202'}];
 const inventory:BudgetCampaign[]=targets.map(t=>({...t,name:t.id,status:'ENABLED',cents:11000}));
 function weekly(name:string,days:number[],cents:number):Rule{
  return {id:name,name,targets,days,cents,frequency:'weekly',monthDay:1,time:'00:00',start:'2026-12-28',
   end:null,next:null,updatedAt:'',updatedBy:'',active:false};
 }
 plan.rules=[weekly('Segunda',[1],15000),weekly('Quinta',[4],10000),weekly('Fim de semana',[6,0],1000)];
 const preview=simulateRules(plan,'2026-12-27T23:59',inventory,true);
 expect(preview.errors).toEqual([]);
 const days=forecast(preview.plan,inventory,'2026-12-28',7);
 expect(days.map(d=>d.total)).toEqual([30000,30000,30000,20000,20000,2000,2000]);
 expect(days.reduce((sum,d)=>sum+d.total,0)).toBe(134000);
 expect(plan.rules.every(r=>!r.active&&!r.next)).toBe(true);
 expect(inventory[0].cents).toBe(11000);
 plan.rules.push(weekly('Conflito',[1,2],500));
 expect(simulateRules(plan,'2026-12-27T23:59',inventory,true).errors).toHaveLength(1);
});
it('aceita centavos com vírgula ou ponto, rejeitando valores ambíguos',()=>{
 expect(parseMoney('145,55')).toBe(14555);
 expect(parseMoney('0.01')).toBe(1);
 for(const invalid of ['1.000','1,999','-1','NaN','1e3','R$3'])expect(parseMoney(invalid)).toBe(0);
});
