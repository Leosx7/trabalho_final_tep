import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {build} from 'esbuild';
const b=await build({entryPoints:['lib/process-api.ts'],bundle:true,platform:'node',format:'esm',write:false});
const {handleProcessApi:handle}=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'));
const secret='process-tests-session-secret-at-least-32-chars';const origin='https://mega.test';
const admin={username:'admin_demo',sections:['clientes','processos','reservas']};
function database(){const sqlite=new DatabaseSync(':memory:');for(const f of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())sqlite.exec(readFileSync('drizzle/'+f,'utf8'));const d={sqlite,prepare(sql){const st=sqlite.prepare(sql);let args=[];return{bind(...v){args=v;return this;},async first(){return st.get(...args)||null;},async all(){return{results:st.all(...args)};},async run(){return st.run(...args);}};},async batch(stmts){sqlite.exec('BEGIN');try{for(const st of stmts)await st.run();sqlite.exec('COMMIT');}catch(e){sqlite.exec('ROLLBACK');throw e;}}};return d;}
function request(path,method='GET',data,cookie='',client=false,ip='test-ip'){return new Request(origin+'/api/process-'+(client?'client/':'admin/')+path,{method,headers:{origin,'x-mega-intent':client?'process-client':'process-admin','content-type':'application/json',cookie,'cf-connecting-ip':ip},body:data===undefined?undefined:JSON.stringify(data)});}
const call=(d,path,method='GET',data,cookie='',client=false,actor=admin,now=Date.now(),ip='test-ip')=>handle(request(path,method,data,cookie,client,ip),d,actor,secret,now);
function addClient(d,id,name='Cliente '+id){d.sqlite.prepare('INSERT INTO workspace_clients (id,name,created_at,created_by) VALUES (?,?,?,?)').run(id,name,'2026-01-01','admin_demo');}
async function addStage(d,title='Primeira etapa',position=1){const r=await call(d,'stages','POST',{title,description:'Descrição da etapa',position});assert.equal(r.status,201);return (await r.json()).id;}
const cookie=r=>r.headers.get('set-cookie').split(';')[0];
async function createLogin(d,id,now=Date.now(),ip='test-ip'){const credentials=await(await call(d,'clients/'+id+'/access','POST',{},'',false,admin,now,ip)).json();const r=await call(d,'login','POST',{username:credentials.username,password:credentials.password},'',true,null,now,ip);assert.equal(r.status,200);assert.equal((await r.json()).needsPassword,true);return{credentials,cookie:cookie(r)};}
test('processes mirror existing/new clients; shared stages preserve each independent progress and archive/restore history',async()=>{const d=database();try{
 addClient(d,'a');const id=await addStage(d);addClient(d,'b');
 let list=await(await call(d,'clients')).json();assert.equal(list.clients.length,2);assert.ok(list.clients.every(c=>c.total===1&&c.completed===0));
 const publish=await call(d,'clients/a/updates','POST',{stageId:id,status:'em_andamento',version:0,message:'Documentação em análise\nAguardando conferência.'});assert.equal(publish.status,201);
 assert.equal((await call(d,'clients/a/updates','POST',{stageId:id,status:'concluido',version:0,message:'Stale overwrite'})).status,409);
 let a=await(await call(d,'clients/a')).json();let other=await(await call(d,'clients/b')).json();assert.equal(a.stages[0].status,'em_andamento');assert.equal(other.stages[0].status,'pendente');assert.equal(other.updates.length,0);
 let stage=(await(await call(d,'stages')).json()).stages[0];assert.equal((await call(d,'stages','PATCH',{...stage,title:'Etapa renomeada',archived:1})).status,200);
 a=await(await call(d,'clients/a')).json();assert.equal(a.stages.length,0);assert.equal(a.updates[0].stage_title,'Primeira etapa');
 stage=(await(await call(d,'stages')).json()).stages[0];await call(d,'stages','PATCH',{...stage,archived:0});a=await(await call(d,'clients/a')).json();assert.equal(a.stages[0].title,'Etapa renomeada');assert.equal(a.stages[0].status,'em_andamento');
 assert.equal((await call(d,'clients/a/updates','POST',{stageId:id,status:'concluido',version:1,message:'Etapa concluída'})).status,201);
 list=await(await call(d,'clients')).json();assert.equal(list.clients.find(c=>c.id==='a').completed,1);assert.equal(list.clients.find(c=>c.id==='b').completed,0);
 assert.equal((await call(d,'stages','PATCH',{...stage,archived:0})).status,409);
 }finally{d.sqlite.close();}});
