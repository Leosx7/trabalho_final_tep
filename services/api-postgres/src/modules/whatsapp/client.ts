import {HttpError} from '../../http/errors.js';
export type WhatsAppConfig={enabled:boolean;contractConfirmed:boolean;url?:string;token?:string};
export async function sendWhatsApp(config:WhatsAppConfig,input:{phone:string;message:string;idempotencyKey:string},fetcher:typeof fetch=fetch){
 if(!config.enabled||!config.contractConfirmed)throw new HttpError(503,'whatsapp_disabled');
 if(!config.url||!config.token)throw new HttpError(503,'whatsapp_not_configured');
 const url=new URL(config.url);if(url.protocol!=='https:'||url.username||url.password||url.hash)throw new HttpError(503,'invalid_whatsapp_endpoint');
 if(!/^\+?[1-9]\d{9,14}$/.test(input.phone)||!input.message.trim()||input.message.length>4000||!/^[A-Za-z0-9:_-]{1,120}$/.test(input.idempotencyKey))throw new HttpError(400,'invalid_whatsapp_input');
 // The URL is server configuration, never a destination supplied by a user.
 // Adapt only this body/auth adapter after receiving your provider's actual contract.
 const response=await fetcher(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json',Authorization:`Bearer ${config.token}`,'Idempotency-Key':input.idempotencyKey},body:JSON.stringify({phone:input.phone.replace(/^\+/,''),message:input.message})});
 if(!response.ok)throw new HttpError(503,'whatsapp_delivery_not_confirmed');
 // A timeout is ambiguous: only auto-retry if the supplier guarantees idempotency.
 return {accepted:true};
}
