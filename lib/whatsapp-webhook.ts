import type {Database} from './reservations-api';
import {protectValue,revealValue,isProtected} from './data-protection';
import {boundedBody} from './workspace-file-input';
import {transaction,mutationOrigin,readJson} from './db-utils';
export interface WhatsAppWebhookEnv {
 WHATSAPP_WEBHOOK_VERIFY_TOKEN?:string;
 WHATSAPP_APP_SECRET?:string;
 WHATSAPP_TEST_API_URL?:string;
 WHATSAPP_TEST_RECIPIENT?:string;
 WHATSAPP_WABA_ID?:string;
 MEGA_DATA_ENCRYPTION_KEY?:string;
}
const secretKey='whatsapp:webhook:app-secret';
const context='whatsapp-webhook-app-secret';
const encoder=new TextEncoder();
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
export async function webhookSecret(db:Database,env:WhatsAppWebhookEnv){
 if(env.WHATSAPP_APP_SECRET)return env.WHATSAPP_APP_SECRET;
 const saved=await db.prepare('SELECT value FROM app_settings WHERE key=?').bind(secretKey).first<{value:string}>();
 if(!saved||!isProtected(saved.value)||!env.MEGA_DATA_ENCRYPTION_KEY)return '';
 return revealValue(saved.value,env.MEGA_DATA_ENCRYPTION_KEY,context);
}
export async function handleWebhookSetup(request:Request,db:Database,env:WhatsAppWebhookEnv){
 // The caller must have verified the admin_demo session, even for reads.
 if(request.method==='GET'){
  const saved=await db.prepare('SELECT key FROM app_settings WHERE key=?').bind(secretKey).first();
  const statuses=(await db.prepare("SELECT value FROM app_settings WHERE key LIKE 'whatsapp:status:%' ORDER BY json_extract(value,'$.receivedAt') DESC LIMIT 20").all<{value:string}>()).results;
  return json({callbackUrl:new URL('/api/whatsapp/webhook',request.url).toString(),verifyToken:env.WHATSAPP_WEBHOOK_VERIFY_TOKEN||null,secretConfigured:Boolean(saved||env.WHATSAPP_APP_SECRET),statuses:statuses.map(row=>JSON.parse(row.value))});
 }
 if(request.method!=='POST')return json({error:'Método não permitido.'},405);
 if(!mutationOrigin(request,'whatsapp-tests'))return json({error:'Origem inválida.'},403);
 try{
  const data=await readJson(request,1024);
  if(!data||typeof data.appSecret!=='string'||! /^[a-f\d]{32}$/i.test(data.appSecret)||Object.keys(data).some(key=>key!=='appSecret'))return json({error:'Informe a chave secreta do aplicativo, com 32 caracteres. Não use o token de acesso.'},400);
  if(!env.MEGA_DATA_ENCRYPTION_KEY)return json({error:'Proteção das credenciais indisponível.'},503);
  const encrypted=await protectValue(data.appSecret,env.MEGA_DATA_ENCRYPTION_KEY,context);
  await db.prepare('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(secretKey,encrypted).run();
  return json({ok:true,status:'Chave protegida e salva. Agora podemos validar os retornos assinados da Meta.'});
 }catch{return json({error:'Não foi possível salvar a chave. Confira os dados e tente novamente.'},400);}
}
export const deliveryExplanation=(code:number|null)=>({131026:'A Meta não conseguiu entregar a mensagem ao destinatário.',131030:'O destinatário não está autorizado para este número de teste.',131047:'A janela para mensagens livres está encerrada.',131042:'Há um problema de pagamento ou elegibilidade na conta.',130429:'O limite de envio foi atingido.',132000:'Os parâmetros não correspondem ao modelo.',132001:'O modelo não existe ou não está disponível neste idioma.',131048:'A Meta restringiu o envio deste número.'} as Record<number,string>)[code??-1]||'Consulte este código no painel da Meta para identificar a causa.';
const phoneVariants=(phone:string)=>[phone,...(phone.length===13&&phone.startsWith('55')&&phone[4]==='9'?[phone.slice(0,4)+phone.slice(5)]:[])];
export async function handleWhatsAppWebhook(request:Request,db:Database|undefined,env:WhatsAppWebhookEnv){
 const url=new URL(request.url);
 if(request.method==='GET'){
  const token=env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
  if(!token||url.searchParams.get('hub.mode')!=='subscribe'||url.searchParams.get('hub.verify_token')!==token)return json({error:'Verificação inválida.'},403);
  const challenge=url.searchParams.get('hub.challenge');
  if(!challenge||challenge.length>200)return json({error:'Desafio inválido.'},400);
  return new Response(challenge,{headers:{'Content-Type':'text/plain','Cache-Control':'no-store'}});
 }
 if(request.method!=='POST')return json({error:'Método não permitido.'},405);
 if(!db)return json({error:'Serviço indisponível.'},503);
 try{
  const secret=await webhookSecret(db,env);
  if(!secret)return json({error:'Validação dos retornos ainda não configurada.'},503);
  const header=request.headers.get('x-hub-signature-256')||'';
  if(!/^sha256=[a-f\d]{64}$/i.test(header))return json({error:'Assinatura inválida.'},403);
  const bytes=await boundedBody(request,262144);
  const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  const signature=Uint8Array.from(header.slice(7).match(/../g)!,hex=>parseInt(hex,16));
  if(!await crypto.subtle.verify('HMAC',key,signature,bytes))return json({error:'Assinatura inválida.'},403);
  const payload=JSON.parse(new TextDecoder().decode(bytes));
  if(payload?.object!=='whatsapp_business_account')return json({ok:true});
  const phoneId=/\/([\d]+)\/messages$/.exec(env.WHATSAPP_TEST_API_URL||'')?.[1];
  if(!phoneId||!env.WHATSAPP_WABA_ID)return json({error:'Identificação da conta não configurada.'},503);
  const rows=[];
  for(const entry of Array.isArray(payload.entry)?payload.entry.slice(0,20):[]){
   if(entry.id!==env.WHATSAPP_WABA_ID)continue;
   for(const change of Array.isArray(entry.changes)?entry.changes.slice(0,20):[]){
    const value=change.value;
    if(change.field!=='messages'||value?.metadata?.phone_number_id!==phoneId)continue;
    // Do not retain received messages, names, contacts or arbitrary provider bodies.
    for(const status of Array.isArray(value.statuses)?value.statuses.slice(0,50):[]){
     if(!phoneVariants(env.WHATSAPP_TEST_RECIPIENT||'').includes(status.recipient_id)||typeof status.id!=='string'||status.id.length>256||!['sent','delivered','read','failed'].includes(status.status)||!/^\d{10,12}$/.test(String(status.timestamp)))continue;
     const code=Number.isSafeInteger(status.errors?.[0]?.code)?status.errors[0].code:null;
     const record={messageId:status.id,status:status.status,providerTimestamp:String(status.timestamp),errorCode:code,explanation:status.status==='failed'?deliveryExplanation(code):null,receivedAt:new Date().toISOString()};
     const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode([status.id,status.status,status.timestamp,code].join(':')))),b=>b.toString(16).padStart(2,'0')).join('');
     rows.push(db.prepare('INSERT OR IGNORE INTO app_settings(key,value) VALUES(?,?)').bind('whatsapp:status:'+hash,JSON.stringify(record)));
    }
   }
  }
  if(rows.length)await transaction(db,rows.slice(0,100));
  await db.prepare("DELETE FROM app_settings WHERE key LIKE 'whatsapp:status:%' AND key NOT IN(SELECT key FROM app_settings WHERE key LIKE 'whatsapp:status:%' ORDER BY json_extract(value,'$.receivedAt') DESC LIMIT 100)").run();
  return json({ok:true});
 }catch{return json({error:'Não foi possível processar o retorno.'},503);}
}