test('only primary named administrators manage processes; mutations enforce origin and input constraints',async()=>{const d=database();try{
 addClient(d,'a');for(const actor of [null,{username:'projetista_demo',sections:['projetos']},{username:'outsider',sections:['reservas','clientes']},{username:'gestora_demo',sections:['clientes']}])assert.equal((await call(d,'clients','GET',undefined,'',false,actor)).status,403);
 for(const username of ['admin_demo','gestora_demo','gestor_demo'])assert.equal((await call(d,'clients','GET',undefined,'',false,{...admin,username})).status,200);
 const cross=request('stages','POST',{title:'Attack',description:'',position:1});cross.headers.set('origin','https://evil.test');assert.equal((await handle(cross,d,admin,secret)).status,403);
 for(const input of [{title:'',description:'',position:1},{title:'Test',description:'',position:0},{title:'<script>',description:'',position:1}])assert.equal((await call(d,'stages','POST',input)).status,400);
 assert.equal((await call(d,'clients/a/updates','POST',{message:''})).status,400);
 assert.equal((await call(d,'clients/a/updates','POST',{stageId:'missing',status:'em_andamento',version:0,message:'Test'})).status,409);
 }finally{d.sqlite.close();}});
test('client credentials require password replacement, isolate data, prevent writes and revoke old sessions on reset/block/delete',async()=>{const d=database();try{
 addClient(d,'a','Alice');addClient(d,'b','Bob');await addStage(d);
 await call(d,'clients/a/updates','POST',{message:'Somente Alice'});await call(d,'clients/b/updates','POST',{message:'Somente Bob'});
 assert.equal((await call(d,'clients/a/client-action','PATCH',{message:'Envie o comprovante da Alice',version:0})).status,200);
 assert.equal((await call(d,'clients/b/client-action','PATCH',{message:'Envie o contrato do Bob',version:0})).status,200);
 const now=Date.now();const first=await createLogin(d,'a',now,'alice');const second=await createLogin(d,'b',now,'bob');
 assert.match(first.credentials.password,/^\d{10}$/);assert.notEqual(first.credentials.username,second.credentials.username);
 const stored=d.sqlite.prepare('SELECT * FROM process_accounts WHERE client_id=?').get('a');assert.ok(stored.password_hash.startsWith('pbkdf2-sha256$'));assert.ok(!stored.password_hash.includes(first.credentials.password));
 let me=await(await call(d,'me','GET',undefined,first.cookie,true,null,now,'alice')).json();assert.equal(me.needsPassword,true);assert.ok(!('updates'in me));
 assert.equal((await call(d,'password','POST',{password:'short',confirmPassword:'short'},first.cookie,true,null,now,'alice')).status,400);
 assert.equal((await call(d,'password','POST',{password:first.credentials.password,confirmPassword:first.credentials.password},first.cookie,true,null,now,'alice')).status,400);
 const changed=await call(d,'password','POST',{password:'Minha senha pessoal 2026',confirmPassword:'Minha senha pessoal 2026'},first.cookie,true,null,now,'alice');assert.equal(changed.status,200);const personalCookie=cookie(changed);
 me=await(await call(d,'me?clientId=b','GET',undefined,personalCookie,true,null,now,'alice')).json();assert.equal(me.client.name,'Alice');assert.equal(me.updates[0].message,'Somente Alice');assert.equal(me.account,undefined);assert.ok(!JSON.stringify(me).includes('Somente Bob'));
 assert.equal(me.clientAction,'Envie o comprovante da Alice');
 assert.equal(me.clientActionVersion,undefined);
 assert.ok(!JSON.stringify(me).includes('Envie o contrato do Bob'));
 assert.equal((await call(d,'clients/a/client-action','PATCH',{message:'Forjado',version:1},personalCookie,false,null,now)).status,403);
 assert.equal((await call(d,'clients/a/client-action','PATCH',{message:'Texto desatualizado',version:0})).status,409);
 assert.equal((await call(d,'clients/a/client-action','PATCH',{message:'a'.repeat(501),version:1})).status,400);
 assert.equal((await call(d,'clients/a/client-action','PATCH',{message:'',version:1})).status,200);
 const cleared=await(await call(d,'me','GET',undefined,personalCookie,true,null,now)).json();
 assert.equal(cleared.clientAction,'');
 assert.equal((await call(d,'me','GET',undefined,first.cookie,true,null,now)).status,401);
 assert.equal((await call(d,'clients/b','GET',undefined,personalCookie,false,null,now)).status,403);
 assert.equal((await call(d,'updates','POST',{message:'Attack'},personalCookie,true,null,now)).status,405);
 assert.equal((await call(d,'login','POST',{username:first.credentials.username,password:first.credentials.password},'',true,null,now,'old-password')).status,401);
 const reset=await(await call(d,'clients/a/access','POST',{})).json();assert.equal(reset.username,first.credentials.username);assert.equal((await call(d,'me','GET',undefined,personalCookie,true,null,now)).status,401);
 const next=await call(d,'login','POST',{username:reset.username,password:reset.password},'',true,null,now,'reset');assert.equal(next.status,200);
 const resetCookie=cookie(next);await call(d,'clients/a/access','DELETE',{});assert.equal((await call(d,'me','GET',undefined,resetCookie,true,null,now)).status,401);
 d.sqlite.prepare("UPDATE workspace_clients SET deleted_at='2026-01-01',deleted_by='admin_demo' WHERE id='b'").run();assert.equal((await call(d,'me','GET',undefined,second.cookie,true,null,now)).status,401);
 assert.equal((await call(d,'clients/b')).status,404);assert.equal((await call(d,'clients/b/access','POST',{})).status,404);
 const logs=d.sqlite.prepare("SELECT description FROM activity_logs WHERE module='Processos'").all();assert.ok(logs.length>0);assert.ok(!JSON.stringify(logs).includes(reset.password));assert.ok(!JSON.stringify(logs).includes(stored.password_hash));
 }finally{d.sqlite.close();}});
