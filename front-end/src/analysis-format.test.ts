import {it,expect} from 'vitest';
import {PDFDocument} from 'pdf-lib';
import {emptyStats,type AnalysisJob} from '../../shared/conversation-ai';
import {comparison,score,title} from './analysis-format';
import {makeReport,reportFilename} from './analysis-pdf';

const job:AnalysisJob={id:'job',period:{start:'2026-05-15',end:'2026-05-15'},state:'complete',createdAt:'2026-05-16T01:00:00Z',
 total:10,done:10,note:'',cost:0,stats:{...emptyStats(),analyzed:8,empty:1,failed:1,high:4,scoreSum:15,scored:2}};

it('compares normalized figures using analyzed and scored counts, not total requests',()=>{
 const other={...job,stats:{...emptyStats(),analyzed:4,high:3}};
 const values=comparison(job,other);
 expect(values).toContainEqual(['Interesse alto','4 (50%)','3 (75%)']);
 expect(values).toContainEqual(['Qualidade média','7,5 / 10','Sem nota']);
 expect(values).toContainEqual(['Sem análise','2','0']);
 expect(score(emptyStats())).toBe('Sem nota');
 expect(title(job.period!)).toBe('15/05/2026');
});

it('distinguishes exports from one batch without exposing a contact name, phone or chat identifier',()=>{
 const row={numberInJob:1,label:'Cliente 11987654321',chatId:'org:private',partial:false};
 const first=reportFilename({job,individual:row});
 expect(first).toBe('JBR-conversa-job-1.pdf');
 expect(reportFilename({job,individual:{...row,numberInJob:2}})).not.toBe(first);
 expect(reportFilename({job,other:{...job,id:'second'}})).toBe('JBR-comparacao-job-second.pdf');
});

it('generates a readable PDF with pagination for long reports',async()=>{
 const report=await makeReport({job:{...job,executive:{insight:'Observação. '.repeat(40),action:'Ação. '.repeat(80)},
  stats:{...job.stats,stages:{['Etapa '.repeat(100)]:3},objections:{['Objeção '.repeat(75)]:2}}}});
 const pdf=await PDFDocument.load(await report.arrayBuffer());
 expect(report.type).toBe('application/pdf');
 expect(pdf.getTitle()).toBe('CRM JBR | Resumo do período');
 expect(pdf.getPageCount()).toBeGreaterThan(1);
});
