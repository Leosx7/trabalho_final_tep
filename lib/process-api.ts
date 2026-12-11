import {downloadActionResponse,readActionResponse,reviewActionResponse,submitActionResponse} from './process-action-response';
import type {FileBucket} from './workspace-api';
import {saveClientProperty} from './client-property';
import {getClientSession} from './client-auth';
import {workflowNotifications} from './notification-service';
import type { Database } from './reservations-api';
import { hashPassword, verifyPassword } from './admin-auth';
import { canAccessClients } from './workspace-config';
import { cleanText, mutationOrigin, pagination, pageParams, readJson, transaction } from './db-utils';

type ProcessUpdate={id:string;stage_title:string|null;status:string|null;message:string;created_at:string};
type Actor={username:string;sections:readonly string[]}|null;
type Account={client_id:string;username:string;password_hash:string;initial_completed:number;disabled:number;version:number;name:string;selfRegistered?:boolean};
const COOKIE='__Host-mega_process',SECONDS=8*60*60;
const enc=new TextEncoder();
const json=(data:unknown,status=200,headers:Record<string,string>={})=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie',...headers}});
const statuses=['pendente','em_andamento','concluido'];
const paragraph=(v:unknown,max:number)=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=max&&!/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v)?v.trim():null;
const b64=(bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const un64=(s:string)=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
async function sign(text:string,secret:string){const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode(text)));}
async function issue(account:Account,secret:string,now:number){
 const payload=b64(enc.encode(JSON.stringify({v:1,id:account.client_id,version:account.version,exp:Math.floor(now/1000)+SECONDS})));
 return `${COOKIE}=${payload}.${b64(await sign('process:'+payload,secret))}; Path=/; Max-Age=${SECONDS}; HttpOnly; Secure; SameSite=Strict`;
}
const clearCookie=()=>`${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;
export async function getProcessSession(request:Request,db:Database,secret:string,now:number,clientSecret=''):Promise<Account|null>{
 try{
 const identity=await getClientSession(request,clientSecret,now);
 if(identity){
  // Prefer the current signed account over a legacy process cookie from another login.
  if(!identity.emailVerified||!identity.id.startsWith('supabase:'))return null;
  const clients=(await db.prepare(`SELECT c.id,c.name,COALESCE(a.disabled,0) disabled FROM workspace_clients c LEFT JOIN process_accounts a ON a.client_id=c.id WHERE c.deleted_at IS NULL AND lower(trim(c.email))=? LIMIT 2`).bind(identity.email.trim().toLowerCase()).all<{id:string;name:string;disabled:number}>()).results;
  // Missing or shared emails fail closed. Resolve again on each read so corrections,
  // deletion and administrator blocks take effect without waiting for cookie expiry.
  if(clients.length!==1||clients[0].disabled)return null;
  return {client_id:clients[0].id,name:clients[0].name,username:'',password_hash:'',initial_completed:1,disabled:0,version:0,selfRegistered:true};
 }
 const cookie=(request.headers.get('cookie')??'').split(';').map(s=>s.trim()).find(s=>s.startsWith(COOKIE+'='))?.slice(COOKIE.length+1)??'';
 const [payload,supplied,...extra]=cookie.split('.');if(!payload||!supplied||extra.length||secret.length<32)return null;
 const expected=await sign('process:'+payload,secret),sig=un64(supplied);if(sig.length!==expected.length)return null;let diff=0;for(let i=0;i<sig.length;i++)diff|=sig[i]^expected[i];if(diff)return null;
 const data=JSON.parse(new TextDecoder().decode(un64(payload)));if(data.v!==1||typeof data.id!=='string'||data.id.length>80||!Number.isInteger(data.version)||!Number.isInteger(data.exp)||data.exp<=now/1000||data.exp>now/1000+SECONDS+300)return null;
 const account=await db.prepare('SELECT a.*,c.name FROM process_accounts a JOIN workspace_clients c ON c.id=a.client_id WHERE a.client_id=? AND a.disabled=0 AND c.deleted_at IS NULL').bind(data.id).first<Account>();
 return account?.version===data.version?account:null;
 }catch{return null;}
}
async function rateLimit(request:Request,db:Database,secret:string,now:number){
 const digest=b64(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(secret+':process:'+ (request.headers.get('cf-connecting-ip')??'unknown')))));
 const window=Math.floor(now/900000)*900000;
 const allowed=await db.prepare(`INSERT INTO rate_limits (key,window_start,attempts) VALUES (?,?,1) ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN rate_limits.window_start<excluded.window_start THEN 1 ELSE rate_limits.attempts+1 END,window_start=excluded.window_start WHERE rate_limits.window_start<excluded.window_start OR rate_limits.attempts<5 RETURNING attempts`).bind('process:'+digest,window).first();return allowed?'process:'+digest:null;
}
async function detail(db:Database,clientId:string,url:URL,admin=false){
 const {page,pageSize}=pageParams(url);
 const client=await db.prepare('SELECT id,name,terrain_description,construction_progress,property_version,process_client_action,process_client_action_version,process_client_action_attachment FROM workspace_clients WHERE id=? AND deleted_at IS NULL').bind(clientId).first<{id:string;name:string;terrain_description:string;construction_progress:number|null;property_version:number;process_client_action:string;process_client_action_version:number;process_client_action_attachment:number}>();
 if(!client)return null;
 const {process_client_action:clientAction,process_client_action_version:clientActionVersion,process_client_action_attachment:attachment,...property}=client;
 const stages=(await db.prepare(`SELECT t.id,t.title,t.description,t.position,t.version,COALESCE(s.status,'pendente') status,COALESCE(s.version,0) state_version FROM process_stages t LEFT JOIN process_states s ON s.stage_id=t.id AND s.client_id=? WHERE t.archived=0 ORDER BY t.position,t.id`).bind(clientId).all()).results;
 const count=await db.prepare('SELECT COUNT(*) total FROM process_updates WHERE client_id=?').bind(clientId).first<{total:number}>();const paging=pagination(count?.total??0,page,pageSize);
 const updatesQuery='SELECT id,stage_title,status,message,created_at FROM process_updates WHERE client_id=? ORDER BY created_at DESC,rowid DESC';
 const updates=(await db.prepare(updatesQuery+' LIMIT ? OFFSET ?').bind(clientId,pageSize,(paging.page-1)*pageSize).all<ProcessUpdate>()).results;
 const latestUpdate=paging.page===1?updates[0]??null:await db.prepare(updatesQuery+' LIMIT 1').bind(clientId).first<ProcessUpdate>();
 const account=admin?await db.prepare('SELECT username,initial_completed,disabled FROM process_accounts WHERE client_id=?').bind(clientId).first():undefined;
 const actionResponse=attachment?await readActionResponse(db,clientId,clientActionVersion):null;
 return {client:property,stages,updates,pagination:paging,latestUpdate,clientAction,
  clientActionAttachment:attachment===1,actionResponse,
  ...(admin?{account,clientActionVersion}:attachment?{clientActionVersion}:{})};
}
function audit(db:Database,actor:string,description:string,now:number){return db.prepare("INSERT INTO activity_logs (id,username,action,module,description,created_at) VALUES (?,?,'Edição','Processos',?,?)").bind(crypto.randomUUID(),actor,description,new Date(now).toISOString());}

export async function handleProcessApi(request:Request,db:Database|undefined,actor:Actor,secret='',now=Date.now(),clientSecret='',bucket?:FileBucket):Promise<Response>{
 if(!db)return json({error:'Banco temporariamente indisponível.'},503);
 const url=new URL(request.url),path=url.pathname;
 try{
 if(path.startsWith('/api/process-client/')){
  if(request.method!=='GET'&&!mutationOrigin(request,'process-client'))return json({error:'Solicitação não autorizada.'},403);
  if(path==='/api/process-client/logout'&&request.method==='POST')return json({ok:true},200,{'Set-Cookie':clearCookie()});
  if(secret.length<32)return json({error:'Acesso temporariamente indisponível.'},503);
  if(path==='/api/process-client/login'&&request.method==='POST'){
   const rateKey=await rateLimit(request,db,secret,now);if(!rateKey)return json({error:'Muitas tentativas. Aguarde 15 minutos.'},429,{'Retry-After':'900'});
   const input=await readJson(request);const username=typeof input.username==='string'?input.username.trim().toLowerCase():'';
   if(!/^[a-z0-9-]{1,80}$/.test(username)||typeof input.password!=='string'||input.password.length>128)return json({error:'Usuário ou senha inválidos.'},401);
   const account=await db.prepare('SELECT a.*,c.name FROM process_accounts a JOIN workspace_clients c ON c.id=a.client_id WHERE a.username=? AND a.disabled=0 AND c.deleted_at IS NULL').bind(username).first<Account>();
   // Perform the same expensive password derivation for unknown users.
   const valid=account?await verifyPassword(input.password,account.password_hash):await verifyPassword(input.password,'pbkdf2-sha256$100000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
   if(!account||!valid)return json({error:'Usuário ou senha inválidos.'},401);
   await db.prepare('DELETE FROM rate_limits WHERE key=?').bind(rateKey).run();
   return json({ok:true,needsPassword:!account.initial_completed},200,{'Set-Cookie':await issue(account,secret,now)});
  }
  const account=await getProcessSession(request,db,secret,now,clientSecret);
  if(!account){
   const identity=await getClientSession(request,clientSecret,now);
   if(identity&&path==='/api/process-client/me'&&request.method==='GET')return json({needsLink:true,email:identity.email,message:identity.emailVerified?'Não encontramos um processo com acesso disponível para este e-mail. Peça à Mega para conferir o e-mail nos contatos do seu processo.':'Confirme seu e-mail para consultar seu processo. Depois saia e entre novamente.'});
   return json({error:'Entre na sua conta para acompanhar seu processo.'},401);
  }
  if(path==='/api/process-client/password'&&request.method==='POST'){
   if(account.selfRegistered)return json({error:'Use Esqueci minha senha na tela de acesso para alterar a senha da sua conta.'},400);
   const rateKey=await rateLimit(request,db,secret,now);if(!rateKey)return json({error:'Muitas tentativas. Aguarde 15 minutos.'},429);
   const input=await readJson(request);if(typeof input.password!=='string'||input.password.length<10||input.password.length>128||input.password!==input.confirmPassword)return json({error:'Crie e confirme uma senha com pelo menos 10 caracteres.'},400);
   if(await verifyPassword(input.password,account.password_hash))return json({error:'Escolha uma senha diferente da senha inicial.'},400);
   const hash=await hashPassword(input.password);
   const changed=await db.prepare('UPDATE process_accounts SET password_hash=?,initial_completed=1,version=version+1,updated_at=?,updated_by=? WHERE client_id=? AND version=? AND disabled=0 AND EXISTS(SELECT 1 FROM workspace_clients WHERE id=? AND deleted_at IS NULL) RETURNING version').bind(hash,new Date(now).toISOString(),'cliente:'+account.client_id,account.client_id,account.version,account.client_id).first<{version:number}>();
   if(!changed)return json({error:'Acesso alterado. Entre novamente.'},409);
   await db.prepare('DELETE FROM rate_limits WHERE key=?').bind(rateKey).run();
   return json({ok:true},200,{'Set-Cookie':await issue({...account,version:changed.version,initial_completed:1},secret,now)});
  }
  if(path==='/api/process-client/me'&&request.method==='GET'){
   if(!account.initial_completed)return json({needsPassword:true,name:account.name});
   const view=await detail(db,account.client_id,url);return view?json({needsPassword:false,...view}):json({error:'Acesso indisponível. Entre novamente.'},401);
  }
  const actionFile=request.method==='GET'?path.match(/^\/api\/process-client\/action-response\/([a-zA-Z0-9-]{1,80})$/):null;
  const actionSubmit=path==='/api/process-client/action-response'&&request.method==='POST';
  if(actionSubmit||actionFile){
   if(!account.initial_completed)return json({error:'Crie sua nova senha para responder à pendência.'},403);
   return actionFile
    ? await downloadActionResponse(db,bucket,account.client_id,actionFile[1])
    : await submitActionResponse(request,db,bucket,account.client_id,now);
  }
  return json({error:'Operação não permitida.'},405);
 }
 // Only the three named primary administrators may administer processes, even if another user has a generic admin role.
 if(!actor||!canAccessClients(actor.username)||!actor.sections.includes('clientes')||!actor.sections.includes('reservas'))return json({error:'Acesso restrito à administração principal.'},403);
 if(request.method!=='GET'&&!mutationOrigin(request,'process-admin'))return json({error:'Solicitação não autorizada.'},403);
 const base='/api/process-admin';
 if(path===base+'/client-access'&&request.method==='GET'){
  const q=(url.searchParams.get('q')??'').slice(0,160);
  const {page,pageSize}=pageParams(url);
  const where='c.deleted_at IS NULL AND instr(lower(c.name),lower(?))>0';
  const total=await db.prepare('SELECT COUNT(*) total FROM workspace_clients c WHERE '+where).bind(q).first<{total:number}>();
  const paging=pagination(total?.total??0,page,pageSize);
  const clients=(await db.prepare(`SELECT c.id,c.name,a.username,a.initial_completed,a.disabled
   FROM workspace_clients c LEFT JOIN process_accounts a ON a.client_id=c.id
   WHERE ${where} ORDER BY c.name COLLATE NOCASE,c.id LIMIT ? OFFSET ?`)
   .bind(q,pageSize,(paging.page-1)*pageSize).all()).results;
  return json({clients,pagination:paging});
 }
 if(path===base+'/client-access'&&request.method==='POST'){
  if(secret.length<32)return json({error:'Acesso temporariamente indisponível.'},503);
  const input=await readJson(request);
  if(typeof input.clientId!=='string'||! /^[a-zA-Z0-9-]{1,80}$/.test(input.clientId))return json({error:'Selecione um cliente válido.'},400);
  const clientId=input.clientId;
  if(!await db.prepare('SELECT id FROM workspace_clients WHERE id=? AND deleted_at IS NULL').bind(clientId).first())return json({error:'Cliente não encontrado.'},404);
  const username='cliente-'+crypto.randomUUID().replace(/-/g,'').slice(0,12);
  const password=b64(crypto.getRandomValues(new Uint8Array(18)))+'aA1!';
  const hash=await hashPassword(password),id=crypto.randomUUID(),date=new Date(now).toISOString();
  await transaction(db,[
   db.prepare(`INSERT INTO process_accounts(client_id,username,password_hash,updated_at,updated_by)
    SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM workspace_clients WHERE id=? AND deleted_at IS NULL)
    ON CONFLICT(client_id) DO NOTHING`).bind(clientId,username,hash,date,actor.username,clientId),
   db.prepare(`INSERT INTO activity_logs(id,username,action,module,description,created_at)
    SELECT ?,?,'Criação','Acessos dos clientes',?,? WHERE EXISTS(SELECT 1 FROM process_accounts WHERE client_id=? AND username=? AND password_hash=?)`)
    .bind(id,actor.username,'Login criado para o cliente '+clientId,date,clientId,username,hash),
  ]);
  if(!await db.prepare('SELECT client_id FROM process_accounts WHERE client_id=? AND username=? AND password_hash=?').bind(clientId,username,hash).first())
   return json({error:'Este cliente já possui login ou foi excluído. Atualize a lista. Para redefinir a senha, abra o acompanhamento.'},409);
  return json({username,password,loginPath:'/login',message:'Senha inicial exibida somente agora. O cliente deverá alterá-la no primeiro acesso.'},201);
 }
 if(path===base+'/clients'&&request.method==='GET'){
  const q=(url.searchParams.get('q')??'').slice(0,160);
  const {page,pageSize}=pageParams(url);const where="deleted_at IS NULL AND instr(lower(name),lower(?))>0";
  const total=await db.prepare('SELECT COUNT(*) total FROM workspace_clients WHERE '+where).bind(q).first<{total:number}>();const paging=pagination(total?.total??0,page,pageSize);
  const clients=(await db.prepare(`SELECT id,name,(SELECT COUNT(*) FROM process_states s JOIN process_stages t ON t.id=s.stage_id WHERE s.client_id=c.id AND t.archived=0 AND s.status='concluido') completed,(SELECT COUNT(*) FROM process_stages WHERE archived=0) total,(SELECT t.title FROM process_stages t JOIN process_states s ON s.stage_id=t.id WHERE s.client_id=c.id AND t.archived=0 AND s.status='em_andamento' ORDER BY t.position,t.id LIMIT 1) current_stage,EXISTS(SELECT 1 FROM process_action_responses r WHERE r.client_id=c.id
   AND r.action_version=c.process_client_action_version AND r.status='em_analise' AND c.process_client_action_attachment=1) awaiting_review
   FROM workspace_clients c WHERE ${where} ORDER BY name COLLATE NOCASE,id LIMIT ? OFFSET ?`).bind(q,pageSize,(paging.page-1)*pageSize).all()).results;
  return json({clients,pagination:paging});
 }
 if(path===base+'/stages'&&request.method==='GET')return json({stages:(await db.prepare('SELECT * FROM process_stages ORDER BY archived,position,id').all()).results});
 if(path===base+'/stages'&&['POST','PATCH'].includes(request.method)){
  const input=await readJson(request);const title=cleanText(input.title,160);const description=input.description===''?'':paragraph(input.description,1000);const position=input.position;
  if(!title||description===null||!Number.isInteger(position)||position<1||position>999||![undefined,0,1].includes(input.archived))return json({error:'Informe o nome, a descrição e uma ordem de 1 a 999.'},400);
  const date=new Date(now).toISOString();
  if(request.method==='POST'){
   const count=await db.prepare('SELECT COUNT(*) total FROM process_stages').first<{total:number}>();if((count?.total??0)>=200)return json({error:'Limite de 200 etapas. Edite ou restaure uma existente.'},400);
   const id=crypto.randomUUID();await transaction(db,[db.prepare('INSERT INTO process_stages (id,title,description,position,updated_at,updated_by) VALUES (?,?,?,?,?,?)').bind(id,title,description,position,date,actor.username),audit(db,actor.username,'Etapa criada: '+title,now)]);return json({id},201);
  }
  if(typeof input.id!=='string'||!Number.isInteger(input.version))return json({error:'Etapa inválida.'},400);
  const row=await db.prepare('UPDATE process_stages SET title=?,description=?,position=?,archived=?,version=version+1,updated_at=?,updated_by=? WHERE id=? AND version=? RETURNING id').bind(title,description,position,input.archived??0,date,actor.username,input.id,input.version).first();
  if(!row)return json({error:'A etapa foi alterada por outra pessoa. Atualize a página.'},409);return json({ok:true});
 }
 const updateMatch=path.match(/^\/api\/process-admin\/clients\/([a-zA-Z0-9-]{1,80})\/updates\/([a-zA-Z0-9-]{1,80})$/);
 if(updateMatch&&['PATCH','DELETE'].includes(request.method)){
  const input=await readJson(request);const message=request.method==='PATCH'?paragraph(input.message,2000):'';
  if(message===null||typeof input.expectedMessage!=='string'||input.expectedMessage.length>2000)return json({error:'Mensagem inválida.'},400);
  const [_,clientId,id]=updateMatch;const logId=crypto.randomUUID();
  const guard='id=? AND client_id=? AND message=? AND EXISTS(SELECT 1 FROM workspace_clients WHERE id=? AND deleted_at IS NULL)';
  await transaction(db,[
   db.prepare(`INSERT INTO activity_logs (id,username,action,module,description,created_at) SELECT ?,?,?,'Processos',?,? WHERE EXISTS(SELECT 1 FROM process_updates WHERE ${guard})`).bind(logId,actor.username,request.method==='DELETE'?'Exclusão':'Edição','Atualização do cliente '+clientId+' · '+id,new Date(now).toISOString(),id,clientId,input.expectedMessage,clientId),
   request.method==='PATCH'?db.prepare('UPDATE process_updates SET message=? WHERE '+guard).bind(message,id,clientId,input.expectedMessage,clientId):db.prepare('DELETE FROM process_updates WHERE '+guard).bind(id,clientId,input.expectedMessage,clientId)
  ]);
  return await db.prepare('SELECT id FROM activity_logs WHERE id=?').bind(logId).first()?json({ok:true}):json({error:'A atualização foi alterada ou excluída. Recarregue o processo.'},409);
 }
 const progressMatch=path.match(/^\/api\/process-admin\/clients\/([a-zA-Z0-9-]{1,80})\/progress$/);
 if(progressMatch&&request.method==='PATCH')return await saveClientProperty(request,db,progressMatch[1],actor.username,true);
 const actionResponse=path.match(/^\/api\/process-admin\/clients\/([a-zA-Z0-9-]{1,80})\/action-response\/([a-zA-Z0-9-]{1,80})$/);
 if(actionResponse){
  const [,clientId,id]=actionResponse;
  if(request.method==='GET')return await downloadActionResponse(db,bucket,clientId,id);
  if(request.method==='PATCH')return await reviewActionResponse(request,db,clientId,id,actor.username,now);
 }
 const match=path.match(/^\/api\/process-admin\/clients\/([a-zA-Z0-9-]{1,80})(?:\/(updates|access|client-action))?$/);
 if(!match)return json({error:'Operação não encontrada.'},404);
 const clientId=match[1],action=match[2];
 const client=await db.prepare('SELECT id,name,terrain_description,construction_progress,property_version FROM workspace_clients WHERE id=? AND deleted_at IS NULL').bind(clientId).first<{id:string;name:string}>();if(!client)return json({error:'Cliente não encontrado.'},404);
 if(!action&&request.method==='GET')return json(await detail(db,clientId,url,true));
 if(action==='client-action'&&request.method==='PATCH'){
  const input=await readJson(request);
  const message=typeof input.message==='string'&&input.message.trim()===''?'':paragraph(input.message,500);
  if(message===null||!Number.isInteger(input.version)||input.version<0||
     (input.attachment!==undefined&&typeof input.attachment!=='boolean'))return json({error:'Informe uma orientação de até 500 caracteres.'},400);
  const attachment=message&&input.attachment===true?1:0;
  const row=await db.prepare(`UPDATE workspace_clients SET
   process_client_action_version=process_client_action_version+
    CASE WHEN process_client_action<>? OR process_client_action_attachment<>? THEN 1 ELSE 0 END,
   process_client_action=?,process_client_action_attachment=?
   WHERE id=? AND deleted_at IS NULL AND process_client_action_version=?
   RETURNING process_client_action_version`).bind(message,attachment,message,attachment,clientId,input.version).first();
  return row?json({ok:true}):json({error:'A orientação mudou. Atualize o processo e tente novamente.'},409);
 }
 if(action==='access'&&['POST','DELETE','PATCH'].includes(request.method)){
  if(secret.length<32)return json({error:'Acesso temporariamente indisponível.'},503);
  if(request.method==='PATCH'){
   const input=await readJson(request);
   if(Object.hasOwn(input,'username')){
    const username=typeof input.username==='string'?input.username.trim().toLowerCase():'';
    if(!/^[a-z0-9][a-z0-9-]{2,79}$/.test(username)||typeof input.expectedUsername!=='string'||input.expectedUsername.length>80||Object.keys(input).some(key=>!['username','expectedUsername'].includes(key)))return json({error:'Use de 3 a 80 caracteres: letras sem acentos, números e hífen. Não use e-mail ou espaços.'},400);
    const current=await db.prepare('SELECT username FROM process_accounts WHERE client_id=?').bind(clientId).first<{username:string}>();
    if(!current)return json({error:'Crie o acesso opcional antes de editar o usuário.'},409);
    if(current.username!==input.expectedUsername)return json({error:'O usuário foi alterado por outra pessoa. Atualize o processo.'},409);
    if(username===current.username)return json({ok:true,username});
    if(await db.prepare('SELECT client_id FROM process_accounts WHERE lower(username)=? AND client_id<>?').bind(username,clientId).first())return json({error:'Este usuário já está em uso. Escolha outro.'},409);
    try{
     const row=await db.prepare('UPDATE process_accounts SET username=?,version=version+1,updated_at=?,updated_by=? WHERE client_id=? AND username=? AND EXISTS(SELECT 1 FROM workspace_clients WHERE id=? AND deleted_at IS NULL) RETURNING username').bind(username,new Date(now).toISOString(),actor.username,clientId,input.expectedUsername,clientId).first<{username:string}>();
     return row?json({ok:true,username:row.username}):json({error:'O acesso foi alterado. Atualize o processo.'},409);
    }catch(e){if(/unique/i.test(String(e)))return json({error:'Este usuário já está em uso. Escolha outro.'},409);throw e;}
   }
   if(input.enabled!==true||Object.keys(input).some(key=>key!=='enabled'))return json({error:'Solicitação inválida.'},400);
   await db.prepare('UPDATE process_accounts SET disabled=0,version=version+1,updated_at=?,updated_by=? WHERE client_id=?').bind(new Date(now).toISOString(),actor.username,clientId).run();
   return json({ok:true});
  }
  if(request.method==='DELETE'){
   const row=await db.prepare(`INSERT INTO process_accounts(client_id,username,password_hash,initial_completed,disabled,updated_at,updated_by) VALUES (?,?,?,1,1,?,?) ON CONFLICT(client_id) DO UPDATE SET disabled=1,version=process_accounts.version+1,updated_at=excluded.updated_at,updated_by=excluded.updated_by RETURNING client_id`).bind(clientId,'bloqueado-'+crypto.randomUUID(), 'disabled',new Date(now).toISOString(),actor.username).first();return row?json({ok:true}):json({error:'Não foi possível bloquear este acesso.'},409);
  }
  const bytes=crypto.getRandomValues(new Uint8Array(10));const password=Array.from(bytes,b=>String(b%10)).join('');
  const hash=await hashPassword(password);const username='cliente-'+crypto.randomUUID().replace(/-/g,'').slice(0,12);
  const result=await db.prepare(`INSERT INTO process_accounts (client_id,username,password_hash,updated_at,updated_by) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM workspace_clients WHERE id=? AND deleted_at IS NULL) ON CONFLICT(client_id) DO UPDATE SET password_hash=excluded.password_hash,initial_completed=0,disabled=0,version=process_accounts.version+1,updated_at=excluded.updated_at,updated_by=excluded.updated_by RETURNING username`).bind(clientId,username,hash,new Date(now).toISOString(),actor.username,clientId).first<{username:string}>();
  if(!result)return json({error:'Cliente excluído. Atualize a página.'},409);
  return json({username:result.username,password,loginPath:'/acompanhar',message:'Senha inicial exibida somente agora. O cliente deverá alterá-la no primeiro acesso.'});
 }
 if(action==='updates'&&request.method==='POST'){
  const input=await readJson(request);const message=paragraph(input.message,2000);if(!message)return json({error:'Escreva a atualização para o cliente (até 2.000 caracteres).'},400);
  const id=crypto.randomUUID(),date=new Date(now).toISOString();
  if(input.stageId){
   if(typeof input.stageId!=='string'||!statuses.includes(input.status)||!Number.isInteger(input.version)||input.version<0)return json({error:'Etapa ou situação inválida.'},400);
   const stage=await db.prepare('SELECT title FROM process_stages WHERE id=? AND archived=0').bind(input.stageId).first<{title:string}>();if(!stage)return json({error:'Etapa não encontrada. Atualize a página.'},409);
   await transaction(db,[
    db.prepare(`INSERT INTO process_states (client_id,stage_id,status,last_update_id) SELECT ?,?,?,? WHERE ?=0 AND EXISTS(SELECT 1 FROM workspace_clients WHERE id=? AND deleted_at IS NULL) AND EXISTS(SELECT 1 FROM process_stages WHERE id=? AND archived=0) ON CONFLICT(client_id,stage_id) DO NOTHING`).bind(clientId,input.stageId,input.status,id,input.version,clientId,input.stageId),
    db.prepare(`UPDATE process_states SET status=?,version=version+1,last_update_id=? WHERE client_id=? AND stage_id=? AND version=? AND ?>0 AND EXISTS(SELECT 1 FROM workspace_clients WHERE id=? AND deleted_at IS NULL) AND EXISTS(SELECT 1 FROM process_stages WHERE id=? AND archived=0)`).bind(input.status,id,clientId,input.stageId,input.version,input.version,clientId,input.stageId),
    db.prepare(`INSERT INTO process_updates (id,client_id,stage_id,stage_title,status,message,created_at,created_by) SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM process_states WHERE client_id=? AND stage_id=? AND last_update_id=?)`).bind(id,clientId,input.stageId,stage.title,input.status,message,date,actor.username,clientId,input.stageId,id),
    ...workflowNotifications(db,clientId,null,'process:'+id,'Processo atualizado: '+stage.title+' — '+input.status,url.origin,'EXISTS(SELECT 1 FROM process_updates WHERE id=?)',[id])
   ]);
   if(!await db.prepare('SELECT id FROM process_updates WHERE id=?').bind(id).first())return json({error:'O processo foi alterado. Atualize e tente novamente.'},409);
  }else{
   const row=await db.prepare('INSERT INTO process_updates (id,client_id,message,created_at,created_by) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM workspace_clients WHERE id=? AND deleted_at IS NULL) RETURNING id').bind(id,clientId,message,date,actor.username,clientId).first();if(!row)return json({error:'Cliente excluído. Atualize a página.'},409);
  }
  return json({id},201);
 }
 return json({error:'Operação não permitida.'},405);
 }catch{return json({error:'Não foi possível concluir. Confira os dados e tente novamente.'},400);}
}