test('updates and clients paginate; corrections/deletions audit changes and protect against lost updates',async()=>{const d=database();try{
 for(let i=0;i<23;i++)addClient(d,'c'+i,'Cliente '+String(i).padStart(2,'0'));
 const one=await(await call(d,'clients?page=1')).json(),two=await(await call(d,'clients?page=2')).json();assert.equal(one.pagination.total,23);assert.equal(one.clients.length,10);assert.equal(new Set([...one.clients,...two.clients].map(c=>c.id)).size,20);
 const filtered=await(await call(d,'clients?q=Cliente%2001')).json();assert.equal(filtered.clients.length,1);
 for(let i=0;i<21;i++)assert.equal((await call(d,'clients/c0/updates','POST',{message:'Atualização '+i},'',false,admin,1000+i*1000)).status,201);
 const detail=await(await call(d,'clients/c0?page=1')).json();assert.equal(detail.pagination.total,21);assert.equal(detail.updates[0].message,'Atualização 20');
 const older=await(await call(d,'clients/c0?page=2')).json();
 assert.equal(older.updates[0].message,'Atualização 10');
 assert.equal(older.latestUpdate.id,detail.updates[0].id);
 const u=detail.updates[0];assert.equal((await call(d,'clients/c0/updates/'+u.id,'PATCH',{expectedMessage:u.message,message:'Corrigida'})).status,200);
 assert.equal((await call(d,'clients/c0/updates/'+u.id,'PATCH',{expectedMessage:u.message,message:'Antiga'})).status,409);
 assert.equal((await call(d,'clients/c0/updates/'+u.id,'DELETE',{expectedMessage:'Corrigida'})).status,200);
 assert.equal((await call(d,'clients/c0/updates/'+u.id,'DELETE',{expectedMessage:'Corrigida'})).status,409);
 assert.equal(d.sqlite.prepare("SELECT COUNT(*) n FROM activity_logs WHERE module='Processos' AND action='Exclusão'").get().n,1);
 }finally{d.sqlite.close();}});
