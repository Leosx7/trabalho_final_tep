import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
const bundle = await build({entryPoints:['lib/reservations-api.ts'],bundle:true,platform:'node',format:'esm',write:false});
const {handleReservationsApi} = await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const dataKey=Buffer.alloc(32,7).toString('base64url');
function handle(request,db,now=Date.now(),adminEmails='',passwordAdmin=false){return handleReservationsApi(request,db,now,adminEmails,passwordAdmin,dataKey);}
const migrations=readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort().map(f=>readFileSync(join('drizzle',f),'utf8')).join('\n');
function database(path=':memory:',initialize=true){
  const sqlite=new DatabaseSync(path);
  if(initialize)sqlite.exec(migrations);
  return {sqlite,async batch(statements){sqlite.exec('BEGIN');try{const out=[];for(const st of statements)out.push(await st.run());sqlite.exec('COMMIT');return out;}catch(e){sqlite.exec('ROLLBACK');throw e;}},prepare(sql){
    const stmt=sqlite.prepare(sql);let values=[];
    return {bind(...args){values=args;return this;},async first(){return stmt.get(...values)||null;},async all(){return {results:stmt.all(...values)};},async run(){return stmt.run(...values);}};
  }};
}
const origin='https://mega.test';
const input={lotCode:'D.02',clientName:"Maria D'Ávila",phone:'(86) 99999-9999',houseId:1,desiredChanges:'Mover o banheiro para o fundo.',consent:true};
function request(path='/api/reservations',method='GET',user='owner-a',body,extra={}){
  const headers=new Headers();
  if(user){headers.set('oai-authenticated-user-id',user);headers.set('oai-authenticated-user-email',user+'@example.test');}
  if(method!=='GET'){headers.set('origin',origin);headers.set('sec-fetch-site','same-origin');headers.set('x-mega-intent','reservation');headers.set('content-type','application/json');}
  for(const [key,value] of Object.entries(extra)){if(value===null)headers.delete(key);else headers.set(key,value);}
  return new Request(origin+path,{method,headers,...(body===undefined?{}:{body:typeof body==='string'?body:JSON.stringify(body)})});
}
async function create(db,user='owner-a',data=input,now){return handle(request('/api/reservations','POST',user,data),db,now);}
test('anonymous users cannot read private records or mutate reservations',async()=>{
 const db=database();try{for(const method of ['GET','POST','DELETE']){const res=await handle(request('/api/reservations',method,null,method==='POST'?input:undefined),db);assert.equal(res.status,401);}assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM reservations').get().n,0);}finally{db.sqlite.close();}
});
test('public availability contains no customer, reservation or owner identifiers',async()=>{
 const db=database();try{assert.equal((await create(db)).status,201);const res=await handle(request('/api/lots','GET',null),db);assert.equal(res.status,200);const data=await res.json();assert.equal(data.lots.length,7);assert.deepEqual(data.lots[0],{code:'D.02',name:'D.02',sizeM2:null,status:'reservado'});for(const lot of data.lots)assert.deepEqual(Object.keys(lot).sort(),['code','name','sizeM2','status']);assert.doesNotMatch(JSON.stringify(data),/Maria|99999|banheiro|owner-a|clientName|houseId|desiredChanges/);assert.match(res.headers.get('cache-control'),/no-store/);}finally{db.sqlite.close();}
});
test('ownership is enforced on reads and deletion, including guessed valid IDs',async()=>{
 const db=database();try{const created=await (await create(db)).json();const id=created.reservation.id;const other=await (await handle(request('/api/reservations','GET','owner-b'),db)).json();assert.deepEqual(other.reservations,[]);assert.equal((await handle(request('/api/reservations/'+id,'DELETE','owner-b'),db)).status,404);const own=await (await handle(request(),db)).json();assert.equal(own.reservations[0].clientName,"Maria D'Ávila");assert.equal(own.reservations[0].desiredChanges,'Mover o banheiro para o fundo.');assert.equal((await handle(request('/api/reservations/'+id,'DELETE'),db)).status,200);assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM reservations').get().n,0);}finally{db.sqlite.close();}
});
test('foreign, absent and null origins, fetch-site mismatch and missing intent are rejected',async()=>{
 const db=database();try{for(const headers of [{origin:'https://evil.test'},{origin:null},{origin:'null'},{'sec-fetch-site':'cross-site'},{'x-mega-intent':null}])assert.equal((await handle(request('/api/reservations','POST','owner-a',input,headers),db)).status,403);}finally{db.sqlite.close();}
});
test('race for a lot has exactly one winner and cannot overwrite customer data',async()=>{
 const db=database();try{const result=await Promise.all([create(db,'owner-a'),create(db,'owner-b',{...input,clientName:'Other customer'})]);assert.deepEqual(result.map(x=>x.status).sort(),[201,409]);assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM reservations').get().n,1);const stored=db.sqlite.prepare('SELECT client_name, phone, desired_changes FROM reservations').get();for(const value of Object.values(stored))assert.match(value,/^enc:v1:/);assert.doesNotMatch(JSON.stringify(stored),/Maria|99999|banheiro|Other customer/);const own=await(await handle(request(),db)).json();assert.equal(own.reservations[0].clientName,"Maria D'Ávila");}finally{db.sqlite.close();}
});
test('strict validation rejects forged ownership, invalid lots, missing consent and executable markup',async()=>{
 const db=database();try{for(const data of [{...input,ownerId:'owner-b'},{...input,role:'admin'},{...input,lotCode:'NOPE'},{...input,houseId:99},{...input,consent:false},{...input,clientName:'<img src=x onerror=alert(1)>'},{...input,phone:'abcdef'},{...input,clientName:'A'},{...input,desiredChanges:'x'.repeat(1001)}])assert.equal((await create(db,'owner-a',data)).status,400);assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM reservations').get().n,0);}finally{db.sqlite.close();}
});
test('JSON media type, malformed JSON and real body-size limits are enforced',async()=>{
 const db=database();try{assert.equal((await handle(request('/api/reservations','POST','owner-a',input,{'content-type':'text/plain'}),db)).status,415);assert.equal((await handle(request('/api/reservations','POST','owner-a','{broken'),db)).status,400);assert.equal((await handle(request('/api/reservations','POST','owner-a','x'.repeat(4097)),db)).status,413);}finally{db.sqlite.close();}
});
test('reserved state survives closing and reopening the database',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'mega-reservations-'));try{const db=database(join(dir,'state.db'));await create(db);db.sqlite.close();const reopened=database(join(dir,'state.db'),false);try{const res=await (await handle(request(),reopened)).json();assert.equal(res.reservations.length,1);assert.equal(res.reservations[0].lotCode,'D.02');}finally{reopened.sqlite.close();}}finally{rmSync(dir,{recursive:true,force:true});}
});
test('database failure never reports lots as available and never exposes database errors',async()=>{
 const failed={prepare(){throw new Error('SQLITE_ERROR secret database table');}};for(const db of [undefined,failed]){const response=await handle(request('/api/lots','GET',null),db);assert.equal(response.status,503);const body=await response.text();assert.doesNotMatch(body,/SQLITE|secret|disponivel|lots/);}
});
test('rate limits are per authenticated account, atomic and expire at the next hour',async()=>{
 const db=database();const now=Date.UTC(2026,7,31,15);try{await create(db,'owner-a',input,now);for(let i=1;i<20;i++)assert.equal((await create(db,'owner-a',input,now)).status,409);const blocked=await create(db,'owner-a',input,now);assert.equal(blocked.status,429);assert.ok(Number(blocked.headers.get('retry-after'))>0);assert.equal((await create(db,'owner-b',{...input,lotCode:'G22'},now)).status,201);assert.equal((await create(db,'owner-a',{...input,lotCode:'J2'},now+3600000)).status,201);}finally{db.sqlite.close();}
});
test('database constraints are a second line of defense for invalid or duplicate lot codes',()=>{
 const db=database();try{assert.throws(()=>db.sqlite.prepare('INSERT INTO reservations (id, lot_code, owner_id, client_name, phone, house_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('id','invalid','owner','Customer','',null,new Date().toISOString()),/Lote inexistente/);}finally{db.sqlite.close();}
});

test('administrator views all accounts while client endpoint stays owner-scoped', async()=>{
 const db=database();try{await create(db,'owner-a');await create(db,'owner-b',{...input,lotCode:'G22',clientName:'Another customer'});
 const admin=await handle(request('/api/admin/reservations','GET','manager'),db,Date.now(),'manager@example.test');assert.equal(admin.status,200);const body=await admin.json();assert.equal(body.reservations.length,2);assert.doesNotMatch(JSON.stringify(body),/owner_id|ownerId/);
 const own=await handle(request('/api/reservations','GET','manager'),db,Date.now(),'manager@example.test');assert.deepEqual((await own.json()).reservations,[]);
 }finally{db.sqlite.close();}
});
test('ordinary clients cannot access admin endpoints even when forging the role header',async()=>{
 const db=database();try{const record=await(await create(db)).json();for(const headers of [{},{'x-mega-role':'admin'}]){
 assert.equal((await handle(request('/api/admin/reservations','GET','owner-a',undefined,headers),db,Date.now(),'manager@example.test')).status,403);
 assert.equal((await handle(request('/api/admin/reservations/'+record.reservation.id,'DELETE','owner-a',undefined,headers),db,Date.now(),'manager@example.test')).status,403);
 }assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM reservations').get().n,1);
 }finally{db.sqlite.close();}
});
test('admin access fails closed when configuration or authenticated identity is missing',async()=>{
 const db=database();try{
 assert.equal((await handle(request('/api/admin/reservations','GET','manager'),db)).status,403);
 assert.equal((await handle(request('/api/admin/reservations','GET',null),db,Date.now(),'manager@example.test')).status,403);
 assert.equal((await handle(request('/api/admin/reservations','GET','manager',undefined,{'oai-authenticated-user-id':null}),db,Date.now(),'manager@example.test')).status,403);
 assert.equal((await handle(request('/api/admin/reservations','GET','manager',undefined,{'oai-authenticated-user-email':'manager@example.test.evil.test'}),db,Date.now(),'manager@example.test')).status,403);
 }finally{db.sqlite.close();}
});
test('authorized admin cancels another account reservation with the same CSRF safeguards',async()=>{
 const db=database();try{const record=await(await create(db,'owner-a')).json();const path='/api/admin/reservations/'+record.reservation.id;
 assert.equal((await handle(request(path,'DELETE','manager',undefined,{origin:'https://evil.test'}),db,Date.now(),'manager@example.test')).status,403);
 assert.equal((await handle(request(path,'DELETE','manager'),db,Date.now(),'manager@example.test')).status,200);
 assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM reservations').get().n,0);
 assert.equal((await handle(request(path,'DELETE','manager'),db,Date.now(),'manager@example.test')).status,404);
 }finally{db.sqlite.close();}
});
test('password administrator can manage all reservations but cannot impersonate a client',async()=>{
 const db=database();try{const record=await(await create(db,'owner-a')).json();
 const list=await handle(request('/api/admin/reservations','GET',null),db,Date.now(),'',true);assert.equal(list.status,200);assert.equal((await list.json()).reservations.length,1);
 assert.equal((await handle(request('/api/reservations','GET',null),db,Date.now(),'',true)).status,401);
 assert.equal((await handle(request('/api/admin/reservations/'+record.reservation.id,'DELETE',null),db,Date.now(),'',true)).status,200);
 assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM reservations').get().n,0);
 }finally{db.sqlite.close();}
});
test('tampered encrypted customer data is rejected without disclosure',async()=>{
 const db=database();try{await create(db);const row=db.sqlite.prepare('SELECT id, client_name FROM reservations').get();const corrupted=row.client_name.slice(0,-1)+(row.client_name.endsWith('A')?'B':'A');db.sqlite.prepare('UPDATE reservations SET client_name = ? WHERE id = ?').run(corrupted,row.id);
 const response=await handle(request(),db);assert.equal(response.status,503);assert.doesNotMatch(await response.text(),/Maria|99999|banheiro|OperationError|decrypt|AES/);
 }finally{db.sqlite.close();}
});
