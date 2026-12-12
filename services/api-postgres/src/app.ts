import type {PrivateStorage} from './storage/private-storage.js';
import {portalRoutes} from './modules/portal/routes.js';
import express from 'express';
import helmet from 'helmet';
import type {DB} from './db/pool.js';
import type {Config} from './config/env.js';
import {errors,HttpError} from './http/errors.js';
import {authenticate,type Verify,type Identity} from './security/auth.js';
import {stripeWebhook} from './modules/payments/stripe-webhook.js';
import {clientRoutes} from './modules/clients/routes.js';
import {engineeringRoutes} from './modules/engineering/routes.js';
export function createApp(db:DB,c:Config,verify:Verify,scan:(path:string)=>Promise<void>,storage?:PrivateStorage){
 const app=express();app.disable('x-powered-by');app.use(helmet());
 app.use((_req,res,next)=>{res.set('Cache-Control','private, no-store');next();});
 app.get('/healthz',(_req,res)=>res.json({ok:true}));
 app.use('/webhooks/stripe',stripeWebhook(db,{enabled:c.PAYMENTS_ENABLED,key:c.STRIPE_SECRET_KEY,secret:c.STRIPE_WEBHOOK_SECRET,live:c.STRIPE_LIVE_MODE}));
 app.use(express.json({limit:'16kb',strict:true,inflate:false}));
 const router=express.Router({mergeParams:true});
 router.use(async(_req,res,next)=>{
  const identity=res.locals.identity as Identity;
  const result=await db.query(`INSERT INTO mega_api.rate_limits (key,window_start,attempts) VALUES ($1,date_trunc('minute',NOW()),1) ON CONFLICT(key) DO UPDATE SET window_start=EXCLUDED.window_start,attempts=CASE WHEN rate_limits.window_start<EXCLUDED.window_start THEN 1 ELSE rate_limits.attempts+1 END WHERE rate_limits.window_start<EXCLUDED.window_start OR rate_limits.attempts<60 RETURNING attempts`,[identity.tenantId+':'+identity.userId]);
  if(!result.rowCount){res.set('Retry-After','60');throw new HttpError(429,'rate_limit');}next();
 });
 if(storage)router.use('/clients',portalRoutes(db,storage,{root:c.UPLOAD_ROOT,scan}));
 router.use('/clients',clientRoutes(db));router.use('/clients',engineeringRoutes(db,{root:c.UPLOAD_ROOT,scan}));
 // Bearer tokens only: no cookie authentication or wildcard CORS. Frontend should proxy same-origin.
 app.use('/v1/tenants/:tenantId',authenticate(db,verify),router);
 app.use((_req,res)=>res.status(404).json({error:'not_found'}));app.use(errors);return app;
}
