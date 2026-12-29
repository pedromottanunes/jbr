import type {FastifyRequest} from 'fastify';
import type {Access,Permission} from '../../shared/access.js';

declare module 'fastify' {
 interface FastifyRequest {username?:string;access?:Access}
}

// These checks are also used by local, unauthenticated development servers.
export function can(req:FastifyRequest,key:Permission){
 return req.access ? req.access.master||req.access.permissions.includes(key) : process.env.NODE_ENV!=='production';
}
export const forbidden={message:'Este login não tem acesso a essa função.'};

// Match Fastify's registered pattern, never a client-supplied prefix. New routes,
// user administration and storage policy stay exclusive to the master by default.
const functions:Partial<Record<Permission,string[]>>={
 overview:['GET /overview','GET /funnel'],
 google:['GET /ads','GET /ads/detail','GET /ads/sync','POST /ads/sync','GET /ads/balance','POST /ads/balance/sync'],
 googleCampaigns:['GET /ads/campaigns','POST /ads/campaigns/:id/status'],
 alerts:['PUT /ads/balance/limits'],
 budgets:['GET /ads/budget-rules','GET /ads/budget-rules/campaigns'],
 budgetEdit:['POST /ads/budget-rules'],
 meta:['GET /meta/detail','GET /meta/sync','POST /meta/sync'],
 metaCampaigns:['GET /meta/campaigns','POST /meta/campaigns/:id/status'],
 attendance:['GET /attendance','POST /attendance/ensure','GET /attendance/sync','POST /attendance/sync'],
 agents:['GET /attendance/agents','GET /attendance/config'],
 attendanceEdit:['PUT /attendance/config'],
 leads:['GET /leads','GET /leads/tags','GET /leads/:id','GET /contacts','GET /conversations','GET /conversations/:id'],
 reports:['GET /diagnoses','GET /diagnoses/:id','GET /historical-report','GET /historical-report/cases','GET /historical-report/cases/:id'],
 integrations:['POST /meta/verify'],
 // AI endpoints also check the selected scope or the stored job inside each handler.
 aiSingle:['GET /ai/history','GET /ai/analyses/:id'],
 aiPeriod:['GET /ai/history','GET /ai/analyses/:id'],
 aiSingleCreate:['GET /ai/analyses','POST /ai/analyses','POST /ai/analyses/:id/cancel'],
 aiPeriodCreate:['GET /ai/analyses','POST /ai/analyses','POST /ai/analyses/:id/cancel']
};
export function routeAllowed(access:Access,method:string,route:string|undefined){
 if(access.master)return true;
 if(!route?.startsWith('/api/v1/'))return false;
 const request=(method==='HEAD'?'GET':method)+' '+route.slice('/api/v1'.length);
 return request==='GET /status'||request==='POST /auth/logout'||
  access.permissions.some(key=>functions[key]?.includes(request));
}
