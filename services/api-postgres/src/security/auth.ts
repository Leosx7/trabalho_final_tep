import {createRemoteJWKSet,jwtVerify} from 'jose';
import type {RequestHandler,Request} from 'express';
import {z} from 'zod';
import type {Config} from '../config/env.js';
import type {DB} from '../db/pool.js';
import {HttpError} from '../http/errors.js';
export type Identity={userId:string;tenantId:string;role:'admin'|'engineer'};
export type Verify=(token:string)=>Promise<string>;
export function oidcVerifier(c:Config):Verify{
 const keys=createRemoteJWKSet(new URL(c.AUTH_JWKS_URL),{timeoutDuration:5000,cooldownDuration:30000});
 return async token=>{const {payload}=await jwtVerify(token,keys,{issuer:c.AUTH_ISSUER,audience:c.AUTH_AUDIENCE,algorithms:['RS256','ES256'],requiredClaims:['sub','exp','iat'],clockTolerance:5,maxTokenAge:'1h'});if(!payload.sub||payload.sub.length>200)throw new Error('invalid subject');return payload.sub;};
}
export function authenticate(db:DB,verify:Verify):RequestHandler{return async(req,res,next)=>{
 const header=req.get('authorization')??'';if(!/^Bearer [A-Za-z0-9_.-]+$/.test(header)||header.length>8192)throw new HttpError(401,'invalid_session');
 let sub:string;try{sub=await verify(header.slice(7));}catch{throw new HttpError(401,'invalid_session');}
 const tenant=z.uuid().parse(req.params.tenantId);
 // Permissions come from the database, never a body/header role or an unverified JWT claim.
 const result=await db.query({name:'membership-by-sub-v1',text:`SELECT u.id user_id,m.role FROM mega_api.app_users u JOIN mega_api.memberships m ON m.user_id=u.id WHERE u.auth_subject=$1 AND m.tenant_id=$2 AND NOT u.disabled`,values:[sub,tenant]});
 const row=result.rows[0];if(!row)throw new HttpError(403,'access_denied');res.locals.identity={userId:row.user_id,tenantId:tenant,role:row.role} satisfies Identity;next();
};}
export const requireAdmin:RequestHandler=(_req,res,next)=>{if((res.locals.identity as Identity).role!=='admin')throw new HttpError(403,'admin_required');next();};
export async function authorizeClient(db:DB,req:Request,identity:Identity){
 const id=z.uuid().parse(req.params.clientId);
 const result=await db.query({name:'client-access-v1',text:`SELECT c.id FROM mega_api.clients c WHERE c.id=$1 AND c.tenant_id=$2 AND c.deleted_at IS NULL AND ($3::boolean OR EXISTS(SELECT 1 FROM mega_api.client_assignments a WHERE a.client_id=c.id AND a.user_id=$4))`,values:[id,identity.tenantId,identity.role==='admin',identity.userId]});
 if(!result.rowCount)throw new HttpError(404,'client_not_found');return id;
}
