import express from 'express';
import Stripe from 'stripe';
import type {DB} from '../../db/pool.js';
import {HttpError} from '../../http/errors.js';
type WebhookConfig={enabled:boolean;key?:string;secret?:string;live:boolean};
export async function receiveStripeWebhook(db:DB,config:WebhookConfig,body:Buffer,signature:string|undefined){
 const stripe=config.enabled?new Stripe(config.key!):null;
  if(!stripe||!config.secret)throw new HttpError(503,'payments_disabled');
  if(!signature||!Buffer.isBuffer(body))throw new HttpError(400,'invalid_webhook');
  let event:Stripe.Event;
  try{event=stripe.webhooks.constructEvent(body,signature,config.secret,300);}catch{throw new HttpError(400,'invalid_signature');}
  // SDK checks expiry; reject timestamps too far in the future as well.
  const stamp=Number(signature.match(/(?:^|,)t=(\d+)(?:,|$)/)?.[1]);
  if(!Number.isSafeInteger(stamp)||Math.abs(Date.now()/1000-stamp)>300||event.livemode!==config.live||event.account)throw new HttpError(400,'invalid_webhook_context');
  if(!['payment_intent.succeeded','payment_intent.payment_failed','charge.refunded'].includes(event.type)){return {received:true,ignored:true};}
  const object=event.data.object as {id?:unknown};if(typeof object.id!=='string')throw new HttpError(400,'invalid_event');
  // Durable inbox + UNIQUE(provider,event_id) prevents replay from enqueueing duplicates.
  // No invoice is marked paid from a browser redirect or from event metadata.
  await db.query({name:'insert-stripe-event-v1',text:`INSERT INTO mega_api.payment_events (provider,event_id,event_type,object_id,live_mode) VALUES ('stripe',$1,$2,$3,$4) ON CONFLICT(provider,event_id) DO NOTHING`,values:[event.id,event.type,object.id,event.livemode]});
  return {received:true};
}
export function stripeWebhook(db:DB,config:WebhookConfig){
 const router=express.Router();
 // Must run BEFORE express.json(): the signature covers the exact original bytes.
 router.post('/',express.raw({type:'application/json',limit:'256kb',inflate:false}),async(req,res)=>{
  res.json(await receiveStripeWebhook(db,config,req.body,req.get('stripe-signature')));
 });return router;
}
