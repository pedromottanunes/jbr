import type {Period} from './period';

export const interests=['Alto','Médio','Baixo','Indefinido'] as const;
export const stages=['Primeiro contato','Qualificação','Proposta','Negociação','Fechamento confirmado','Sem definição'] as const;
export const obstacles=['Preço','Prazo','Documentação','Pagamento','Outro','Nenhum identificado'] as const;
export const criteria=['Clareza','Cordialidade','Identificação da necessidade','Resposta às dúvidas','Próximo passo'] as const;
export type Assessment={
 summary:string;service:string;interest:typeof interests[number];stage:typeof stages[number];
 objection:typeof obstacles[number];reason:string;improvement:string;recovery:typeof interests[number];
 suggestion:string;checks:(boolean|null)[];score:number|null;
 evidence:{at:string;actor:string;text:string}[];
};
export type AiStats={
 analyzed:number;partial:number;failed:number;empty:number;reused:number;
 high:number;recoverable:number;proposals:number;scoreSum:number;scored:number;
 objections:Record<string,number>;stages:Record<string,number>;gaps:number[];
};
export function emptyStats():AiStats{
 return {analyzed:0,partial:0,failed:0,empty:0,reused:0,high:0,recoverable:0,proposals:0,
  scoreSum:0,scored:0,objections:{},stages:{},gaps:criteria.map(()=>0)};
}
export type Executive={insight:string;action:string};
export type AnalysisJob={
 executive?:Executive;
 id:string;period?:Period;createdAt:string;total:number;done:number;stats:AiStats;
 state:'queued'|'running'|'complete'|'cancelled'|'error';note:string;cost:number;
};
export type AnalysisRow={numberInJob:number;chatId:string;label:string;partial:boolean;issue?:string;result?:Assessment};
export type AnalysisPage={enabled:boolean;job:AnalysisJob;items:AnalysisRow[];matches:number};
export type Preview={enabled:boolean;selection:string;count:number;estimate:number;monthlyLimit:number;spent:number;recent:AnalysisJob[]};
export const filters=['all','high','recoverable','proposals','issues'] as const;
export type AiFilter=typeof filters[number];
export const isBusy=(job:AnalysisJob)=>job.state==='queued'||job.state==='running';
export const aiPageSize=10;
export const historyTypes=['all','period','single'] as const;
export type HistoryType=typeof historyTypes[number];
export type HistoryItem={job:AnalysisJob;label?:string};
export type AnalysisHistory={items:HistoryItem[];total:number;enabled:boolean};