test('login limits attempts and rejects tampered or expired cookies and foreign-origin password changes',async()=>{const d=database();try{
 addClient(d,'a');const now=Date.now();const first=await createLogin(d,'a',now,'valid-user');
 for(let i=0;i<5;i++)assert.equal((await call(d,'login','POST',{username:'unknown',password:'invalid'},'',true,null,now,'attacker')).status,401);
 assert.equal((await call(d,'login','POST',{username:'unknown',password:'invalid'},'',true,null,now,'attacker')).status,429);
 assert.equal((await call(d,'me','GET',undefined,first.cookie+'a',true,null,now)).status,401);
 assert.equal((await call(d,'me','GET',undefined,first.cookie,true,null,now+9*3600000)).status,401);
 const cross=request('password','POST',{password:'long new password',confirmPassword:'long new password'},first.cookie,true);cross.headers.set('origin','https://evil.test');assert.equal((await handle(cross,d,null,secret,now)).status,403);
 }finally{d.sqlite.close();}});

test('dedicated client login management creates hashed credentials once, audits creation and preserves existing access on retries',async()=>{
 const d=database();try{
  addClient(d,'a','Ana');addClient(d,'b','Bruno');addClient(d,'deleted');
  d.sqlite.prepare("UPDATE workspace_clients SET deleted_at='2026-01-01' WHERE id='deleted'").run();
  let r=await call(d,'client-access?q=Ana');assert.equal(r.status,200);
  let data=await r.json();assert.equal(data.clients.length,1);assert.equal(data.clients[0].username,null);
  r=await call(d,'client-access','POST',{clientId:'a'});assert.equal(r.status,201);
  const issued=await r.json();assert.match(issued.username,/^cliente-/);assert.ok(issued.password.length>=20);assert.equal(issued.loginPath,'/login');
  const stored=d.sqlite.prepare("SELECT * FROM process_accounts WHERE client_id='a'").get();assert.notEqual(stored.password_hash,issued.password);
  r=await call(d,'client-access','POST',{clientId:'a'});assert.equal(r.status,409);
  assert.equal(d.sqlite.prepare("SELECT password_hash FROM process_accounts WHERE client_id='a'").get().password_hash,stored.password_hash);
  assert.equal(d.sqlite.prepare("SELECT COUNT(*) n FROM activity_logs WHERE module='Acessos dos clientes'").get().n,1);
  assert.ok(!JSON.stringify(d.sqlite.prepare('SELECT * FROM activity_logs').all()).includes(issued.password));
  data=await(await call(d,'client-access')).json();assert.equal(data.clients.length,2);assert.equal(data.clients[0].username,issued.username);
  assert.ok(!JSON.stringify(data).includes(stored.password_hash));assert.ok(!JSON.stringify(data).includes(issued.password));
  assert.equal((await call(d,'client-access','POST',{clientId:'deleted'})).status,404);
  const login=await call(d,'login','POST',{username:issued.username,password:issued.password},'',true,null);assert.equal(login.status,200);assert.equal((await login.json()).needsPassword,true);
  const changed=await call(d,'password','POST',{password:'SenhaPessoal123!',confirmPassword:'SenhaPessoal123!'},cookie(login),true,null);assert.equal(changed.status,200);
  const own=await call(d,'me','GET',undefined,cookie(changed),true,null);assert.equal(own.status,200);assert.equal((await own.json()).client.id,'a');
 }finally{d.sqlite.close();}
});

test('client login administration rejects unauthorized actors and forged cross-origin creation',async()=>{
 const d=database();try{
  addClient(d,'a');
  for(const actor of [null,{username:'engenheira_demo',sections:['documentos','projetos']},{username:'projetista_demo',sections:['projetos','documentos']},{username:'outsider',sections:admin.sections}]){
   assert.equal((await call(d,'client-access','GET',undefined,'',false,actor)).status,403);
   assert.equal((await call(d,'client-access','POST',{clientId:'a'},'',false,actor)).status,403);
  }
  const foreign=request('client-access','POST',{clientId:'a'});const headers=new Headers(foreign.headers);headers.set('origin','https://evil.test');
  assert.equal((await handle(new Request(foreign,{headers}),d,admin,secret)).status,403);
  assert.equal(d.sqlite.prepare('SELECT COUNT(*) n FROM process_accounts').get().n,0);
 }finally{d.sqlite.close();}
});

