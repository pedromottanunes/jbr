import {expect,it} from 'vitest';
import {permissionKeys,togglePermission,validPermissions,type Permission} from '../../shared/access.js';
import {routeAllowed} from './authorization.js';

const allowed=(permissions:Permission[],method:string,route:string)=>
 routeAllowed({master:false,permissions},method,'/api/v1'+route);

it('keeps dependencies consistent when the master checks and unchecks functions',()=>{
 expect(new Set(permissionKeys).size).toBe(permissionKeys.length);
 for(const key of permissionKeys){
  const granted=togglePermission([],key,true);
  expect(validPermissions(granted),key).toBe(true);
  for(const parent of granted){
   const revoked=togglePermission(granted,parent,false);
   expect(validPermissions(revoked)).toBe(true);
   expect(revoked).not.toContain(key);
  }
 }
 expect(togglePermission([],'attendanceEdit',true)).toEqual(['attendance','agents','attendanceEdit']);
 expect(togglePermission(['meta'],'aiSingleCreate',true)).toEqual(expect.arrayContaining(['leads','aiSingle','aiSingleCreate','meta']));
 expect(validPermissions(['budgetEdit'])).toBe(false);
 expect(validPermissions(['leads','leads'])).toBe(false);
 expect(validPermissions(['master'])).toBe(false);
});

it('cannot grant user administration or unlisted paths even with every checkbox enabled',()=>{
 for(const path of ['/users','/users/:id','/auth/master-password','/settings/message-storage','/unlisted','/leads/:id/new']){
  for(const verb of ['HEAD','GET','PUT','POST','DELETE'])expect(allowed(permissionKeys,verb,path)).toBe(false);
 }
 expect(allowed([],'GET','/status')).toBe(true);
 expect(allowed([],'POST','/auth/logout')).toBe(true);
 expect(allowed([],'HEAD','/leads')).toBe(false);
 expect(allowed(['leads'],'HEAD','/leads')).toBe(true);
});

it.each([
 ['googleCampaigns','POST','/ads/campaigns/:id/status'],
 ['metaCampaigns','POST','/meta/campaigns/:id/status'],
 ['alerts','PUT','/ads/balance/limits'],
 ['budgetEdit','POST','/ads/budget-rules'],
 ['attendanceEdit','PUT','/attendance/config'],
 ['integrations','POST','/meta/verify']
] as const)('only grants %s actions when explicitly checked',(key,method,route)=>{
 expect(allowed(permissionKeys.filter(k=>k!==key),method,route)).toBe(false);
 expect(allowed(togglePermission([],key,true),method,route)).toBe(true);
});
