import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
import Stripe from 'stripe';
import sharp from 'sharp';
import {PDFDocument,PDFName} from 'pdf-lib';
import {PGlite} from '@electric-sql/pglite';
import {receiveStripeWebhook} from '../src/modules/payments/stripe-webhook.js';
import {errors} from '../src/http/errors.js';
import {clientName,requestInput} from '../src/security/text.js';
import {safeFilename,validateUpload,MAX_FILE_SIZE} from '../src/security/uploads.js';
import {renameClient,UPDATE_CLIENT_NAME_SQL} from '../src/modules/clients/repository.js';
import {sendWhatsApp} from '../src/modules/whatsapp/client.js';
import {readEnv} from '../src/config/env.js';
import type {DB} from '../src/db/pool.js';
const tenant='11111111-1111-4111-8111-111111111111',user='22222222-2222-4222-8222-222222222222',id='33333333-3333-4333-8333-333333333333';
const actor={userId:user,tenantId:tenant,role:'admin' as const};
async function database(){const p=new PGlite();await p.exec(readFileSync(new URL('../sql/001_security_base.sql',import.meta.url),'utf8'));const query=async(arg:any,args?:any[])=>{const result=await p.query(typeof arg==='string'?arg:arg.text,args??arg.values);return{rows:result.rows,rowCount:result.affectedRows??result.rows.length};};const db={query,connect:async()=>({query,release(){}})} as unknown as DB;return{p,db};}
test('text validation normalizes names, accepts apostrophes and rejects HTML/control/unknown fields',()=>{
 assert.equal(clientName.parse("  João   D'Ávila  "),"João D'Ávila");
 for(const value of ['<script>alert(1)</script>','A\u0000B','A','x'.repeat(161)])assert.equal(clientName.safeParse(value).success,false);
 assert.equal(requestInput.safeParse({kind:'engineering',title:'Projeto',description:'Linha 1\nLinha 2'}).success,true);
 assert.equal(requestInput.safeParse({kind:'engineering',title:'Projeto',description:'Texto',role:'admin'}).success,false);
});
test('PostgreSQL schema and prepared UPDATE isolate tenants, prevent injection and reject stale writes',async()=>{const {p,db}=await database();try{
 await p.query('INSERT INTO mega_api.tenants(id,name) VALUES ($1,$2)',[tenant,'Mega']);await p.query('INSERT INTO mega_api.app_users(id,auth_subject) VALUES ($1,$2)',[user,'test-user']);await p.query('INSERT INTO mega_api.clients(id,tenant_id,name) VALUES ($1,$2,$3)',[id,tenant,'Original']);
 const payload="Robert'); DROP TABLE mega_api.clients; --";
 const row=await renameClient(db,actor,id,payload,1);assert.equal(row.name,payload);assert.equal(row.version,2);
 assert.equal((await p.query('SELECT count(*) n FROM mega_api.clients')).rows[0].n,1);
 assert.ok(UPDATE_CLIENT_NAME_SQL.includes('$1'));assert.ok(!UPDATE_CLIENT_NAME_SQL.includes(payload));
 await assert.rejects(renameClient(db,actor,id,'Outro',1),/client_missing_or_modified/);
 await assert.rejects(renameClient(db,{...actor,tenantId:'44444444-4444-4444-8444-444444444444'},id,'Outro',2),/client_missing_or_modified/);
 assert.equal((await p.query('SELECT count(*) n FROM mega_api.activity_logs')).rows[0].n,1);
 }finally{await p.close();}});
