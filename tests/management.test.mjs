import test from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {readFileSync,readdirSync} from 'node:fs';import {build} from 'esbuild';
const b=await build({entryPoints:['lib/lots-api.ts'],bundle:true,platform:'node',format:'esm',write:false});const {handleManagementApi:handle,ensureLots}=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'));
function db(){const sqlite=new DatabaseSync(':memory:');for(const f of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())sqlite.exec(readFileSync('drizzle/'+f,'utf8'));return{sqlite,prepare(sql){const stmt=sqlite.prepare(sql);let args=[];return{bind(...v){args=v;return this;},async first(){return stmt.get(...args)||null;},async all(){return{results:stmt.all(...args)};},async run(){return stmt.run(...args);}};},async batch(stmts){sqlite.exec('BEGIN');try{for(const st of stmts)await st.run();sqlite.exec('COMMIT');}catch(e){sqlite.exec('ROLLBACK');throw e;}}};}
const admin={username:'admin_demo',sections:['reservas']};const staff={username:'projetista_demo',sections:['projetos']};
function req(path='lots',method='GET',data,origin='https://mega.test'){return new Request('https://mega.test/api/admin/'+path,{method,headers:{origin,'content-type':'application/json','x-mega-intent':'management'},body:data===undefined?undefined:JSON.stringify(data)});}
test('lot CRUD validates inputs and combines search, numeric ordering and stable pagination',async()=>{const d=db();try{
for(let i=1;i<=23;i++){const r=await handle(req('lots','POST',{name:'Novo '+String(i).padStart(2,'0'),sizeM2:i+0.25}),d,admin);assert.equal(r.status,201);}
const first=await(await handle(req('lots?q=Novo&sort=size_desc&page=1&pageSize=10'),d,admin)).json();assert.equal(first.pagination.total,23);assert.equal(first.lots.length,10);assert.equal(first.lots[0].sizeM2,23.25);
const second=await(await handle(req('lots?q=Novo&sort=size_desc&page=2&pageSize=10'),d,admin)).json();assert.equal(second.lots.length,10);assert.equal(new Set([...first.lots,...second.lots].map(r=>r.id)).size,20);
const last=await(await handle(req('lots?q=Novo&sort=size_asc&page=999&pageSize=10'),d,admin)).json();assert.equal(last.pagination.page,3);assert.equal(last.lots.length,3);
for(const data of [{name:'',sizeM2:10},{name:'X',sizeM2:0},{name:'X',sizeM2:1.234},{name:'<script>',sizeM2:10}])assert.equal((await handle(req('lots','POST',data),d,admin)).status,400);
assert.equal((await handle(req('lots','POST',{name:'novo 01',sizeM2:100}),d,admin)).status,409);
const row=first.lots[0];assert.equal((await handle(req('lots/'+row.id,'PATCH',{name:'Lote corrigido',sizeM2:88,version:row.version}),d,admin)).status,200);
assert.equal((await handle(req('lots/'+row.id,'PATCH',{name:'Edição antiga',sizeM2:90,version:row.version}),d,admin)).status,409);
assert.equal((await handle(req('lots/'+row.id,'DELETE'),d,admin)).status,200);assert.equal((await handle(req('lots/'+row.id,'DELETE'),d,admin)).status,404);
const history=await(await handle(req('activity?page=1&pageSize=10'),d,admin)).json();assert.equal(history.pagination.total,2);assert.equal(history.logs[0].action,'Exclusão');assert.equal(history.logs[0].username,'admin_demo');assert.equal(history.logs[1].action,'Edição');
}finally{d.sqlite.close();}});
test('management is administrator-only, protects mutations and escapes literal search wildcards',async()=>{const d=db();try{
for(const actor of [null,staff])for(const path of ['lots','activity'])assert.equal((await handle(req(path),d,actor)).status,403);
assert.equal((await handle(req('lots','POST',{name:'Unauthorized',sizeM2:10},'https://evil.test'),d,admin)).status,403);
assert.equal((await handle(req('lots?page=0'),d,admin)).status,400);assert.equal((await handle(req('lots?sort=malicious'),d,admin)).status,400);
await handle(req('lots','POST',{name:'Lote % especial',sizeM2:150}),d,admin);const result=await(await handle(req('lots?q=%25'),d,admin)).json();assert.equal(result.lots.length,1);assert.equal(result.lots[0].name,'Lote % especial');
}finally{d.sqlite.close();}});
test('reserved lots cannot be permanently deleted and deleted legacy lots do not reappear',async()=>{const d=db();try{
await ensureLots(d);d.sqlite.prepare("INSERT INTO reservations (id,lot_code,owner_id,client_name,created_at) VALUES ('r','D.02','owner','Customer','2026-01-01')").run();assert.equal((await handle(req('lots/D.02','DELETE'),d,admin)).status,409);assert.throws(()=>d.sqlite.prepare("DELETE FROM lots WHERE code='D.02'").run(),/Lote reservado/);
assert.equal((await handle(req('lots/G22','DELETE'),d,admin)).status,200);await ensureLots(d);assert.equal(d.sqlite.prepare("SELECT code FROM lots WHERE code='G22'").get(),undefined);
}finally{d.sqlite.close();}});
test('activity history is paginated newest first and automatically records document edits',async()=>{const d=db();try{
for(let i=0;i<24;i++)d.sqlite.prepare('INSERT INTO activity_logs VALUES (?,?,?,?,?,?)').run(String(i).padStart(3,'0'),'gestora_demo','Edição','Testes','Edição '+i,new Date(1000+i*1000).toISOString());
const one=await(await handle(req('activity?page=1&pageSize=10'),d,admin)).json();const two=await(await handle(req('activity?page=2&pageSize=10'),d,admin)).json();assert.equal(one.pagination.total,24);assert.equal(one.logs[0].description,'Edição 23');assert.equal(two.logs[0].description,'Edição 13');
d.sqlite.prepare("INSERT INTO workspace_files (id,section,category,stage,title,name,content_type,size,object_key,created_at,created_by) VALUES ('f','documentos','Modelo','Arquivo Pronto','Arquivo','a.pdf','application/pdf',1,'k','2026-01-01','gestora_demo')").run();d.sqlite.prepare("UPDATE workspace_files SET title='Corrigido',updated_at='2026-10-26',updated_by='gestora_demo' WHERE id='f'").run();const audit=d.sqlite.prepare("SELECT * FROM activity_logs WHERE module='Documentos'").get();assert.equal(audit.username,'gestora_demo');assert.equal(audit.action,'Edição');
}finally{d.sqlite.close();}});
test('schema upgrade preserves previously stored reservation data',()=>{const sqlite=new DatabaseSync(':memory:');try{
const migrations=readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort();for(const f of migrations.filter(f=>f<'0006'))sqlite.exec(readFileSync('drizzle/'+f,'utf8'));
sqlite.prepare("INSERT INTO reservations (id,lot_code,owner_id,client_name,created_at) VALUES ('existing','T23','owner','Legacy client','2026-01-01')").run();for(const f of migrations.filter(f=>f>='0006'))sqlite.exec(readFileSync('drizzle/'+f,'utf8'));assert.equal(sqlite.prepare("SELECT client_name FROM reservations WHERE id='existing'").get().client_name,'Legacy client');
}finally{sqlite.close();}});
