import type {AnalysisJob,AiStats} from '../../shared/conversation-ai';
import type {Period} from '../../shared/period';

export const date=(v:string)=>new Date(v).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'});
const day=(s:string)=>s.split('-').reverse().join('/');
export const title=(p:Period)=>p.start===p.end?day(p.start):day(p.start)+' a '+day(p.end);
export const labels={error:'Interrompida',queued:'Na fila',running:'Em andamento',complete:'Concluída',cancelled:'Cancelada'};
export const score=(s:AiStats)=>s.scored?(s.scoreSum/s.scored).toFixed(1).replace('.',',')+' / 10':'Sem nota';

export function comparison(a:AnalysisJob,b:AnalysisJob){
 const share=(n:number,s:AiStats)=>s.analyzed?n+' ('+(100*n/s.analyzed).toLocaleString('pt-BR',{maximumFractionDigits:1})+'%)':'—';
 const metrics:[string,(s:AiStats)=>string][]=[
  ['Analisadas',s=>String(s.analyzed)],['Interesse alto',s=>share(s.high,s)],['Em proposta',s=>share(s.proposals,s)],
  ['Retomada alta',s=>share(s.recoverable,s)],['Qualidade média',score],['Com nota',s=>String(s.scored)],
  ['Histórico parcial',s=>String(s.partial)],['Sem análise',s=>String(s.failed+s.empty)]
 ];
 return metrics.map(([label,format])=>[label,format(a.stats),format(b.stats)]);
}