const authBundle=await build({entryPoints:['lib/client-auth.ts'],bundle:true,platform:'node',format:'esm',write:false});
const {handleClientAuthApi:selfAuth}=await import('data:text/javascript;base64,'+Buffer.from(authBundle.outputFiles[0].text).toString('base64'));
const financeBundle=await build({entryPoints:['lib/finance-api.ts'],bundle:true,platform:'node',format:'esm',write:false});
const {handleFinanceApi:selfFinance}=await import('data:text/javascript;base64,'+Buffer.from(financeBundle.outputFiles[0].text).toString('base64'));
const clientSecret='self-registration-tests-secret-at-least-32-characters';
async function selfCookie(email,extra={}){
 const original=globalThis.fetch;
 globalThis.fetch=async()=>Response.json({id:'self-test-user',email,email_confirmed_at:'2026-01-01T00:00:00Z',is_anonymous:false,...extra});
 try{const r=await selfAuth(new Request(origin+'/api/auth/session',{method:'POST',headers:{origin,'x-mega-intent':'client-auth',authorization:'Bearer fixture.token'}}),{supabaseUrl:'https://fixture.supabase.co',publishableKey:'sb_publishable_fixture',sessionSecret:clientSecret});assert.equal(r.status,200);return cookie(r);}finally{globalThis.fetch=original;}
}
const selfView=(d,cookie,path='me')=>handle(request(path,'GET',undefined,cookie,true),d,null,secret,Date.now(),clientSecret);
function contact(d,id,email){d.sqlite.prepare('UPDATE workspace_clients SET email=? WHERE id=?').run(email,id);}
test('confirmed email self-registration opens only its own process without creating a manual account',async()=>{
 const d=database();try{
  addClient(d,'self','Cliente certo');addClient(d,'other','Outro cliente');contact(d,'self','  OWNER@example.test  ');contact(d,'other','other@example.test');
  await call(d,'clients/self/updates','POST',{message:'Atualização do próprio cliente'});await call(d,'clients/other/updates','POST',{message:'PRIVATE OTHER UPDATE'});
  const session=await selfCookie('owner@example.test');
  const r=await selfView(d,session,'me?clientId=other');assert.equal(r.status,200);const view=await r.json();assert.equal(view.client.id,'self');assert.equal(view.needsPassword,false);assert.ok(!JSON.stringify(view).includes('PRIVATE OTHER UPDATE'));
  assert.equal(d.sqlite.prepare('SELECT COUNT(*) total FROM process_accounts').get().total,0);
  assert.equal((await handle(request('password','POST',{password:'new-password-fixture',confirmPassword:'new-password-fixture'},session,true),d,null,secret,Date.now(),clientSecret)).status,400);
  assert.equal((await handle(request('clients/other/updates','POST',{message:'attack'},session,false),d,null,secret,Date.now(),clientSecret)).status,403);
 }finally{d.sqlite.close();}
});
test('unconfirmed, anonymous, edited-metadata and tampered sessions cannot claim a process',async()=>{
 const d=database();try{
  addClient(d,'a','PRIVATE CLIENT NAME');contact(d,'a','owner@example.test');
  for(const [email,extra] of [
   ['owner@example.test',{email_confirmed_at:null,user_metadata:{email_verified:true,email_confirmed_at:'2026-01-01',clientId:'a'}}],
   ['owner@example.test',{is_anonymous:true}],
   ['attacker@example.test',{user_metadata:{email:'owner@example.test',clientId:'a',cpf:'12345678900'}}]
  ]){const r=await selfView(d,await selfCookie(email,extra));const text=await r.text();assert.equal(r.status,200);assert.match(text,/needsLink/);assert.ok(!text.includes('PRIVATE CLIENT NAME'));}
  const good=await selfCookie('owner@example.test');assert.equal((await selfView(d,good+'tampered')).status,401);
 }finally{d.sqlite.close();}
});
test('self-registration fails closed for missing or duplicate contacts and revokes reads on correction or deletion',async()=>{
 const d=database();try{
  addClient(d,'a','PRIVATE A');contact(d,'a','owner@example.test');const session=await selfCookie('owner@example.test');
  assert.equal((await selfView(d,session)).status,200);
  addClient(d,'b','PRIVATE B');contact(d,'b','OWNER@example.test');let view=await(await selfView(d,session)).json();assert.equal(view.needsLink,true);assert.ok(!JSON.stringify(view).includes('PRIVATE'));
  contact(d,'b','different@example.test');assert.equal((await(await selfView(d,session)).json()).client.id,'a');
  contact(d,'a','changed@example.test');assert.equal((await(await selfView(d,session)).json()).needsLink,true);
  contact(d,'a','owner@example.test');d.sqlite.prepare("UPDATE workspace_clients SET deleted_at='2026-01-01' WHERE id='a'").run();assert.equal((await(await selfView(d,session)).json()).needsLink,true);
 }finally{d.sqlite.close();}
});
test('administrators can block and release self-registration without generating credentials',async()=>{
 const d=database();try{
  addClient(d,'a');contact(d,'a','owner@example.test');const session=await selfCookie('owner@example.test');
  assert.equal((await call(d,'clients/a/access','DELETE',{})).status,200);
  assert.equal((await(await selfView(d,session)).json()).needsLink,true);
  assert.equal((await call(d,'clients/a/access','PATCH',{enabled:false})).status,400);
  assert.equal((await call(d,'clients/a/access','PATCH',{enabled:true})).status,200);
  assert.equal((await(await selfView(d,session)).json()).client.id,'a');
  const saved=d.sqlite.prepare("SELECT * FROM process_accounts WHERE client_id='a'").get();assert.equal(saved.password_hash,'disabled');
  assert.equal((await call(d,'login','POST',{username:saved.username,password:'disabled'},'',true,null)).status,401);
 }finally{d.sqlite.close();}
});
test('current self-service identity never inherits another clients legacy cookie',async()=>{
 const d=database();try{
  addClient(d,'legacy');const old=await createLogin(d,'legacy');const session=await selfCookie('unmatched@example.test');
  const view=await(await selfView(d,session+'; '+old.cookie)).json();assert.equal(view.needsLink,true);assert.ok(!view.client);
 }finally{d.sqlite.close();}
});
test('self-service finance reads remain scoped to the same client and honor administrator blocks',async()=>{
 const d=database();try{
  addClient(d,'a');addClient(d,'b');contact(d,'a','owner@example.test');
  for(const [id,clientId] of [['mine','a'],['other','b']])d.sqlite.prepare("INSERT INTO faturas(id,client_id,description,valor,vencimento,status,created_at,created_by) VALUES (?,?,?,10000,'2026-12-01','pendente','2026-01-01','admin_demo')").run(id,clientId,id==='mine'?'Minha fatura':'PRIVATE OTHER INVOICE');
  const session=await selfCookie('owner@example.test');const read=()=>selfFinance(new Request(origin+'/api/finance/client?clientId=b',{headers:{cookie:session}}),d,null,{},secret,'',clientSecret);
  let r=await read();assert.equal(r.status,200);assert.deepEqual((await r.json()).invoices.map(i=>i.id),['mine']);
  await call(d,'clients/a/access','DELETE',{});assert.equal((await read()).status,401);
 }finally{d.sqlite.close();}
});

