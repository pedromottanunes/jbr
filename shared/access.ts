// The UI, validation and API use the same set of grantable functions.
// Administration of logins is deliberately absent. Only the configured master can do it.
export const accessGroups=[
 {title:'Comercial',options:[
  ['overview','Visão geral'],
  ['leads','Leads e fichas de atendimento'],
  ['reports','Relatórios e casos individuais']
 ]},
 {title:'Conversas',options:[
  ['attendance','Indicadores de conversas'],
  ['agents','Desempenho e atendimentos por pessoa'],
  ['attendanceEdit','Editar critérios de atendimento']
 ]},
 {title:'Google Ads',options:[
  ['google','Consultar campanhas e saldo'],
  ['googleCampaigns','Ativar e pausar campanhas'],
  ['alerts','Configurar alertas de saldo']
 ]},
 {title:'Orçamento do Google Ads',options:[
  ['budgets','Ver regras, previsão e histórico'],
  ['budgetEdit','Alterar valores, limites e regras']
 ]},
 {title:'Meta Ads',options:[
  ['meta','Consultar campanhas'],
  ['metaCampaigns','Ativar e pausar campanhas da JBR Cartão']
 ]},
 {title:'Configurações',options:[
  ['integrations','Consultar e verificar integrações']
 ]},
 {title:'IA por conversa',options:[
  ['aiSingle','Ver e exportar análises individuais'],
  ['aiSingleCreate','Analisar conversas a partir de Leads']
 ]},
 {title:'IA por período',options:[
  ['aiPeriod','Ver e exportar análises com os casos'],
  ['aiPeriodCreate','Analisar períodos em Conversas']
 ]}
] as const;
export type Permission=typeof accessGroups[number]['options'][number][0];
export type Access={master:boolean;permissions:Permission[]};
export type LoginUser={id:string;username:string;active:boolean;permissions:Permission[];revision:number};
export type UserDirectory={master:string;users:LoginUser[]};

export const permissionKeys:Permission[]=accessGroups.flatMap(g=>g.options.map(([key])=>key));
const parents:Partial<Record<Permission,Permission[]>>={
 googleCampaigns:['google'],alerts:['google'],metaCampaigns:['meta'],budgetEdit:['budgets'],
 agents:['attendance'],attendanceEdit:['agents'],
 aiSingleCreate:['aiSingle','leads'],aiPeriodCreate:['aiPeriod','attendance']
};
export function validPermissions(list:unknown):list is Permission[]{
 return Array.isArray(list)&&new Set(list).size===list.length&&list.every((key:Permission)=>
  permissionKeys.includes(key)&&parents[key]?.every(parent=>list.includes(parent))!==false);
}
export function togglePermission(list:Permission[],key:Permission,enabled:boolean){
 const selected=new Set(list);
 const grant=(k:Permission)=>{selected.add(k);parents[k]?.forEach(grant);};
 const revoke=(k:Permission)=>{
  selected.delete(k);
  for(const other of selected)if(parents[other]?.includes(k))revoke(other);
 };
 if(enabled)grant(key);else revoke(key);
 return permissionKeys.filter(k=>selected.has(k));
}
