import { describe, expect, it } from 'vitest';
import { filterHistory, recentDates, reportBounds, withinReport } from './report-period';
import type { HistoricalReport, ReportPeriodRow } from './historical-report';

function data():HistoricalReport {
  const base:ReportPeriodRow={id:'A',entry:'2026-10-10',person:1,count:5,covered:true,
    stage:'Proposta',result:'Sem retorno do lead na revisão',auditStage:'Proposta',flags:['Pergunta sobre preço'],
    origin:'Site',cta:'Oi',channel:'other',segment:'Segunda',unanswered:false,reply:15};
  const periodRows=[base,{...base,id:'B',reply:5},{...base,id:'C',person:2,entry:'2026-12-15'},
    {...base,id:'D',person:3,entry:null},{...base,id:'E',person:4,covered:false}];
  return {cut:'2026-12-16T00:59:00Z',painel:{start:'2026-10-01',periodRows,
    examples:[{id:'A'},{id:'C'}],followUps:[{id:'A',lastLead:'2026-12-14T15:00:00Z'},{id:'C'}],
    schedules:[{label:'Segunda'}],actions:['Resumo do histórico completo']}} as HistoricalReport;
}
describe('Primeiro contato nos relatórios',()=>{
  it('usa o dia final em São Paulo e atalhos de dias corridos inclusivos',()=>{
    const limits=reportBounds(data());
    expect(limits.end).toBe('2026-12-15');
    expect(recentDates(limits,7)).toEqual({start:'2026-12-09',end:'2026-12-15'});
    expect(recentDates(limits,1).start).toBe(limits.end);
    expect(recentDates(limits,90).start).toBe(limits.start);
    expect(withinReport({start:'2026-10-12',end:'2026-10-10'},limits)).toBe(false);
    expect(withinReport({start:'2026-12-14',end:'2026-12-16'},limits)).toBe(false);
  });
  it('mantém a retomada no mês de entrada e separa contatos, conversas e cobertura',()=>{
    const source=data(), {people,ids,report:r}=filterHistory(source,{start:'2026-10-10',end:'2026-10-10'});
    expect(people).toBe(2);
    expect([...ids]).toEqual(['A','B','E']);
    expect(r.conversas_identificadas).toBe(3);
    expect(r.historicos_cobertos).toBe(2);
    expect(r.contatos_com_id_cobertos).toBe(1);
    expect(r.mensagens_cobertas).toBe(10);
    expect(r.etapas).toEqual({'Proposta':2});
    expect(r.painel.stops).toEqual({'Proposta':2});
    expect(r.painel.schedules[0]).toMatchObject({count:2,medianMinutes:10,measured:2});
    expect(r.painel.octoberPhrases[0]).toMatchObject({text:'Oi',total:3});
    expect(r.painel.followUps?.map(x=>x.id)).toEqual(['A']);
    expect(r.painel.examples.map(x=>x.id)).toEqual(['A']);
    expect(source.painel.followUps).toHaveLength(2);
    const later=filterHistory(source,{start:'2026-12-01',end:'2026-12-15'});
    expect(later.report.painel.followUps?.map(x=>x.id)).toEqual(['C']);
  });
  it('não mostra os números globais quando não há contatos no intervalo',()=>{
    const {ids,report:r}=filterHistory(data(),{start:'2026-10-01',end:'2026-10-09'});
    expect(ids.size).toBe(0);
    expect(r.painel.schedules[0].medianMinutes).toBeNull();
    expect(r.painel.examples).toEqual([]);
    expect(r.painel.followUps).toEqual([]);
    expect(r.painel.actions).not.toContain('Resumo do histórico completo');
  });
});
