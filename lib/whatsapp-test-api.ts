import {handleWebhookSetup,type WhatsAppWebhookEnv} from './whatsapp-webhook';
import type { Database } from './reservations-api';
import { mutationOrigin, readJson } from './db-utils';
import { apiJson, IntegrationError, type IntegrationEnv } from './notification-service';
import { WHATSAPP_TEST_EVENTS } from './whatsapp-test-catalog';
export interface WhatsAppTestEnv extends IntegrationEnv, WhatsAppWebhookEnv {
 WHATSAPP_TEST_RECIPIENT?:string;
 WHATSAPP_TEST_ENABLED?:string;
 WHATSAPP_TEST_API_URL?:string;
 WHATSAPP_TEST_API_TOKEN?:string;
 WHATSAPP_TEST_NEW_PROJECT_TEMPLATE?:string;
 WHATSAPP_TEST_MEASUREMENT_TEMPLATE?:string;
 WHATSAPP_TEST_WEEKLY_PROJECT_TEMPLATE?:string;
 WHATSAPP_TEST_TEMPLATE_LANGUAGE?:string;
}
type Actor={username:string;sections:readonly string[]}|null;
const templates=(env:WhatsAppTestEnv)=>({connection:'hello_world',new_project:env.WHATSAPP_TEST_NEW_PROJECT_TEMPLATE,new_measurement:env.WHATSAPP_TEST_MEASUREMENT_TEMPLATE,weekly_project:env.WHATSAPP_TEST_WEEKLY_PROJECT_TEMPLATE});
const validEndpoint=(url='')=>/^https:\/\/graph\.facebook\.com\/v\d+\.\d+\/\d+\/messages$/.test(url);
const validRecipient=(phone='')=>/^\d{10,15}$/.test(phone);
export async function handleWhatsAppTests(request:Request,db:Database|undefined,actor:Actor,env:WhatsAppTestEnv={}){
 const json=(v:unknown,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
 if(!actor)return json({error:'Entre com a conta admin_demo.'},401);
 if(actor.username!=='admin_demo'||!actor.sections.includes('reservas'))return json({error:'Área de testes exclusiva para admin_demo.'},403);
 if(!db)return json({error:'Banco indisponível.'},503);
 if(new URL(request.url).pathname==='/api/admin/whatsapp-tests/webhook')return handleWebhookSetup(request,db,env);
 const names=templates(env);
 const missing=[...(!validRecipient(env.WHATSAPP_TEST_RECIPIENT)?['Número de destino dos testes']:[]),...(!validEndpoint(env.WHATSAPP_TEST_API_URL)?['URL da API Meta com o ID do número remetente']:[]),...(!env.WHATSAPP_TEST_API_TOKEN?['Token de acesso da Meta']:[])];
 const ready=env.WHATSAPP_TEST_ENABLED==='true'&&missing.length===0;
 const events=WHATSAPP_TEST_EVENTS.map(event=>({...event,ready:ready&&Boolean(names[event.id]),templateConfigured:Boolean(names[event.id])}));
 if(request.method==='GET')return json({enabled:env.WHATSAPP_TEST_ENABLED==='true',recipient:validRecipient(env.WHATSAPP_TEST_RECIPIENT)?env.WHATSAPP_TEST_RECIPIENT:null,missing,events});
 if(request.method!=='POST')return json({error:'Método não permitido.'},405);
 if(!mutationOrigin(request,'whatsapp-tests'))return json({error:'Origem inválida.'},403);
 let data;try{data=await readJson(request,2048);}catch{return json({error:'Dados inválidos.'},400);}
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).some(key=>!['event','mode','requestId'].includes(key)))return json({error:'Escolha apenas o aviso e o modo de teste. O destino é fixo.'},400);
 const event=events.find(e=>e.id===data.event);
 if(!event||!['simulate','send'].includes(data.mode))return json({error:'Aviso ou modo inválido.'},400);
 if(data.mode==='simulate')return json({mode:'simulated',event:event.id,message:event.message,recipient:env.WHATSAPP_TEST_RECIPIENT||null,status:'Simulação concluída. Nenhuma mensagem foi enviada.'});
 if(!event.ready)return json({error:'Envio de teste desativado. Configure a Meta e o modelo deste aviso antes de enviar.'},409);
 if(typeof data.requestId!=='string'||! /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(data.requestId))return json({error:'Identificador de teste inválido.'},400);
 // A persistent claim prevents replay, including after a network timeout. Never retry implicitly.
 const claimed=await db.prepare('INSERT OR IGNORE INTO rate_limits(key,window_start,attempts) VALUES(?,?,1) RETURNING key').bind('wa-test-id:'+data.requestId,Date.now()).first();
 if(!claimed)return json({error:'Este teste já foi processado. Confira o WhatsApp antes de tentar um novo envio.'},409);
 const windowStart=Math.floor(Date.now()/60000)*60000;
 const permitted=await db.prepare(`INSERT INTO rate_limits(key,window_start,attempts) VALUES('wa-test-cooldown',?,1) ON CONFLICT(key) DO UPDATE SET window_start=excluded.window_start,attempts=1 WHERE rate_limits.window_start<excluded.window_start RETURNING key`).bind(windowStart).first();
 if(!permitted)return json({error:'Aguarde um minuto antes de enviar outro teste.'},429);
 const audit=async(status:string)=>{await db.prepare('INSERT INTO activity_logs(id,username,action,module,description,created_at) VALUES(?,?,?,?,?,?)').bind(crypto.randomUUID(),'admin_demo','Teste','WhatsApp testes',`${event.id}: ${status}; ${data.requestId}`,new Date().toISOString()).run();};
 // No production credentials, contacts, outbox, projects or weekly jobs are touched here.
 try{
  await audit('tentativa');
  const response=await apiJson(env.WHATSAPP_TEST_API_URL!,env.WHATSAPP_TEST_API_TOKEN!,{messaging_product:'whatsapp',to:env.WHATSAPP_TEST_RECIPIENT,type:'template',template:{name:names[event.id],language:{code:event.id==='connection'?'en_US':env.WHATSAPP_TEST_TEMPLATE_LANGUAGE||'pt_BR'}}});
  if(!response.messages?.[0]?.id)throw new IntegrationError('resultado_incerto');
  await audit('aceito_pela_meta');
  return json({mode:'sent',event:event.id,message:event.message,recipient:env.WHATSAPP_TEST_RECIPIENT,status:'A Meta aceitou o teste para envio. Confira o recebimento no WhatsApp; a entrega ainda não foi confirmada.'});
 }catch(error){
  const code=error instanceof IntegrationError?error.code:'resultado_incerto';
  await audit(code).catch(()=>{});
  return json({error:code==='http_401'||code==='http_403'?'A Meta recusou o acesso. Confira o token e as permissões.':code==='resultado_incerto'?'Não foi possível confirmar o resultado. Confira o WhatsApp antes de enviar novamente.':'A Meta não aceitou o teste. Confira o modelo aprovado, o número autorizado e as credenciais.'},502);
 }
}