test('manual client username edits preserve password and ownership, revoke old sessions and retain the new username on reset',async()=>{
 const d=database();try{
  addClient(d,'a');const login=await createLogin(d,'a');
  const before=d.sqlite.prepare("SELECT * FROM process_accounts WHERE client_id='a'").get();
  const r=await call(d,'clients/a/access','PATCH',{username:'  Maria-Silva  ',expectedUsername:before.username});assert.equal(r.status,200);assert.equal((await r.json()).username,'maria-silva');
  const after=d.sqlite.prepare("SELECT * FROM process_accounts WHERE client_id='a'").get();
  assert.equal(after.password_hash,before.password_hash);assert.equal(after.initial_completed,before.initial_completed);assert.equal(after.disabled,before.disabled);assert.equal(after.version,before.version+1);assert.equal(after.client_id,'a');
  assert.equal((await call(d,'me','GET',undefined,login.cookie,true,null)).status,401);
  assert.equal((await call(d,'login','POST',{username:before.username,password:login.credentials.password},'',true,null,Date.now(),'old-name')).status,401);
  const newLogin=await call(d,'login','POST',{username:'maria-silva',password:login.credentials.password},'',true,null,Date.now(),'new-name');assert.equal(newLogin.status,200);assert.equal((await newLogin.json()).needsPassword,true);
  const reset=await(await call(d,'clients/a/access','POST',{})).json();assert.equal(reset.username,'maria-silva');
  const logs=d.sqlite.prepare("SELECT description FROM activity_logs WHERE module='Processos' AND description LIKE 'Acesso do cliente atualizado:%'").all();assert.ok(logs.length>0);assert.ok(!JSON.stringify(logs).includes(login.credentials.password));
 }finally{d.sqlite.close();}
});
test('username edits reject duplicates, stale changes, email-like names, missing accounts and unauthorized actors',async()=>{
 const d=database();try{
  addClient(d,'a');addClient(d,'b');addClient(d,'missing');await createLogin(d,'a');await createLogin(d,'b',Date.now(),'second');
  const a=d.sqlite.prepare("SELECT username FROM process_accounts WHERE client_id='a'").get().username;
  const b=d.sqlite.prepare("SELECT username FROM process_accounts WHERE client_id='b'").get().username;
  assert.equal((await call(d,'clients/a/access','PATCH',{username:b.toUpperCase(),expectedUsername:a})).status,409);
  assert.equal((await call(d,'clients/a/access','PATCH',{username:'valid-user',expectedUsername:'old-value'})).status,409);
  for(const username of ['x','invalid name','user@example.test','joão','<script>','x'.repeat(81)])assert.equal((await call(d,'clients/a/access','PATCH',{username,expectedUsername:a})).status,400);
  assert.equal((await call(d,'clients/a/access','PATCH',{username:'valid-user',expectedUsername:a,enabled:true})).status,400);
  assert.equal((await call(d,'clients/missing/access','PATCH',{username:'valid-user',expectedUsername:a})).status,409);
  for(const actor of [null,{username:'projetista_demo',sections:['projetos']},{username:'unknown',sections:admin.sections}])assert.equal((await call(d,'clients/a/access','PATCH',{username:'valid-user',expectedUsername:a},'',false,actor)).status,403);
  const foreign=request('clients/a/access','PATCH',{username:'valid-user',expectedUsername:a});foreign.headers.set('origin','https://foreign.test');assert.equal((await handle(foreign,d,admin,secret)).status,403);
  assert.equal(d.sqlite.prepare("SELECT username FROM process_accounts WHERE client_id='a'").get().username,a);
 }finally{d.sqlite.close();}
});

