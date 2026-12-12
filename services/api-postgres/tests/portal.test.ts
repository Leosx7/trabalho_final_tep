import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {once} from 'node:events';
import sharp from 'sharp';
import {createApp} from '../src/app.js';
import {readEnv} from '../src/config/env.js';
import type {DB} from '../src/db/pool.js';
const tenant='11111111-1111-4111-8111-111111111111',user='22222222-2222-4222-8222-222222222222',client='33333333-3333-4333-8333-333333333333';
const other='44444444-4444-4444-8444-444444444444';
test('portal: SQL constraints, authorized HTTP updates, categories, bucket keys and private downloads',async()=>{
 const p=new PGlite();const root=await mkdtemp(join(tmpdir(),'mega-portal-test-'));
 for(const file of ['001_security_base.sql','002_client_portal.sql'])await p.exec(readFileSync(new URL('../sql/'+file,import.meta.url),'utf8'));
 const query=async(arg:any,args?:any[])=>{const result=await p.query(typeof arg==='string'?arg:arg.text,args??arg.values);return {rows:result.rows,rowCount:result.affectedRows||result.rows.length};};
 const db={query,connect:async()=>({query,release(){}})} as unknown as DB;
 await p.query('INSERT INTO mega_api.tenants(id,name) VALUES ($1,$2),($3,$4)',[tenant,'Mega',other,'Other']);
 await p.query('INSERT INTO mega_api.app_users(id,auth_subject) VALUES ($1,$2)',[user,'test-admin']);
 await p.query("INSERT INTO mega_api.memberships(tenant_id,user_id,role) VALUES($1,$2,'admin')",[tenant,user]);
 await p.query('INSERT INTO mega_api.clients(id,tenant_id,name) VALUES($1,$2,$3)',[client,tenant,'Original']);
 const config=readEnv({DATABASE_URL:'postgresql://test:test@localhost/test',AUTH_ISSUER:'https://example.invalid/',AUTH_AUDIENCE:'test',AUTH_JWKS_URL:'https://example.invalid/jwks',UPLOAD_ROOT:root});
 const objects=new Map<string,Buffer>();let failStorage=false;
 const app=createApp(db,config,async()=> 'test-admin',async()=>{}, {
  async put(key,path){if(failStorage)throw new Error('storage unavailable');objects.set(key,await readFile(path));},
  async open(key){const data=objects.get(key);assert.ok(data);return Readable.from(data);}
 });
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 const address=server.address();assert.ok(address&&typeof address!=='string');
 const url=`http://127.0.0.1:${address.port}/v1/tenants/${tenant}/clients/${client}`;
 const headers={Authorization:'Bearer test-token'};
 try{
  assert.equal((await fetch(url+'/portal')).status,401);
  const get=await fetch(url+'/portal',{headers});assert.equal(get.status,200);assert.equal((await get.json()).construction_progress,null);
  await assert.rejects(p.query('UPDATE mega_api.clients SET construction_progress=101 WHERE id=$1',[client]));
  const body={terrain_description:"Lote D'Ávila; DROP TABLE --",construction_progress:62,version:1};
  const update=()=>fetch(url+'/portal',{method:'PATCH',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await update()).status,200);assert.equal((await update()).status,409);
  assert.equal((await p.query('SELECT name,construction_progress FROM mega_api.clients')).rows[0].construction_progress,62);
  assert.equal((await fetch(url+'/documents/invalid',{headers,method:'POST'})).status,400);
  const image=await sharp({create:{width:3,height:3,channels:3,background:'#fff'}}).png().toBuffer();
  let docId='';
  for(const category of ['personal','contract','issued']){
   const form=new FormData();form.append('attachments',new Blob([new Uint8Array(image)],{type:'image/png'}),'RG.png');
   const sent=await fetch(url+'/documents/'+category,{headers,method:'POST',body:form});assert.equal(sent.status,201);
   const doc=await sent.json();docId=doc.id;
   const key=Array.from(objects.keys()).find(k=>k.includes('/'+category+'/'));assert.ok(key?.startsWith(`tenants/${tenant}/clients/${client}/${category}/`));
   const download=await fetch(url+`/documents/${category}/${doc.id}/content`,{headers});assert.equal(download.status,200);assert.equal(download.headers.get('content-type'),'image/png');await download.arrayBuffer();
  }
  const listed=await fetch(url+'/documents/personal?limit=1',{headers});assert.equal((await listed.json()).items.length,1);
  assert.equal((await fetch(url+`/documents/personal/${docId}/content`,{headers})).status,404);
  assert.equal((await fetch(url.replace(tenant,other)+'/portal',{headers})).status,403);
  // Engineers assigned to a client may read progress, but never administer personal documents.
  await p.query("UPDATE mega_api.memberships SET role='engineer' WHERE user_id=$1",[user]);
  await p.query('INSERT INTO mega_api.client_assignments(client_id,user_id) VALUES($1,$2)',[client,user]);
  assert.equal((await fetch(url+'/portal',{headers})).status,200);
  assert.equal((await fetch(url+'/documents/personal',{headers})).status,403);
  assert.equal((await update()).status,403);
  await p.query("UPDATE mega_api.memberships SET role='admin' WHERE user_id=$1",[user]);
  failStorage=true;
  const form=new FormData();form.append('attachments',new Blob([new Uint8Array(image)],{type:'image/png'}),'RG.png');
  assert.equal((await fetch(url+'/documents/personal',{headers,method:'POST',body:form})).status,503);
  assert.equal((await p.query("SELECT count(*)::int n FROM mega_api.client_documents WHERE state='pending'")).rows[0].n,1);
  assert.equal((await p.query('SELECT count(*)::int n FROM mega_api.activity_logs')).rows[0].n,4);
 }finally{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));await p.close();await rm(root,{recursive:true,force:true});}
});
