import {PDFDocument,StandardFonts,rgb,type PDFPage} from 'pdf-lib';
import {criteria,type AnalysisJob,type AnalysisRow} from '../../shared/conversation-ai';
import {comparison,date,labels,score,title} from './analysis-format';

export type ReportData={job:AnalysisJob;individual?:AnalysisRow;other?:AnalysisJob};

export function reportFilename({job,individual,other}:ReportData){
 const id=job.id.slice(0,8);
 if(other)return 'JBR-comparacao-'+id+'-'+other.id.slice(0,8)+'.pdf';
 if(individual)return 'JBR-conversa-'+id+'-'+individual.numberInJob+'.pdf';
 return 'JBR-periodo-'+id+'.pdf';
}

// The PDF is generated in the authenticated browser, using only the already loaded result.
export async function makeReport({job,individual,other}:ReportData){
 const doc=await PDFDocument.create();
 const normal=await doc.embedFont(StandardFonts.Helvetica),bold=await doc.embedFont(StandardFonts.HelveticaBold);
 const supported=new Set(normal.getCharacterSet());
 const clean=(v:string)=>Array.from(v.normalize('NFC'),c=>supported.has(c.codePointAt(0)!)?c:' ').join('').replace(/\s+/g,' ').trim();
 const navy=rgb(.08,.16,.28),blue=rgb(.13,.32,.71),muted=rgb(.30,.39,.52),light=rgb(.94,.96,.995),green=rgb(.03,.41,.32),white=rgb(1,1,1);
 const heading=other?'Comparação de períodos':individual?'Análise individual':'Resumo do período';
 doc.setTitle('CRM JBR | '+heading);
 const W=595,H=842,x=40,width=W-2*x;
 let page:PDFPage,y=0;
 function text(value:string,left:number,top:number,size=11,strong=false,color=navy){
  page.drawText(clean(value),{x:left,y:H-top-size,size,font:strong?bold:normal,color});
 }
 function box(left:number,top:number,w:number,h:number,color=light){
  page.drawRectangle({x:left,y:H-top-h,width:w,height:h,color});
 }
 function addPage(){
  page=doc.addPage([W,H]);
  box(0,0,W,71,navy);box(0,71,W,3,blue);
  text('JBR',x,19,23,true,white);text('CRM   /   ANÁLISES IA',x+58,29,10,true,white);
  text(heading,W-x-bold.widthOfTextAtSize(heading,16),25,16,true,white);
  box(x,793,width,1);
  text('Uso interno   /   Confira as evidências antes de tomar decisões.',x,804,9,false,muted);
  text('Página '+doc.getPageCount(),W-x-48,804,9,true,blue);
  y=94;
 }
 function room(h:number){if(y+h>780)addPage();}
 function wrap(value:string,size:number,max:number,strong=false){
  const font=strong?bold:normal,lines:string[]=[];
  let line='';
  for(const word of clean(value).split(' ')){
   const candidate=line?line+' '+word:word;
   if(font.widthOfTextAtSize(candidate,size)<=max){line=candidate;continue;}
   if(line)lines.push(line);
   line='';
   for(const c of word){
    if(font.widthOfTextAtSize(line+c,size)>max){lines.push(line);line='';}
    line+=c;
   }
  }
  if(line)lines.push(line);
  return lines;
 }
 function paragraph(label:string,value:string,color=blue){
  const lines=wrap(value,11,width);
  if(!lines.length)return;
  room(30+Math.min(40,lines.length)*15);
  text(label,x,y,11,true,color);y+=17;
  for(const line of lines){room(17);text(line,x,y);y+=15;}
  y+=10;
 }
 function table(rows:string[][]){
  if(!rows.length)return;
  const columns=rows[0].length;
  room(74);
  rows.forEach((cells,i)=>{
   const cellWidth=width/columns;
   const lines=cells.map(v=>wrap(v,10,cellWidth-20,i===0));
   const height=Math.max(1,...lines.map(a=>a.length))*14+13;
   room(height);
   if(i%2===0)box(x,y,width,height);
   lines.forEach((values,col)=>values.forEach((v,n)=>text(v,x+10+col*cellWidth,y+6+n*14,10,i===0,i===0?blue:navy)));
   y+=height;
  });
  y+=14;
 }
 addPage();
 const meta=other?'Análises concluídas · Horário de Brasília':labels[job.state]+'   /   Criada em '+date(job.createdAt)+' (Brasília)';
 text(meta,x,y,10,true,muted);y+=23;
 const s=job.stats;
 if(other&&job.period&&other.period){
  table([['Indicador',title(job.period),title(other.period)],['Criada em',date(job.createdAt),date(other.createdAt)],...comparison(job,other)]);
  paragraph('Como interpretar','Os percentuais usam o número de conversas analisadas de cada período. As categorias podem se sobrepor. A qualidade média considera apenas atendimentos com nota.');
 }else if(individual?.result){
  const r=individual.result;
  paragraph(job.period?'Atendimento '+individual.numberInJob:'Atendimento',individual.label+(job.period?' · '+title(job.period):''));
  if(individual.partial)paragraph('Histórico parcial','Parte do histórico ou da mídia ficou fora da leitura.');
  paragraph('Resumo',r.summary);
  table([['Serviço','Etapa','Interesse'],[r.service,r.stage,r.interest],
   ['Retomada','Objeção','Qualidade'],[r.recovery,r.objection,r.score===null?'Sem nota':r.score.toFixed(1).replace('.',',')+' / 10']]);
  paragraph('Possível motivo de interrupção',r.reason);
  paragraph('O que melhorar',r.improvement);
  if(r.suggestion)paragraph('Próxima abordagem',r.suggestion,green);
  paragraph('Critérios',criteria.map((label,i)=>label+' ('+(r.checks[i]===null?'sem evidência':r.checks[i]?'atendido':'a melhorar')+')').join(' · '));
  for(const e of r.evidence)paragraph(e.actor+' · '+date(e.at),e.text,muted);
 }else if(job.period){
  paragraph('Período analisado',title(job.period)+' · '+job.done+' de '+job.total+' conversas processadas');
  if(job.note)paragraph('Observação',job.note);
  table([['Analisadas','Histórico parcial','Sem análise'],[String(s.analyzed),String(s.partial),String(s.failed+s.empty)],
   ['Interesse alto','Em proposta','Retomada alta'],[String(s.high),String(s.proposals),String(s.recoverable)]]);
  if(job.executive){
   paragraph('Resumo',job.executive.insight);
   paragraph('Próximo passo',job.executive.action,green);
  }
  paragraph('Qualidade média',score(s)+' · '+s.scored+' com nota');
  const entries=(data:Record<string,number>)=>Object.entries(data).map(([k,v])=>k+' ('+v+')').join(' · ');
  paragraph('Etapas',entries(s.stages));
  paragraph('Objeções',entries(s.objections));
  if(s.analyzed)paragraph('Oportunidades de melhoria',criteria.map((label,i)=>label+' ('+s.gaps[i]+')').join(' · '));
 }
 return new Blob([new Uint8Array(await doc.save())],{type:'application/pdf'});
}