test('process clients can submit and replace private attachments only on their active request', async () => {
 const db = database();
 const files = new Map();
 const bucket = {
  async put(key, value) { files.set(key, value); },
  async get(key) { return files.has(key) ? {body:new Response(files.get(key)).body} : null; },
  async delete(key) { files.delete(key); },
 };
 const now = Date.now();
 const pdf = '%PDF-1.7\nComprovante de teste';
 const upload = (session, version, {replaceId, name='comprovante.pdf', content=pdf, site=origin}={}) => {
  const form = new FormData();
  form.set('file',new Blob([content]),name);
  form.set('version',String(version));
  if (replaceId) form.set('replaceId',replaceId);
  const req = new Request(origin+'/api/process-client/action-response',{
   method:'POST',body:form,headers:{cookie:session,origin:site,'x-mega-intent':'process-client'},
  });
  return handle(req,db,null,secret,now,'',bucket);
 };
 const privateDownload = (session,id) => handle(request('action-response/'+id,'GET',undefined,session,true),db,null,secret,now,'',bucket);

 try {
  addClient(db,'a','Alice');
  addClient(db,'b','Bob');
  const first = await createLogin(db,'a',now,'alice-upload');
  const second = await createLogin(db,'b',now,'bob-upload');
  const ownPassword = {password:'Minha senha particular 2026',confirmPassword:'Minha senha particular 2026'};
  const alice = cookie(await call(db,'password','POST',ownPassword,first.cookie,true,null,now,'alice-upload'));
  const bob = cookie(await call(db,'password','POST',ownPassword,second.cookie,true,null,now,'bob-upload'));
  assert.equal((await call(db,'clients/a/client-action','PATCH',{message:'Confira seu endereço.',version:0})).status,200);
  assert.equal((await upload(alice,1)).status,409);
  assert.equal((await call(db,'clients/a/client-action','PATCH',{message:'Envie o comprovante de residência.',attachment:true,version:1})).status,200);
  const detail = await (await call(db,'me','GET',undefined,alice,true,null,now)).json();
  assert.equal(detail.clientActionAttachment,true);
  assert.equal(detail.clientActionVersion,2);
  assert.equal(detail.actionResponse,null);
  assert.equal((await upload('',2)).status,401);
  assert.equal((await upload(alice,1)).status,409);
  assert.equal((await upload(bob,2)).status,409);
  assert.equal((await upload(alice,2,{site:'https://outside.test'})).status,403);
  assert.equal((await upload(alice,2,{content:'arquivo com extensão falsa'})).status,400);
  assert.equal(files.size,0);

  const concurrent = await Promise.all([upload(alice,2),upload(alice,2)]);
  assert.deepEqual(concurrent.map(response=>response.status).sort(),[201,409]);
  assert.equal(files.size,1);
  const submitted = await concurrent.find(response=>response.status===201).json();
  assert.equal(submitted.status,'em_analise');
  const download = await privateDownload(alice,submitted.id);
  assert.equal(download.status,200);
  assert.match(download.headers.get('content-disposition'),/^attachment/);
  assert.equal(await download.text(),pdf);
  assert.equal((await privateDownload(bob,submitted.id)).status,404);
  const adminPath = 'clients/a/action-response/'+submitted.id;
  const adminDownload = await handle(request(adminPath),db,admin,secret,now,'',bucket);
  assert.equal(await adminDownload.text(),pdf);
  assert.equal((await call(db,'clients/b/action-response/'+submitted.id,'PATCH',{status:'aceito'})).status,409);
  assert.equal((await call(db,adminPath,'PATCH',{status:'aceito'},alice,false,null,now)).status,403);
  const list = await (await call(db,'clients')).json();
  assert.equal(list.clients.find(client=>client.id==='a').awaiting_review,1);
  assert.equal(list.clients.find(client=>client.id==='b').awaiting_review,0);
  assert.equal((await call(db,adminPath,'PATCH',{status:'corrigir',note:''})).status,400);
  const correction = await (await call(db,adminPath,'PATCH',{status:'corrigir',note:'O endereço está ilegível.'})).json();
  assert.equal(correction.status,'corrigir');
  const returned = await (await call(db,'me','GET',undefined,alice,true,null,now)).json();
  assert.equal(returned.actionResponse.review_note,'O endereço está ilegível.');

  assert.equal((await upload(alice,2)).status,409);
  const rar = new Uint8Array([82,97,114,33,26,7,1,0,0]);
  const resent = await upload(alice,2,{replaceId:submitted.id,name:'comprovantes.rar',content:rar});
  assert.equal(resent.status,201);
  const revised = await resent.json();
  assert.equal(revised.status,'em_analise');
  assert.equal(revised.review_note,'');
  assert.notEqual(revised.id,submitted.id);
  assert.equal(files.size,1);
  assert.equal((await privateDownload(alice,submitted.id)).status,404);
  assert.equal((await call(db,adminPath,'PATCH',{status:'aceito'})).status,409);
  const accepted = await (await call(db,'clients/a/action-response/'+revised.id,'PATCH',{status:'aceito'})).json();
  assert.equal(accepted.status,'aceito');
  assert.equal((await upload(alice,2,{replaceId:revised.id})).status,409);
  assert.equal((await call(db,'clients/a/client-action','PATCH',{message:'Envie o comprovante de residência.',attachment:true,version:2})).status,200);
  const final = await (await call(db,'me','GET',undefined,alice,true,null,now)).json();
  assert.equal(final.actionResponse.status,'aceito');
  assert.equal((await call(db,'clients/a/access','DELETE',{})).status,200);
  assert.equal((await privateDownload(alice,revised.id)).status,401);
 } finally {
  db.sqlite.close();
 }
});
