import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {build} from 'esbuild';
async function load(file){const b=await build({entryPoints:[file],bundle:true,platform:'node',format:'esm',write:false});return import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'));}
const {handleWorkspaceApi:workspace}=await load('lib/workspace-api.ts');
const {handleEngineeringApi:engineering}=await load('lib/engineering-api.ts');
const {handleProcessApi:processApi}=await load('lib/process-api.ts');
const {hashPassword}=await load('lib/admin-auth.ts');
const admin={username:'admin_demo',sections:['reservas','clientes','processos','projetos','engenharia']};
const engineer={username:'engenheira_demo',sections:['clientes','documentos','projetos','engenharia'],role:'equipe'};
const designer={username:'designer',sections:['projetos','engenharia'],role:'projetista'};
const accounts=JSON.stringify([{username:'admin_demo',displayName:'Admin',passwordHash:'unused',sections:admin.sections},{username:'designer',displayName:'Projetista',passwordHash:'unused',sections:designer.sections},{username:'engenheira_demo',displayName:'engenheira_demo',passwordHash:'unused',sections:engineer.sections}]);
const origin='https://mega.test',secret='test-only-process-secret-that-is-long-enough';
function req(area,path,method='GET',data,extra={}){return new Request(origin+'/api/'+area+'/'+path,{method,headers:{origin,'x-mega-intent':area,...(data instanceof FormData?{}:{'content-type':'application/json'}),...extra},body:data===undefined?undefined:data instanceof FormData?data:JSON.stringify(data)});}
function setup(){
 const sqlite=new DatabaseSync(':memory:');sqlite.exec('PRAGMA foreign_keys=ON');for(const f of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())sqlite.exec(readFileSync('drizzle/'+f,'utf8'));
 const db={prepare(sql){const statement=sqlite.prepare(sql);let values=[];return {bind(...v){values=v;return this;},async first(){return statement.get(...values)||null;},async all(){return {results:statement.all(...values)};},async run(){return statement.run(...values);}};},async batch(statements){sqlite.exec('BEGIN');try{for(const s of statements)await s.run();sqlite.exec('COMMIT');}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
 for(const id of ['a','b'])sqlite.prepare('INSERT INTO workspace_clients(id,name,created_at,created_by,designer_username) VALUES(?,?,?,?,?)').run(id,'Cliente '+id,'2026-11-03','admin_demo','designer');
 sqlite.prepare("INSERT INTO team_profiles(username,role,email,phone) VALUES('designer','projetista','designer@example.test','5599999999999')").run();
 sqlite.prepare("INSERT INTO team_profiles(username,role,email,phone) VALUES('engenheira_demo','equipe','engenheira_demo@example.test','5588999999999')").run();
 const objects=new Map();const bucket={async put(key,body){objects.set(key,body);},async get(key){return objects.has(key)?{body:new Response(objects.get(key)).body}:null;},async delete(key){objects.delete(key);}};
 return {db,sqlite,objects,bucket};
}
const call=(c,path,method='GET',data,actor=admin,extra={})=>workspace(req('workspace',path,method,data,extra),c.db,c.bucket,actor);
function fileForm(category='Documentos / Processos',section='clientes',clientId='a',projectId=''){
 const form=new FormData();for(const [key,value] of Object.entries({section,category,clientId,projectId,stage:'Arquivo Pronto',title:'RG do cliente',purpose:'Documento do cliente'}))form.set(key,value);
 form.set('file',new File(['%PDF-1.7\nfixture-only'],'RG.pdf',{type:'application/pdf'}));return form;
}
async function createRequest(c,area='measurements',clientId='a'){
 const form=new FormData();form.set('clientId',clientId);form.set('project','Medição inicial');form.set('description','Conferir as medidas da obra.');form.set('requestKind','measurement');
 for(const name of ['planta.pdf','memoria.pdf'])form.append('attachment',new File(['%PDF-1.7\nfixture-only'],name,{type:'application/pdf'}));
 const result=await engineering(req(area,'projects','POST',form),c.db,admin,accounts,{},c.bucket);assert.equal(result.status,201,JSON.stringify(await result.clone().json()));return (await result.json()).id;
}
test('terrain/progress are authorized, versioned, audited and visible only in the owning client process',async()=>{
 const c=setup();try{
  let response=await call(c,'clients/a/details');assert.equal(response.status,200);const original=(await response.json()).client;assert.equal(original.construction_progress,null);
  const input={terrainDescription:"Terreno D'Ávila, 10 × 25 m\nEsquina",constructionProgress:45,expectedVersion:1};
  response=await call(c,'clients/a/details','PATCH',input);assert.equal(response.status,200);assert.equal((await response.json()).client.property_version,2);
  assert.equal((await call(c,'clients/a/details','PATCH',input)).status,409);
  const malformed=new Request(origin+'/api/workspace/clients/a/details',{method:'PATCH',headers:{origin,'x-mega-intent':'workspace','content-type':'application/json'},body:'{invalid'});assert.equal((await workspace(malformed,c.db,c.bucket,admin)).status,400);
  assert.equal((await call(c,'clients/a/details','PATCH',{...input,expectedVersion:2,constructionProgress:101})).status,400);
  assert.equal((await call(c,'clients/a/details','PATCH',{...input,expectedVersion:2,constructionProgress:1.5})).status,400);
  assert.equal((await call(c,'clients/a/details','PATCH',{...input,expectedVersion:2},designer)).status,403);
  assert.equal((await call(c,'clients/a/details','PATCH',{...input,expectedVersion:2},admin,{origin:'https://foreign.test'})).status,403);
  assert.throws(()=>c.sqlite.prepare('UPDATE workspace_clients SET construction_progress=101 WHERE id=?').run('a'));
  response=await processApi(req('process-admin','clients/a/progress','PATCH',{constructionProgress:0,expectedVersion:2}),c.db,admin,secret);assert.equal(response.status,200);
  assert.equal(c.sqlite.prepare('SELECT terrain_description FROM workspace_clients WHERE id=?').get('a').terrain_description,input.terrainDescription);
  const hash=await hashPassword('Client-initial-password');
  c.sqlite.prepare("INSERT INTO process_accounts(client_id,username,password_hash,initial_completed,updated_at,updated_by) VALUES('a','client-a',?,1,'2026-11-03','admin_demo')").run(hash);
  response=await processApi(req('process-client','login','POST',{username:'client-a',password:'Client-initial-password'}),c.db,null,secret);assert.equal(response.status,200);
  const cookie=response.headers.get('set-cookie').split(';')[0];
  response=await processApi(req('process-client','me?clientId=b','GET',undefined,{cookie}),c.db,null,secret);const detail=await response.json();assert.equal(detail.client.id,'a');assert.equal(detail.client.construction_progress,0);
  assert.equal(c.sqlite.prepare('SELECT construction_progress FROM workspace_clients WHERE id=?').get('b').construction_progress,null);
  assert.equal(c.sqlite.prepare("SELECT count(*) n FROM activity_logs WHERE module='Clientes'").get().n,2);
 }finally{c.sqlite.close();}
});
test('legacy documents move to private category prefixes without losing content, IDs or sibling files',async()=>{
 const c=setup();try{
  let r=await call(c,'files','POST',fileForm());assert.equal(r.status,201);const {id}=await r.json();
  r=await call(c,'files','POST',fileForm('Documentos / Processos','clientes','b'));assert.equal(r.status,201);const other=(await r.json()).id;
  const before=c.sqlite.prepare('SELECT * FROM workspace_files WHERE id=?').get(id);const originalBody=c.objects.get(before.object_key);
  r=await call(c,'files/'+id+'/category','PATCH',{category:'personal',revision:before.created_at});assert.equal(r.status,200);
  const moved=c.sqlite.prepare('SELECT * FROM workspace_files WHERE id=?').get(id);assert.equal(moved.category,'personal');assert.ok(moved.object_key.startsWith('workspace/clients/a/personal/'));assert.equal(moved.deleted_at,null);assert.deepEqual(c.objects.get(moved.object_key),originalBody);
  r=await call(c,'files/'+id);assert.equal(r.status,200);assert.equal(await r.text(),'%PDF-1.7\nfixture-only');
  assert.equal(c.sqlite.prepare('SELECT category FROM workspace_files WHERE id=?').get(other).category,'Documentos / Processos');
  assert.equal((await call(c,'files/'+id+'/category','PATCH',{category:'contract',revision:before.created_at})).status,409);
  assert.equal((await call(c,'files/'+id+'/category','PATCH',{category:'../../public',revision:moved.updated_at})).status,400);
  assert.equal((await call(c,'files/'+id+'/category','PATCH',{category:'issued',revision:moved.updated_at},designer)).status,403);
  const form=new FormData();form.set('title','RG corrigido');form.set('revision',moved.updated_at);form.set('file',new File(['%PDF-1.7\nreplacement-only'],'RG.pdf',{type:'application/pdf'}));
  assert.equal((await call(c,'files/'+id,'PATCH',form)).status,200);
  assert.ok(c.sqlite.prepare('SELECT object_key FROM workspace_files WHERE id=?').get(id).object_key.startsWith('workspace/clients/a/personal/'));
  assert.equal(c.sqlite.prepare('SELECT count(*) n FROM workspace_files').get().n,2);
  for(const category of ['personal','contract','issued']){r=await call(c,'files','POST',fileForm(category));assert.equal(r.status,201);const row=c.sqlite.prepare('SELECT object_key FROM workspace_files WHERE id=?').get((await r.json()).id);assert.ok(row.object_key.includes('/'+category+'/'));}
 }finally{c.sqlite.close();}
});
test('Engineering/Measurement shares secure forms but isolates records, status edits, files and designer notices',async()=>{
 const c=setup();try{
  const measured=await createRequest(c),project=await createRequest(c,'engineering');
  let r=await engineering(req('measurements','projects'),c.db,engineer,accounts,{},c.bucket);assert.deepEqual((await r.json()).projects.map(p=>p.id),[measured]);
  r=await engineering(req('engineering','projects'),c.db,designer,accounts,{},c.bucket);assert.deepEqual((await r.json()).projects.map(p=>p.id),[project]);
  r=await engineering(req('engineering','projects/'+measured,'PATCH',{status:'concluido',version:1}),c.db,admin,accounts,{},c.bucket);assert.equal(r.status,404);
  r=await engineering(req('measurements','projects/'+measured,'PATCH',{status:'em_andamento',version:1}),c.db,engineer,accounts,{},c.bucket);assert.equal(r.status,200);
  const file=c.sqlite.prepare('SELECT id FROM workspace_files WHERE project_id=? LIMIT 1').get(measured);
  assert.equal((await call(c,'files/'+file.id,'GET',undefined,engineer)).status,200);
  assert.equal((await call(c,'files/'+file.id,'GET',undefined,{...designer,username:'unassigned'})).status,403);
  const invalid=fileForm('Engenharia','engenharia','',measured);invalid.set('file',new File(['unsafe'],'notes.txt',{type:'text/plain'}));assert.equal((await call(c,'files','POST',invalid)).status,400);
  const wrong=fileForm('Projetos arquitetônicos','projetos','',measured);assert.equal((await call(c,'files','POST',wrong)).status,403);
  const notices=c.sqlite.prepare('SELECT recipient_user,destination,message FROM notification_outbox').all();assert.equal(notices.length,4);assert.ok(notices.every(n=>['designer','engenheira_demo'].includes(n.recipient_user)));assert.equal(notices.filter(n=>n.recipient_user==='engenheira_demo').length,2);assert.ok(notices.some(n=>n.message.includes('/administrador/engenharia?project='+measured)));
  assert.equal(c.sqlite.prepare('SELECT request_kind FROM engineering_projects WHERE id=?').get(measured).request_kind,'measurement');
 }finally{c.sqlite.close();}
});
test('the additive migration keeps existing client rows and file references intact',()=>{
 const db=new DatabaseSync(':memory:');try{
  const files=readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort();for(const f of files.filter(f=>!f.startsWith('0009')))db.exec(readFileSync('drizzle/'+f,'utf8'));
  db.prepare("INSERT INTO workspace_clients(id,name,created_at,created_by) VALUES('legacy','Cliente preservado','2026-11-01','admin_demo')").run();
  db.prepare("INSERT INTO workspace_files(id,section,category,stage,client_id,title,name,content_type,size,object_key,created_at,created_by) VALUES('file','clientes','Documentos / Processos','Arquivo Pronto','legacy','RG','RG.pdf','application/pdf',20,'workspace/old-key','2026-11-01','admin_demo')").run();
  db.exec(readFileSync('drizzle/'+files.find(f=>f.startsWith('0009')),'utf8'));
  assert.equal(db.prepare('SELECT name,property_version,construction_progress FROM workspace_clients').get().name,'Cliente preservado');assert.equal(db.prepare('SELECT object_key FROM workspace_files').get().object_key,'workspace/old-key');
 }finally{db.close();}
});

const {handleOperationsApi:operations}=await load('lib/operations-api.ts');
const {handleFinanceApi:financeApi}=await load('lib/finance-api.ts');
const {businessDay,deadlineState,validDueDate}=await load('lib/project-deadline.ts');
const clock=Date.parse('2026-11-04T01:00:00Z');
const operationsCall=(c,path,actor=admin,method='GET')=>operations(new Request(origin+'/api/admin/operations/'+path,{method}),c.db,actor,clock);
function seedRequest(c,id,clientId,status,due,responsible='designer',module='projetos'){
 c.sqlite.prepare('INSERT INTO engineering_projects(id,client_id,title,briefing,responsible,status,due_date,created_at,module) VALUES(?,?,?,?,?,?,?,?,?)').run(id,clientId,'Solicitação '+id,'Descrição',responsible,status,due,'2026-11-01',module);
}
test('operations panel counts only active, actionable records and uses Brazil dates with correct deadline boundaries',async()=>{
 const c=setup();try{
  assert.equal(businessDay(clock),'2026-11-03');assert.equal(deadlineState('em_andamento','2026-11-02',businessDay(clock)),'overdue');
  assert.equal(deadlineState('solicitado','2026-11-03',businessDay(clock)),'soon');assert.equal(deadlineState('solicitado','2026-11-10',businessDay(clock)),'soon');
  assert.equal(deadlineState('solicitado','2026-11-11',businessDay(clock)),'on_time');assert.equal(deadlineState('concluido','2026-01-01',businessDay(clock)),'completed');
  assert.equal(validDueDate('2026-02-30'),false);assert.equal(validDueDate('2028-02-29'),true);
  seedRequest(c,'late','a','em_andamento','2026-11-02');seedRequest(c,'today','b','solicitado','2026-11-03','');seedRequest(c,'done','a','concluido','2026-01-01');seedRequest(c,'measure','a','solicitado','2026-11-10','designer','engenharia');
  c.sqlite.prepare("INSERT INTO workspace_clients(id,name,created_at,created_by,deleted_at) VALUES('gone','Excluído','2026-01-01','admin_demo','2026-11-01')").run();seedRequest(c,'excluded','gone','solicitado','2026-01-01');
  c.sqlite.prepare("INSERT INTO workspace_requirements(id,client_id,title,received,created_at) VALUES('doc','a','RG',0,'2026-01-01'),('received','b','CPF',1,'2026-01-01')").run();
  c.sqlite.prepare("INSERT INTO faturas(id,client_id,description,valor,vencimento,status,created_at,created_by) VALUES('invoice','a','Fatura A',50000,'2026-11-01','pendente','2026-01-01','admin_demo'),('paid','b','Fatura paga',90000,'2026-11-01','pago','2026-01-01','admin_demo'),('draft','a','Rascunho',10000,'2026-11-01','rascunho','2026-01-01','admin_demo')").run();
  c.sqlite.prepare("INSERT INTO workspace_installments(id,client_id,description,amount_cents,due_date,created_at) VALUES('inst','b','Parcela B',10000,'2026-11-02','2026-01-01')").run();
  c.sqlite.prepare("INSERT INTO process_accounts(client_id,username,password_hash,updated_at,updated_by) VALUES('a','cliente-a','never-expose-password-hash','2026-01-01','admin_demo')").run();
  let r=await operationsCall(c,'summary');assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/);const data=await r.json();
  assert.deepEqual(data.totals,{requests:3,overdue:1,soon:2,unassigned:1,documents:1,invoices:1,installments:1,access:1});assert.deepEqual(data.items.map(x=>x.id),['late']);
  r=await operationsCall(c,'summary?filter=soon');assert.deepEqual((await r.json()).items.map(x=>x.id),['today','measure']);
  r=await operationsCall(c,'clients/a');const detail=await r.json();assert.equal(detail.client.id,'a');assert.ok(detail.projects.every(p=>p.id!=='today'&&p.id!=='excluded'));
  assert.equal(detail.finance.pending_cents,50000);assert.equal(detail.installments.pending_cents,0);assert.equal(detail.requirementCounts.pending,1);assert.equal(detail.account.username,'cliente-a');
  assert.ok(!JSON.stringify(detail).includes('never-expose-password-hash'));assert.ok(!JSON.stringify(detail).includes('Parcela B'));
  for(let n=0;n<14;n++)c.sqlite.prepare('INSERT INTO workspace_requirements(id,client_id,title,created_at) VALUES(?,?,?,?)').run('extra'+n,'a','Documento '+n,'2026-01-01');
  r=await operationsCall(c,'summary?filter=documents&page=2');const paged=await r.json();assert.equal(paged.pagination.total,15);assert.equal(paged.items.length,5);
  assert.equal((await operationsCall(c,'summary?filter=forged')).status,400);assert.equal((await operationsCall(c,'clients/gone')).status,404);
  c.sqlite.prepare("UPDATE workspace_clients SET deleted_at='2026-11-03' WHERE id='a'").run();assert.equal((await operationsCall(c,'clients/a')).status,404);
  r=await operationsCall(c,'summary');assert.equal((await r.json()).totals.overdue,0);
 }finally{c.sqlite.close();}
});
test('operations summary and full client records reject clients, designers and forged generic administrators',async()=>{
 const c=setup();try{
  for(const actor of [null,designer,{username:'engenheira_demo',sections:['documentos','projetos']},{username:'outsider',sections:admin.sections},{username:'admin_demo',sections:['reservas']}]){
   assert.equal((await operationsCall(c,'summary',actor)).status,403);assert.equal((await operationsCall(c,'clients/a',actor)).status,403);
  }
  assert.equal((await operationsCall(c,'summary',admin,'POST')).status,405);
 }finally{c.sqlite.close();}
});
test('request planning validates dates and assignees, preserves status, prevents stale writes and retains project isolation',async()=>{
 const c=setup();try{
  const id=await createRequest(c,'engineering','a'),other=await createRequest(c,'engineering','b');
  const patch=(input,actor=admin,extra={})=>engineering(req('engineering','projects/'+id,'PATCH',input,extra),c.db,actor,accounts,{},c.bucket);
  assert.equal((await patch({version:1,dueDate:'2026-02-30'})).status,400);
  assert.equal((await patch({version:1,dueDate:'2026-11-03'},designer)).status,403);
  assert.equal((await patch({version:1,responsible:'admin_demo'})).status,400);
  assert.equal((await patch({version:1,dueDate:'2026-11-03'},{...admin},{origin:'https://evil.test'})).status,403);
  assert.equal((await patch({version:1,dueDate:'2026-11-03',responsible:'designer'})).status,200);
  let row=c.sqlite.prepare('SELECT * FROM engineering_projects WHERE id=?').get(id);assert.equal(row.status,'solicitado');assert.equal(row.due_date,'2026-11-03');assert.equal(row.version,2);
  assert.equal((await patch({version:1,dueDate:'2026-11-05'})).status,409);
  assert.equal((await patch({version:2,dueDate:'',responsible:''})).status,200);row=c.sqlite.prepare('SELECT * FROM engineering_projects WHERE id=?').get(id);assert.equal(row.due_date,null);assert.equal(row.responsible,'');
  assert.equal((await patch({version:3,status:'concluido'},designer)).status,404);
  assert.equal((await patch({version:3,status:'em_andamento',responsible:'designer'})).status,200);
  const filtered=await engineering(req('engineering','projects?clientId=a'),c.db,admin,accounts,{},c.bucket);assert.deepEqual((await filtered.json()).projects.map(p=>p.id),[id]);
  assert.ok(c.sqlite.prepare('SELECT id FROM engineering_projects WHERE id=?').get(other));
  assert.equal(c.sqlite.prepare("SELECT count(*) n FROM activity_logs WHERE module='Projetos'").get().n,3);
 }finally{c.sqlite.close();}
});
test('client-scoped finance only returns that client and keeps the public client endpoint protected',async()=>{
 const c=setup();try{
  for(const id of ['a','b'])c.sqlite.prepare('INSERT INTO faturas(id,client_id,description,valor,vencimento,created_at,created_by) VALUES(?,?,?,?,?,?,?)').run(id,id,'Fatura '+id,10000,'2026-12-01','2026-11-01','admin_demo');
  const r=await financeApi(req('finance','admin?clientId=a'),c.db,admin,{});assert.equal(r.status,200);const data=await r.json();assert.deepEqual(data.invoices.map(f=>f.id),['a']);assert.deepEqual(data.clients.map(c=>c.id),['a']);
  assert.equal((await financeApi(req('finance','admin?clientId=a'),c.db,designer,{})).status,403);
  assert.equal((await financeApi(req('finance','client?clientId=b'),c.db,null,{},secret)).status,401);
 }finally{c.sqlite.close();}
});

test('new requests accept an initial planned date and explicit assignee without moving or dropping attachments',async()=>{
 const c=setup();try{
  const send=async(date,responsible)=>{const form=new FormData();form.set('clientId','a');form.set('project','Projeto com planejamento');form.set('description','Solicitação planejada.');form.set('dueDate',date);form.set('responsible',responsible);form.append('attachment',new File(['%PDF-1.7\nfixture'],'planta.pdf'));return engineering(req('engineering','projects','POST',form),c.db,admin,accounts,{},c.bucket);};
  assert.equal((await send('2026-02-30','designer')).status,400);assert.equal(c.objects.size,0);
  assert.equal((await send('2026-11-20','admin_demo')).status,400);assert.equal(c.objects.size,0);
  const r=await send('2026-11-20','designer');assert.equal(r.status,201);const {id}=await r.json();
  const row=c.sqlite.prepare('SELECT due_date,responsible,status FROM engineering_projects WHERE id=?').get(id);assert.equal(row.due_date,'2026-11-20');assert.equal(row.responsible,'designer');assert.equal(row.status,'solicitado');assert.equal(c.objects.size,1);
 }finally{c.sqlite.close();}
});
test('document checklist mutations resolve the dashboard pending category',async()=>{
 const c=setup();try{
  let response=await call(c,'requirements','POST',{clientId:'a',title:'Comprovante de residência'});assert.equal(response.status,201);const {id}=await response.json();
  let summary=await(await operationsCall(c,'summary?filter=documents')).json();assert.equal(summary.totals.documents,1);
  assert.equal((await call(c,'requirements','PATCH',{id,received:true})).status,200);
  summary=await(await operationsCall(c,'summary?filter=documents')).json();assert.equal(summary.totals.documents,0);
  assert.equal((await call(c,'requirements','PATCH',{id,received:false})).status,200);
  summary=await(await operationsCall(c,'summary?filter=documents')).json();assert.equal(summary.totals.documents,1);
 }finally{c.sqlite.close();}
});

const {processNotificationQueue:dispatch,enqueueWeeklyProjectReminders:weekly}=await load('lib/notification-service.ts');
test('Engineering/Measurement belongs to engenheira_demo, including legacy files, and only her contact receives the queued request',async()=>{
 const c=setup();const original=globalThis.fetch;const deliveries=[];try{
  const id=await createRequest(c,'measurements');
  assert.equal(c.sqlite.prepare('SELECT responsible FROM engineering_projects WHERE id=?').get(id).responsible,'engenheira_demo');
  assert.equal((await(await operationsCall(c,'summary')).json()).totals.unassigned,0);
  const rows=c.sqlite.prepare('SELECT recipient_user,destination FROM notification_outbox').all();assert.equal(rows.length,2);assert.ok(rows.every(r=>r.recipient_user==='engenheira_demo'));
  assert.ok(rows.some(r=>r.destination==='engenheira_demo@example.test'));assert.ok(rows.some(r=>r.destination==='5588999999999'));
  const projetista_demo={username:'projetista_demo',sections:['clientes','documentos','projetos','engenharia']};
  assert.equal((await engineering(req('measurements','projects'),c.db,projetista_demo,accounts,{},c.bucket)).status,403);
  assert.equal((await engineering(req('measurements','projects'),c.db,designer,accounts,{},c.bucket)).status,403);
  c.sqlite.prepare("UPDATE engineering_projects SET responsible='designer' WHERE id=?").run(id); // older records keep their history
  const listed=await engineering(req('measurements','projects'),c.db,engineer,accounts,{},c.bucket);const data=await listed.json();assert.equal(data.projects[0].responsible,'engenheira_demo');
  const file=c.sqlite.prepare('SELECT id FROM workspace_files WHERE project_id=? LIMIT 1').get(id);
  assert.equal((await call(c,'files/'+file.id,'GET',undefined,engineer)).status,200);
  assert.equal((await call(c,'files/'+file.id,'GET',undefined,projetista_demo)).status,403);
  c.sqlite.prepare("INSERT INTO notification_outbox(id,event_key,channel,client_id,project_id,recipient_user,destination,message,created_at) VALUES('legacy-notice','request:legacy','email','a',?,'designer','designer@example.test','Old request','2026-01-01')").run(id);
  globalThis.fetch=async(_url,init)=>{deliveries.push(JSON.parse(init.body));return Response.json({});};
  const result=await dispatch(c.db,{NOTIFICATIONS_ENABLED:'true',EMAIL_API_TOKEN:'test',EMAIL_FROM:'test@example.test',WHATSAPP_API_URL:'https://provider.test/send',WHATSAPP_API_TOKEN:'test',WHATSAPP_CONTRACT_CONFIRMED:'true'});
  assert.equal(result.sent,2);assert.equal(result.cancelled,1);assert.ok(deliveries.some(x=>x.to?.[0]==='engenheira_demo@example.test'));assert.ok(deliveries.some(x=>x.phone==='5588999999999'));
  await weekly(c.db,{NOTIFICATIONS_ENABLED:'true'},Date.parse('2026-11-09T12:00:00Z'));assert.equal(c.sqlite.prepare("SELECT COUNT(*) n FROM notification_outbox WHERE event_key LIKE 'project-weekly:%'").get().n,0);
 }finally{globalThis.fetch=original;c.sqlite.close();}
});
test('engenheira_demo and projetista_demo can manage client records with projetista_demo granted all projects but no finance, process administration or measurements',async()=>{
 const c=setup();try{
  seedRequest(c,'peer-project','a','solicitado','2026-12-01','designer');seedRequest(c,'projetista_demo-project','a','solicitado','2026-12-01','projetista_demo');seedRequest(c,'legacy-engineering','a','solicitado','2026-12-01','designer','engenharia');
  for(const actor of [engineer,{username:'projetista_demo',sections:['clientes','documentos','projetos']}, {...engineer,role:'projetista'}]){
   assert.equal((await call(c,'clients','GET',undefined,actor)).status,200);
   assert.equal((await call(c,'clients/a/details','GET',undefined,actor)).status,200);
   const upload=await call(c,'files','POST',fileForm('personal'),actor);assert.equal(upload.status,201);const file=(await upload.json()).id;assert.equal((await call(c,'files/'+file,'GET',undefined,actor)).status,200);
   const profile=await operationsCall(c,'clients/a',actor);assert.equal(profile.status,200);const data=await profile.json();assert.equal(data.finance,null);assert.equal(data.account,null);assert.equal(data.permissions.access,false);
   if(actor.username!=='projetista_demo')assert.ok(!data.projects.some(p=>p.id==='peer-project')); 
   if(actor.username==='projetista_demo'){assert.deepEqual(data.projects.map(p=>p.id).sort(),['peer-project','projetista_demo-project']);assert.equal(data.permissions.engineering,false);}
   else assert.ok(data.projects.some(p=>p.id==='legacy-engineering'));
   assert.equal((await operationsCall(c,'summary',actor)).status,403);
   assert.equal((await financeApi(req('finance','admin'),c.db,actor,{})).status,403);
   assert.equal((await processApi(req('process-admin','client-access','POST',{clientId:'a'}),c.db,actor,secret)).status,403);
  }
 }finally{c.sqlite.close();}
});

const {handleWhatsAppTests}=await load('lib/whatsapp-test-api.ts');
const wa=(c,actor=admin,method='GET',data,env={},extra={})=>handleWhatsAppTests(req('admin','whatsapp-tests',method,data,{'x-mega-intent':'whatsapp-tests',...extra}),c.db,actor,env);
const waEnv={WHATSAPP_TEST_RECIPIENT:'5586999999999',WHATSAPP_TEST_ENABLED:'true',WHATSAPP_TEST_API_URL:'https://graph.facebook.com/v25.0/123456/messages',WHATSAPP_TEST_API_TOKEN:'fixture',WHATSAPP_TEST_NEW_PROJECT_TEMPLATE:'test_new_project',WHATSAPP_TEST_MEASUREMENT_TEMPLATE:'test_measurement',WHATSAPP_TEST_WEEKLY_PROJECT_TEMPLATE:'test_weekly'};
test('WhatsApp tests enforce admin_demo only, same origin and a fixed destination',async()=>{const c=setup();const original=fetch;let calls=0;globalThis.fetch=async()=>{calls++;return Response.json({});};try{
 for(const actor of [null,engineer,designer,{...admin,username:'gestora_demo'},{...admin,username:'gestor_demo'},{username:'admin_demo',sections:['projetos']}])assert.equal((await wa(c,actor)).status,actor?403:401);
 assert.equal((await wa(c,admin,'POST',{event:'new_project',mode:'simulate'},waEnv,{origin:'https://foreign.test'})).status,403);
 for(const extra of [{to:'5511999999999'},{message:'custom'},{url:'https://other.test'}])assert.equal((await wa(c,admin,'POST',{event:'new_project',mode:'send',...extra},waEnv)).status,400);
 for(const event of ['new_project','new_measurement','weekly_project']){const r=await wa(c,admin,'POST',{event,mode:'simulate'},waEnv);assert.equal(r.status,200);assert.equal((await r.json()).mode,'simulated');}
 assert.equal(calls,0);assert.equal(c.sqlite.prepare('SELECT COUNT(*) n FROM notification_outbox').get().n,0);
}finally{globalThis.fetch=original;c.sqlite.close();}});
test('WhatsApp test setup exposes no credentials and never falls back to production',async()=>{const c=setup();const original=fetch;globalThis.fetch=async()=>{throw new Error('must not send');};try{
 const status=await(await wa(c,admin,'GET',undefined,waEnv)).json();assert.equal(status.events.length,4);assert.ok(status.events.every(e=>e.ready));assert.ok(!JSON.stringify(status).includes('fixture'));
 const production={WHATSAPP_API_URL:'https://provider.test/send',WHATSAPP_API_TOKEN:'production',NOTIFICATIONS_ENABLED:'true'};
 assert.equal((await wa(c,admin,'POST',{event:'new_project',mode:'send',requestId:crypto.randomUUID()},production)).status,409);
 assert.equal((await wa(c,admin,'POST',{event:'new_project',mode:'send',requestId:crypto.randomUUID()},{...waEnv,WHATSAPP_TEST_API_URL:'https://other.test/send'})).status,409);
}finally{globalThis.fetch=original;c.sqlite.close();}});
test('real WhatsApp tests use event-specific templates, immutable recipient, replay and rate protection',async()=>{
 for(const [event,template] of [['new_project','test_new_project'],['new_measurement','test_measurement'],['weekly_project','test_weekly']]){const c=setup();const original=fetch;const calls=[];globalThis.fetch=async(url,init)=>{calls.push({url:String(url),...JSON.parse(init.body)});return Response.json({messages:[{id:'fixture-wamid'}]});};try{
 const data={event,mode:'send',requestId:crypto.randomUUID()};const response=await wa(c,admin,'POST',data,waEnv);assert.equal(response.status,200);assert.equal((await response.json()).mode,'sent');
 assert.equal(calls[0].to,waEnv.WHATSAPP_TEST_RECIPIENT);assert.equal(calls[0].template.name,template);assert.equal(calls[0].template.language.code,'pt_BR');assert.equal(calls[0].type,'template');
 assert.equal((await wa(c,admin,'POST',data,waEnv)).status,409);assert.equal((await wa(c,admin,'POST',{...data,requestId:crypto.randomUUID()},waEnv)).status,429);assert.equal(calls.length,1);
 assert.equal(c.sqlite.prepare('SELECT COUNT(*) n FROM notification_outbox').get().n,0);assert.equal(c.sqlite.prepare('SELECT COUNT(*) n FROM engineering_projects').get().n,0);
 }finally{globalThis.fetch=original;c.sqlite.close();}}
});
test('uncertain WhatsApp outcomes are not retried or reported as delivered',async()=>{const c=setup();const original=fetch;let calls=0;globalThis.fetch=async()=>{calls++;throw new Error('network');};try{
 const data={event:'new_project',mode:'send',requestId:crypto.randomUUID()};const r=await wa(c,admin,'POST',data,waEnv);assert.equal(r.status,502);assert.match((await r.json()).error,/confirmar o resultado/);assert.equal((await wa(c,admin,'POST',data,waEnv)).status,409);assert.equal(calls,1);
}finally{globalThis.fetch=original;c.sqlite.close();}});
test('projetista_demo can open every project and its attachments and update status but not planning or measurements',async()=>{const c=setup();try{
 seedRequest(c,'peer','a','solicitado','2026-12-01','designer');seedRequest(c,'unassigned','b','solicitado','2026-12-01','');seedRequest(c,'measurement','a','solicitado','2026-12-01','engenheira_demo','engenharia');
 const form=fileForm('Projetos arquitetônicos','projetos','a','peer');const upload=await call(c,'files','POST',form);assert.equal(upload.status,201);const file=(await upload.json()).id;
 for(const username of ['projetista_demo','projetista_antigo_demo']){const actor={username,sections:['clientes','documentos','projetos']};const listed=await engineering(req('engineering','projects'),c.db,actor);assert.equal(listed.status,200);assert.deepEqual((await listed.json()).projects.map(p=>p.id).sort(),['peer','unassigned']);assert.equal((await call(c,'files/'+file,'GET',undefined,actor)).status,200);
 assert.equal((await engineering(req('engineering','projects/peer','PATCH',{status:'em_andamento',version:username==='projetista_demo'?1:2}),c.db,actor)).status,200);
 assert.equal((await engineering(req('engineering','projects/peer','PATCH',{dueDate:'2026-12-15',version:3}),c.db,actor)).status,403);
 assert.equal((await engineering(req('measurements','projects'),c.db,actor)).status,403);}
 const other=await engineering(req('engineering','projects'),c.db,designer);assert.deepEqual((await other.json()).projects.map(p=>p.id),['peer']);
}finally{c.sqlite.close();}});

test('Meta connection test has its own hello_world template and language while business notices stay blocked',async()=>{const c=setup();const original=fetch;const calls=[];globalThis.fetch=async(url,init)=>{calls.push(JSON.parse(init.body));return Response.json({messages:[{id:'fixture-wamid'}]});};try{
 const env={WHATSAPP_TEST_RECIPIENT:waEnv.WHATSAPP_TEST_RECIPIENT,WHATSAPP_TEST_ENABLED:'true',WHATSAPP_TEST_API_URL:waEnv.WHATSAPP_TEST_API_URL,WHATSAPP_TEST_API_TOKEN:'fixture'};
 const status=await(await wa(c,admin,'GET',undefined,env)).json();assert.deepEqual(status.events.filter(e=>e.ready).map(e=>e.id),['connection']);
 assert.equal((await wa(c,admin,'POST',{event:'new_project',mode:'send',requestId:crypto.randomUUID()},env)).status,409);
 assert.equal((await wa(c,admin,'POST',{event:'connection',mode:'send',requestId:crypto.randomUUID()},env)).status,200);
 assert.equal(calls.length,1);assert.equal(calls[0].template.name,'hello_world');assert.equal(calls[0].template.language.code,'en_US');assert.equal(calls[0].to,env.WHATSAPP_TEST_RECIPIENT);
}finally{globalThis.fetch=original;c.sqlite.close();}});

test('integration requests work in Workers and refuse redirects without forwarding credentials',async()=>{const {apiJson}=await load('lib/notification-service.ts');const original=fetch;let calls=0;globalThis.fetch=async(_url,init)=>{assert.equal(init.redirect,'manual');calls++;return new Response(null,{status:302,headers:{location:'https://foreign.test/collect'}});};try{await assert.rejects(()=>apiJson('https://graph.facebook.com/v25.0/123/messages','fixture',{}),/http_302/);assert.equal(calls,1);}finally{globalThis.fetch=original;}});

const {handleWhatsAppWebhook}=await load('lib/whatsapp-webhook.ts');
const webhookEnv={...waEnv,WHATSAPP_WEBHOOK_VERIFY_TOKEN:'fixture-verify-token',WHATSAPP_WABA_ID:'fixture-waba',WHATSAPP_APP_SECRET:'0123456789abcdef0123456789abcdef',MEGA_DATA_ENCRYPTION_KEY:Buffer.alloc(32,7).toString('base64url')};
const hook=(c,request,env=webhookEnv)=>handleWhatsAppWebhook(request,c.db,env);
const setupHook=(c,method='GET',data,actor=admin,env=webhookEnv,extra={})=>handleWhatsAppTests(req('admin','whatsapp-tests/webhook',method,data,{'x-mega-intent':'whatsapp-tests',...extra}),c.db,actor,env);
async function signedHook(body,secret=webhookEnv.WHATSAPP_APP_SECRET){const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);const signature=Buffer.from(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(body))).toString('hex');return new Request(origin+'/api/whatsapp/webhook',{method:'POST',headers:{'content-type':'application/json','x-hub-signature-256':'sha256='+signature},body});}
const statusPayload=(status='failed',recipient=waEnv.WHATSAPP_TEST_RECIPIENT)=>({object:'whatsapp_business_account',entry:[{id:'fixture-waba',changes:[{field:'messages',value:{metadata:{phone_number_id:'123456'},messages:[{text:{body:'MUST NOT BE SAVED'}}],statuses:[{id:'wamid.fixture',recipient_id:recipient,status,timestamp:'1793790000',errors:[{code:131026,title:'MUST NOT BE SAVED'}]}]}}]}]});
test('webhook handshake validates its own token and does not expose private configuration',async()=>{const c=setup();try{
 for(const token of ['wrong',''])assert.equal((await hook(c,new Request(origin+'/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token='+token+'&hub.challenge=123'))).status,403);
 const r=await hook(c,new Request(origin+'/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=fixture-verify-token&hub.challenge=123'));assert.equal(r.status,200);assert.equal(await r.text(),'123');
 for(const actor of [null,engineer,{...admin,username:'gestora_demo'},{username:'admin_demo',sections:['projetos']}])assert.equal((await setupHook(c,'GET',undefined,actor)).status,actor?403:401);
 const config=await(await setupHook(c)).json();assert.equal(config.secretConfigured,true);assert.ok(!JSON.stringify(config).includes(webhookEnv.WHATSAPP_APP_SECRET));
}finally{c.sqlite.close();}});
test('webhook setup encrypts the app secret, enforces CSRF and never returns it',async()=>{const c=setup();try{
 const env={...webhookEnv,WHATSAPP_APP_SECRET:undefined};assert.equal((await setupHook(c,'POST',{appSecret:webhookEnv.WHATSAPP_APP_SECRET},admin,env,{origin:'https://foreign.test'})).status,403);
 assert.equal((await setupHook(c,'POST',{appSecret:'wrong'},admin,env)).status,400);
 assert.equal((await setupHook(c,'POST',{appSecret:webhookEnv.WHATSAPP_APP_SECRET},admin,env)).status,200);
 const encrypted=c.sqlite.prepare("SELECT value FROM app_settings WHERE key='whatsapp:webhook:app-secret'").get().value;assert.match(encrypted,/^enc:v1:/);assert.ok(!encrypted.includes(webhookEnv.WHATSAPP_APP_SECRET));
 const response=await hook(c,await signedHook(JSON.stringify(statusPayload())),env);assert.equal(response.status,200);const view=await(await setupHook(c,'GET',undefined,admin,env)).json();assert.equal(view.statuses[0].errorCode,131026);assert.ok(!JSON.stringify(view).includes(webhookEnv.WHATSAPP_APP_SECRET));
}finally{c.sqlite.close();}});
test('webhooks reject missing, forged and tampered signatures before storing any status',async()=>{const c=setup();try{
 const body=JSON.stringify(statusPayload());assert.equal((await hook(c,new Request(origin+'/api/whatsapp/webhook',{method:'POST',body}))).status,403);
 assert.equal((await hook(c,await signedHook(body,'different-secret'))).status,403);
 const request=await signedHook(body);assert.equal((await hook(c,new Request(request.url,{method:'POST',headers:request.headers,body:body+' '}))).status,403);
 assert.equal((await hook(c,await signedHook(body),{...webhookEnv,WHATSAPP_APP_SECRET:undefined})).status,503);
 assert.equal(c.sqlite.prepare("SELECT COUNT(*) n FROM app_settings WHERE key LIKE 'whatsapp:status:%'").get().n,0);
}finally{c.sqlite.close();}});
test('signed webhook statuses are scoped, deduplicated and retain no messages or contact data',async()=>{const c=setup();try{
 for(const change of ['account','phone','recipient']){const body=statusPayload();if(change==='account')body.entry[0].id='foreign-waba';if(change==='phone')body.entry[0].changes[0].value.metadata.phone_number_id='999';if(change==='recipient')body.entry[0].changes[0].value.statuses[0].recipient_id='5511999999999';assert.equal((await hook(c,await signedHook(JSON.stringify(body)))).status,200);}
 assert.equal(c.sqlite.prepare("SELECT COUNT(*) n FROM app_settings WHERE key LIKE 'whatsapp:status:%'").get().n,0);
 for(let i=0;i<2;i++)assert.equal((await hook(c,await signedHook(JSON.stringify(statusPayload())))).status,200);
 const values=c.sqlite.prepare("SELECT value FROM app_settings WHERE key LIKE 'whatsapp:status:%'").all();assert.equal(values.length,1);assert.ok(!JSON.stringify(values).includes('MUST NOT BE SAVED'));assert.ok(!JSON.stringify(values).includes(waEnv.WHATSAPP_TEST_RECIPIENT));
 assert.equal(JSON.parse(values[0].value).errorCode,131026);assert.equal(c.sqlite.prepare('SELECT COUNT(*) n FROM notification_outbox').get().n,0);
 const normalized=waEnv.WHATSAPP_TEST_RECIPIENT.slice(0,4)+waEnv.WHATSAPP_TEST_RECIPIENT.slice(5);assert.equal((await hook(c,await signedHook(JSON.stringify(statusPayload('delivered',normalized))))).status,200);
 const list=await(await setupHook(c)).json();assert.ok(list.statuses.some(s=>s.status==='delivered'));
}finally{c.sqlite.close();}});
