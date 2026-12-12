import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { build } from 'esbuild';
const bundle=await build({entryPoints:['lib/workspace-api.ts'],bundle:true,platform:'node',format:'esm',write:false});
const {handleWorkspaceApi:handle}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const admin_demo={username:'admin_demo',sections:['reservas','documentos','projetos','clientes']};
const engenheira_demo={username:'engenheira_demo',sections:['documentos','projetos']};
const projetista_demo={username:'projetista_demo',sections:['projetos']};
function setup(){const sqlite=new DatabaseSync(':memory:');for(const f of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())sqlite.exec(readFileSync('drizzle/'+f,'utf8'));const db={prepare(sql){const stmt=sqlite.prepare(sql);let args=[];return{bind(...a){args=a;return this;},async first(){return stmt.get(...args)||null;},async all(){return {results:stmt.all(...args)};},async run(){return stmt.run(...args);}};},async batch(statements){sqlite.exec('BEGIN');try{const out=[];for(const s of statements)out.push(await s.run());sqlite.exec('COMMIT');return out;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};const objects=new Map();const bucket={async put(k,v){objects.set(k,v);},async get(k){return objects.has(k)?{body:new Response(objects.get(k)).body}:null;},async delete(k){objects.delete(k);}};return{sqlite,db,bucket};}
function req(path,body,method='POST',origin='https://mega.test'){return new Request('https://mega.test/api/workspace/'+path,{method:body===undefined?'GET':method,headers:{origin,'x-mega-intent':'workspace',...(body instanceof FormData?{}:{'content-type':'application/json'})},body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body)});}
async function client(ctx){const r=await handle(req('clients',{name:'Cliente Teste'}),ctx.db,ctx.bucket,admin_demo);assert.equal(r.status,201);return(await r.json()).id;}
function upload(section='documentos',clientId=''){const f=new FormData();f.set('section',section);f.set('category',section==='clientes'?'Documentos / Processos':section==='projetos'?'Projetos arquitetônicos':'Contrato aquisição e construção');f.set('stage','Arquivo Pronto');f.set('clientId',clientId);f.set('file',new File(['%PDF-1.7\nTest document'],'contrato.pdf',{type:'application/pdf'}));return f;}
test('workspace blocks anonymous users, forged client access, and foreign origins',async()=>{const c=setup();try{assert.equal((await handle(req('clients'),c.db,c.bucket,null)).status,401);for(const a of [engenheira_demo,projetista_demo,{username:'outsider',sections:['clientes']}])assert.equal((await handle(req('clients'),c.db,c.bucket,a)).status,403);assert.equal((await handle(req('clients',{name:'Teste'},'POST','https://foreign.test'),c.db,c.bucket,admin_demo)).status,403);}finally{c.sqlite.close();}});
test('files persist with scoped authorization, inline previews and downloads',async()=>{const c=setup();try{const created=await handle(req('files',upload()),c.db,c.bucket,engenheira_demo);assert.equal(created.status,201);const id=(await created.json()).id;assert.equal((await handle(req('files/'+id),c.db,c.bucket,projetista_demo)).status,403);const response=await handle(req('files/'+id),c.db,c.bucket,engenheira_demo);assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'application/pdf');assert.match(response.headers.get('content-disposition'),/^inline/);assert.match(await response.text(),/%PDF/);const download=await handle(req('files/'+id+'?download=1'),c.db,c.bucket,admin_demo);assert.match(download.headers.get('content-disposition'),/^attachment/);assert.equal((await(await handle(req('files?section=documentos'),c.db,c.bucket,engenheira_demo)).json()).files.length,1);assert.equal((await handle(req('files',upload('documentos')),c.db,c.bucket,projetista_demo)).status,403);}finally{c.sqlite.close();}});
test('client folders isolate files and support required documents',async()=>{const c=setup();try{const id=await client(c);const id2=await client(c);assert.equal((await handle(req('files',upload('clientes',id)),c.db,c.bucket,admin_demo)).status,201);const list=await(await handle(req('files?section=clientes&clientId='+id2),c.db,c.bucket,admin_demo)).json();assert.equal(list.files.length,0);const fileId=c.sqlite.prepare('SELECT id FROM workspace_files').get().id;assert.equal((await handle(req('files/'+fileId),c.db,c.bucket,engenheira_demo)).status,403);const r=await handle(req('requirements',{clientId:id,title:'Certidão de número'}),c.db,c.bucket,admin_demo);assert.equal(r.status,201);const rid=(await r.json()).id;assert.equal((await handle(req('requirements',{id:rid,received:true},'PATCH'),c.db,c.bucket,admin_demo)).status,200);assert.equal(c.sqlite.prepare('SELECT received FROM workspace_requirements').get().received,1);}finally{c.sqlite.close();}});
test('installment creation validates cents and dates; payment and reversal keep audit',async()=>{const c=setup();try{const clientId=await client(c);const data={clientId,description:'Parcela 01',amountCents:53584,dueDate:'2026-11-10'};for(const invalid of [{amountCents:-1},{amountCents:1.2},{dueDate:'2026-02-30'}])assert.equal((await handle(req('installments',{...data,...invalid}),c.db,c.bucket,admin_demo)).status,400);const r=await handle(req('installments',data),c.db,c.bucket,admin_demo);assert.equal(r.status,201);const id=(await r.json()).id;for(const paid of [true,true,false])assert.equal((await handle(req('installments',{id,paid},'PATCH'),c.db,c.bucket,admin_demo)).status,200);assert.equal(c.sqlite.prepare('SELECT paid_at FROM workspace_installments').get().paid_at,null);assert.equal(c.sqlite.prepare('SELECT COUNT(*) AS n FROM workspace_payment_events').get().n,2);assert.equal((await handle(req('installments',{id,paid:true},'PATCH'),c.db,c.bucket,engenheira_demo)).status,403);}finally{c.sqlite.close();}});
test('file validation rejects disguised active content and invalid categories',async()=>{const c=setup();try{const f=upload();f.set('file',new File(['<script>alert(1)</script>'],'fake.pdf'));assert.equal((await handle(req('files',f),c.db,c.bucket,admin_demo)).status,400);const invalid=upload();invalid.set('category','bad');assert.equal((await handle(req('files',invalid),c.db,c.bucket,admin_demo)).status,400);}finally{c.sqlite.close();}});
test('client receipts store name and purpose without an installment or amount',async()=>{const c=setup();try{const id=await client(c);const f=upload('clientes',id);f.set('category','Parcelas');f.set('title','Comprovante de outubro');f.set('purpose','Pagamento da parcela de outubro');const r=await handle(req('files',f),c.db,c.bucket,admin_demo);assert.equal(r.status,201);const list=await(await handle(req('files?section=clientes&clientId='+id),c.db,c.bucket,admin_demo)).json();assert.equal(list.files[0].title,'Comprovante de outubro');assert.equal(list.files[0].purpose,'Pagamento da parcela de outubro');assert.equal(c.sqlite.prepare('SELECT count(*) AS n FROM workspace_installments').get().n,0);const invalid=upload('clientes',id);invalid.set('purpose','x'.repeat(501));assert.equal((await handle(req('files',invalid),c.db,c.bucket,admin_demo)).status,400);}finally{c.sqlite.close();}});
test('deleting a client hides its records and blocks old document links without affecting others',async()=>{const c=setup();try{const id=await client(c);const other=await client(c);const file=await handle(req('files',upload('clientes',id)),c.db,c.bucket,admin_demo);const fileId=(await file.json()).id;const requirement=await handle(req('requirements',{clientId:id,title:'RG'}),c.db,c.bucket,admin_demo);const requirementId=(await requirement.json()).id;const installment=await handle(req('installments',{clientId:id,description:'Parcela',amountCents:10000,dueDate:'2026-11-10'}),c.db,c.bucket,admin_demo);const installmentId=(await installment.json()).id;
assert.equal((await handle(req('clients/'+id,{},'DELETE'),c.db,c.bucket,engenheira_demo)).status,403);
assert.equal((await handle(req('clients/'+id,{},'DELETE','https://evil.test'),c.db,c.bucket,admin_demo)).status,403);
assert.equal((await handle(req('clients/'+id,{},'DELETE'),c.db,c.bucket,admin_demo)).status,200);
const list=await(await handle(req('clients'),c.db,c.bucket,admin_demo)).json();assert.deepEqual(list.clients.map(c=>c.id),[other]);
assert.equal((await handle(req('files/'+fileId+'?download=1'),c.db,c.bucket,admin_demo)).status,404);
assert.equal((await(await handle(req('files?section=clientes&clientId='+id),c.db,c.bucket,admin_demo)).json()).files.length,0);
for(const path of ['requirements','installments'])assert.equal((await handle(req(path+'?clientId='+id),c.db,c.bucket,admin_demo)).status,404);
assert.equal((await handle(req('files',upload('clientes',id)),c.db,c.bucket,admin_demo)).status,404);
assert.equal((await handle(req('requirements',{id:requirementId,received:true},'PATCH'),c.db,c.bucket,admin_demo)).status,404);
assert.equal((await handle(req('installments',{id:installmentId,paid:true},'PATCH'),c.db,c.bucket,admin_demo)).status,404);
assert.equal((await handle(req('clients/'+id,{},'DELETE'),c.db,c.bucket,admin_demo)).status,404);
const deleted=c.sqlite.prepare('SELECT deleted_at,deleted_by FROM workspace_clients WHERE id=?').get(id);assert.ok(deleted.deleted_at);assert.equal(deleted.deleted_by,'admin_demo');
assert.equal((await handle(req('files',upload('clientes',other)),c.db,c.bucket,admin_demo)).status,201);
}finally{c.sqlite.close();}});
test('document corrections save metadata, preserve contents and reject stale edits',async()=>{const c=setup();try{
const created=await handle(req('files',upload()),c.db,c.bucket,engenheira_demo);const id=(await created.json()).id;const original=c.sqlite.prepare('SELECT * FROM workspace_files WHERE id=?').get(id);const form=new FormData();form.set('title','Contrato corrigido');form.set('revision',original.created_at);
assert.equal((await handle(req('files/'+id,form,'PATCH'),c.db,c.bucket,engenheira_demo)).status,200);
const changed=c.sqlite.prepare('SELECT * FROM workspace_files WHERE id=?').get(id);assert.equal(changed.title,'Contrato corrigido');assert.equal(changed.object_key,original.object_key);assert.equal(changed.updated_by,'engenheira_demo');assert.ok(changed.updated_at>original.created_at);
assert.match(await(await handle(req('files/'+id),c.db,c.bucket,engenheira_demo)).text(),/Test document/);
assert.equal((await handle(req('files/'+id,{title:'Stale edit',revision:original.created_at},'PATCH'),c.db,c.bucket,engenheira_demo)).status,409);
assert.equal(c.sqlite.prepare('SELECT title FROM workspace_files WHERE id=?').get(id).title,'Contrato corrigido');
const update={title:'Tentativa',revision:changed.updated_at};assert.equal((await handle(req('files/'+id,update,'PATCH'),c.db,c.bucket,projetista_demo)).status,403);assert.equal((await handle(req('files/'+id,update,'PATCH','https://evil.test'),c.db,c.bucket,engenheira_demo)).status,403);
}finally{c.sqlite.close();}});
test('replacement validates content before changing the document and keeps its client/category',async()=>{const c=setup();try{
const clientId=await client(c);const r=await handle(req('files',upload('clientes',clientId)),c.db,c.bucket,admin_demo);const id=(await r.json()).id;const row=c.sqlite.prepare('SELECT * FROM workspace_files WHERE id=?').get(id);
const data=()=>{const f=new FormData();f.set('title','RG atualizado');f.set('purpose','Identificar o cliente');f.set('revision',row.created_at);return f;};
const bad=data();bad.set('file',new File(['<html>fake</html>'],'RG.pdf'));assert.equal((await handle(req('files/'+id,bad,'PATCH'),c.db,c.bucket,admin_demo)).status,400);assert.equal(c.sqlite.prepare('SELECT object_key FROM workspace_files WHERE id=?').get(id).object_key,row.object_key);
const good=data();good.set('file',new File(['%PDF-1.7\nCorrected RG'],'RG.pdf'));assert.equal((await handle(req('files/'+id,good,'PATCH'),c.db,c.bucket,admin_demo)).status,200);
const changed=c.sqlite.prepare('SELECT * FROM workspace_files WHERE id=?').get(id);assert.equal(changed.client_id,clientId);assert.equal(changed.category,row.category);assert.equal(changed.purpose,'Identificar o cliente');assert.equal(changed.name,'RG.pdf');assert.notEqual(changed.object_key,row.object_key);assert.equal(await c.bucket.get(row.object_key),null);assert.match(await(await handle(req('files/'+id),c.db,c.bucket,admin_demo)).text(),/Corrected RG/);
}finally{c.sqlite.close();}});
test('file deletion blocks links and edits and leaves other documents and the client intact',async()=>{const c=setup();try{
const clientId=await client(c);const r=await handle(req('files',upload('clientes',clientId)),c.db,c.bucket,admin_demo);const id=(await r.json()).id;await handle(req('files',upload('clientes',clientId)),c.db,c.bucket,admin_demo);
assert.equal((await handle(req('files/'+id,{},'DELETE'),c.db,c.bucket,engenheira_demo)).status,403);assert.equal((await handle(req('files/'+id,{},'DELETE','https://evil.test'),c.db,c.bucket,admin_demo)).status,403);
assert.equal((await handle(req('files/'+id,{},'DELETE'),c.db,c.bucket,admin_demo)).status,200);const row=c.sqlite.prepare('SELECT * FROM workspace_files WHERE id=?').get(id);assert.ok(row.deleted_at);assert.equal(row.deleted_by,'admin_demo');
for(const path of ['files/'+id,'files/'+id+'?download=1'])assert.equal((await handle(req(path),c.db,c.bucket,admin_demo)).status,404);
assert.equal((await handle(req('files/'+id,{title:'Restore?',revision:row.created_at},'PATCH'),c.db,c.bucket,admin_demo)).status,404);
const list=await(await handle(req('files?section=clientes&clientId='+clientId),c.db,c.bucket,admin_demo)).json();assert.equal(list.files.length,1);assert.equal((await(await handle(req('clients'),c.db,c.bucket,admin_demo)).json()).clients.length,1);
}finally{c.sqlite.close();}});
test('RAR upload and replacement accept both signatures and download as attachments', async () => {
  const c = setup();
  try {
    const rar4 = Buffer.from('526172211a0700', 'hex');
    const rar5 = Buffer.from('526172211a070100', 'hex');
    const form = upload();
    form.set('file', new File(['<script>fake</script>'], 'fake.rar'));
    assert.equal((await handle(req('files', form), c.db, c.bucket, engenheira_demo)).status, 400);

    form.set('file', new File([rar4], 'projeto.rar', { type: 'application/x-rar-compressed' }));
    const created = await handle(req('files', form), c.db, c.bucket, engenheira_demo);
    assert.equal(created.status, 201);
    const { id } = await created.json();
    const { created_at } = c.sqlite.prepare('SELECT created_at FROM workspace_files WHERE id=?').get(id);
    const replacement = new FormData();
    replacement.set('title', 'Projeto atualizado');
    replacement.set('revision', created_at);
    replacement.set('file', new File([rar5], 'projeto.RAR'));
    assert.equal((await handle(req('files/' + id, replacement, 'PATCH'), c.db, c.bucket, engenheira_demo)).status, 200);

    const download = await handle(req('files/' + id), c.db, c.bucket, engenheira_demo);
    assert.equal(download.status, 200);
    assert.equal(download.headers.get('content-type'), 'application/vnd.rar');
    assert.match(download.headers.get('content-disposition'), /^attachment/);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), rar5);
  } finally {
    c.sqlite.close();
  }
});
test('a failed replacement upload never overwrites the existing file',async()=>{const c=setup();try{
const r=await handle(req('files',upload()),c.db,c.bucket,engenheira_demo);const id=(await r.json()).id;const row=c.sqlite.prepare('SELECT * FROM workspace_files WHERE id=?').get(id);const f=new FormData();f.set('title','Replacement');f.set('revision',row.created_at);f.set('file',new File(['%PDF-1.7\nNew'],'new.pdf'));
const failingBucket={...c.bucket,async put(){throw new Error('storage failure');}};assert.equal((await handle(req('files/'+id,f,'PATCH'),c.db,failingBucket,engenheira_demo)).status,500);assert.equal(c.sqlite.prepare('SELECT object_key FROM workspace_files WHERE id=?').get(id).object_key,row.object_key);assert.match(await(await handle(req('files/'+id),c.db,c.bucket,engenheira_demo)).text(),/Test document/);
}finally{c.sqlite.close();}});