test('signed raw webhooks reject tampering/expired/future/wrong-mode requests and deduplicate persistent inbox',async()=>{const {p,db}=await database();try{
 const secret='whsec_test_fixture_only',stripe=new Stripe('sk_test_fixture_only');const config={enabled:true,key:'sk_test_fixture_only',secret,live:false};
 const event={id:'evt_test',type:'payment_intent.succeeded',livemode:false,data:{object:{id:'pi_test'}}};const body=JSON.stringify(event);
 const signature=(payload=body,timestamp=Math.floor(Date.now()/1000))=>stripe.webhooks.generateTestHeaderString({payload,secret,timestamp});
 const send=(payload=body,header:string|undefined=signature())=>receiveStripeWebhook(db,config,Buffer.from(payload),header);
 assert.deepEqual(await send(),{received:true});assert.deepEqual(await send(),{received:true});assert.equal((await p.query('SELECT count(*) n FROM mega_api.payment_events')).rows[0].n,1);
 await assert.rejects(send(body+' ',signature()),/invalid_signature/);await assert.rejects(send(body,signature(body,Math.floor(Date.now()/1000)-400)),/invalid_signature/);await assert.rejects(send(body,signature(body,Math.floor(Date.now()/1000)+400)),/invalid_webhook_context/);
 const live=JSON.stringify({...event,livemode:true});await assert.rejects(send(live,signature(live)),/invalid_webhook_context/);
 const foreign=JSON.stringify({...event,account:'acct_other'});await assert.rejects(send(foreign,signature(foreign)),/invalid_webhook_context/);
 await assert.rejects(receiveStripeWebhook(db,config,Buffer.from(body),undefined),/invalid_webhook/);
 }finally{await p.close();}});
test('upload checks reject unsafe names, spoofed MIME, oversized files, active PDFs and scanner failure',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'mega-upload-test-'));try{
 for(const name of ['a.pdf.exe','../a.pdf','a.svg','a.zip','a.docx','a:payload.pdf'])assert.equal(safeFilename(name),false);
 assert.equal(safeFilename('Planta (1).pdf'),true);
 const image=await sharp({create:{width:2,height:2,channels:3,background:'#fff'}}).png().toBuffer();let scans=0;
 const file=async(name:string,buffer:Buffer,mime:string)=>{const path=join(dir,'input');await writeFile(path,buffer);return{path,destination:dir,originalname:name,mimetype:mime,size:buffer.length} as Express.Multer.File;};
 const valid=await validateUpload(await file('imagem.png',image,'image/png'),async()=>{scans++;});assert.equal(valid.mime,'image/png');assert.equal(scans,2);assert.notEqual(valid.storedName,'imagem.png');
 await assert.rejects(validateUpload(await file('fake.jpg',image,'image/jpeg'),async()=>{}),/file_type_mismatch/);
 await assert.rejects(validateUpload({...await file('big.png',image,'image/png'),size:MAX_FILE_SIZE+1},async()=>{}),/invalid_file/);
 await assert.rejects(validateUpload(await file('imagem.png',image,'image/png'),async()=>{throw new Error('scanner offline');}),/scanner offline/);
 const pdf=await PDFDocument.create();pdf.addPage();pdf.catalog.set(PDFName.of('OpenAction'),pdf.context.obj({S:'JavaScript',JS:'alert(1)'}));
 await assert.rejects(validateUpload(await file('ativo.pdf',Buffer.from(await pdf.save()),'application/pdf'),async()=>{}),/active_pdf_rejected/);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('WhatsApp is disabled until contract approval; no redirect or secret in payload/URL',async()=>{
 let calls=0;const fetcher=(async(_url:any,options:any)=>{calls++;assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Bearer test-fixture');assert.equal(JSON.parse(options.body).phone,'5511999999999');return new Response(null,{status:202});}) as typeof fetch;
 const input={phone:'+5511999999999',message:'Solicitação para o projetista',idempotencyKey:'request:test'};
 await assert.rejects(sendWhatsApp({enabled:false,contractConfirmed:false},input,fetcher),/whatsapp_disabled/);
 assert.equal(calls,0);await sendWhatsApp({enabled:true,contractConfirmed:true,url:'https://supplier.example.invalid/send',token:'test-fixture'},input,fetcher);assert.equal(calls,1);
});
test('production config rejects plaintext PostgreSQL and unconfirmed external integrations',()=>{
 const base={DATABASE_URL:'postgresql://user:password@localhost/db',AUTH_ISSUER:'https://auth.example.invalid/',AUTH_AUDIENCE:'mega',AUTH_JWKS_URL:'https://auth.example.invalid/jwks',UPLOAD_ROOT:'/tmp/private'};
 assert.throws(()=>readEnv({...base,NODE_ENV:'production',DATABASE_SSL:'false'}));
 assert.throws(()=>readEnv({...base,WHATSAPP_ENABLED:'true',WHATSAPP_CONTRACT_CONFIRMED:'false'}));
 assert.equal(readEnv(base).PAYMENTS_ENABLED,false);
});
