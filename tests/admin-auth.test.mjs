import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';

const bundle = await build({ entryPoints: ['lib/admin-auth.ts'], bundle: true, platform: 'node', format: 'esm', write: false });
const { handleAdminAuthApi, hasValidAdminSession, getAdminSession, handleAccessAdmin, issueAdminSessionCookie } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const migrations = readdirSync('drizzle').filter(file => file.endsWith('.sql')).sort().map(file => readFileSync(join('drizzle', file), 'utf8')).join('\n');

function database() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(migrations);
  return { sqlite, async batch(statements){sqlite.exec('BEGIN');try{const out=[];for(const st of statements)out.push(await st.run());sqlite.exec('COMMIT');return out;}catch(e){sqlite.exec('ROLLBACK');throw e;}}, prepare(sql) {
    const statement = sqlite.prepare(sql); let values = [];
    return { bind(...args) { values = args; return this; }, async first() { return statement.get(...values) || null; }, async all() { return { results: statement.all(...values) }; }, async run() { return statement.run(...values); } };
  } };
}
function base64Url(bytes) { return Buffer.from(bytes).toString('base64url'); }
async function passwordHash(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const hash = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256));
  return `pbkdf2-sha256$100000$${base64Url(salt)}$${base64Url(hash)}`;
}
const origin = 'https://mega.test';
const secret = 'test-only-session-secret-with-more-than-32-characters';
const username = 'test-admin';
const password = 'test-password-not-used-in-production';
const account = { username, displayName: "Test Admin", passwordHash: await passwordHash(password) };
const config = { accounts: JSON.stringify([account]), sessionSecret: secret };
function login(body, extra = {}) {
  const headers = new Headers({ origin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'x-mega-intent': 'admin-login', 'cf-connecting-ip': '192.0.2.10' });
  for (const [key, value] of Object.entries(extra)) value === null ? headers.delete(key) : headers.set(key, value);
  return new Request(origin + '/api/admin/login', { method: 'POST', headers, body: JSON.stringify(body) });
}

test('admin login rejects foreign origins and malformed requests without leaking credentials', async () => {
  const db = database();
  try {
    const foreign = await handleAdminAuthApi(login({ username, password }, { origin: 'https://evil.test' }), db, config);
    assert.equal(foreign.status, 403);
    const wrong = await handleAdminAuthApi(login({ username, password: 'wrong' }), db, config);
    assert.equal(wrong.status, 401);
    const text = await wrong.text();
    assert.doesNotMatch(text, /test-password|pbkdf2|session-secret/);
  } finally { db.sqlite.close(); }
});

test('admin login locks after five attempts in fifteen minutes', async () => {
  const db = database();
  try {
    for (let attempt = 0; attempt < 5; attempt++) assert.equal((await handleAdminAuthApi(login({ username, password: 'wrong' }), db, config)).status, 401);
    const blocked = await handleAdminAuthApi(login({ username, password }), db, config);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.headers.get('retry-after'), '900');
  } finally { db.sqlite.close(); }
});

async function authPost(path,data,db,cfg=config,cookie=''){
 return handleAdminAuthApi(new Request(origin+'/api/admin/'+path,{method:'POST',headers:{origin,'content-type':'application/json','x-mega-intent':'admin-login',cookie},body:JSON.stringify(data)}),db,cfg);
}
async function finishFirst(db,cfg,user,token,newPassword='A new password 2026'){
 const initial=await handleAdminAuthApi(login({username:user,password:token}),db,cfg);assert.equal(initial.status,200);assert.equal((await initial.json()).firstAccess,true);
 const firstCookie=initial.headers.get('set-cookie').split(';')[0];assert.match(firstCookie,/^__Host-mega_first=/);
 assert.equal(await getAdminSession(new Request(origin,{headers:{cookie:firstCookie}}),secret,cfg.accounts,Date.now(),db),null);
 const changed=await authPost('create-password',{password:newPassword,confirmPassword:newPassword},db,cfg,firstCookie);assert.equal(changed.status,200);
 return {firstCookie,cookie:changed.headers.get('set-cookie').split(';')[0]};
}
test('first access must create a password, hashes it, invalidates token and issues a hardened session',async()=>{
 const db=database();try{
 const {cookie,firstCookie}=await finishFirst(db,config,username,password);
 assert.equal(await hasValidAdminSession(new Request(origin,{headers:{cookie}}),secret,Date.now(),config.accounts,db),true);
 assert.equal(await hasValidAdminSession(new Request(origin,{headers:{cookie:cookie+'x'}}),secret,Date.now(),config.accounts,db),false);
 assert.equal((await handleAdminAuthApi(login({username,password}),db,config)).status,401);
 const next=await handleAdminAuthApi(login({username,password:'A new password 2026'}),db,config);assert.equal(next.status,200);assert.equal((await next.json()).firstAccess,undefined);assert.match(next.headers.get('set-cookie'),/HttpOnly.*Secure.*SameSite=Strict/);
 assert.equal((await authPost('create-password',{password:'Another password 2026',confirmPassword:'Another password 2026'},db,config,firstCookie)).status,409);
 const stored=db.sqlite.prepare('SELECT password_hash,initial_completed FROM team_credentials').get();assert.match(stored.password_hash,/^pbkdf2-sha256/);assert.equal(stored.initial_completed,1);assert.doesNotMatch(stored.password_hash,/A new password/);
 }finally{db.sqlite.close();}
});

test('logout expires the admin cookie', async () => {
  const request = new Request(origin + '/api/admin/logout', { method: 'POST', headers: { origin, 'sec-fetch-site': 'same-origin' } });
  const response = await handleAdminAuthApi(request, undefined, {});
  assert.equal(response.status, 200);
  assert.match(response.headers.get('set-cookie'), /Max-Age=0/);
});


test('individual tokens cannot authenticate another user and existing sessions honor account removal',async()=>{
 const db=database();const names=['admin_demo','gestora_demo','projetista_demo','gestor_demo','engenheira_demo'];const accounts=await Promise.all(names.map(async name=>({username:name.toLowerCase(),displayName:name,passwordHash:await passwordHash('token-for-'+name)})));const cfg={accounts:JSON.stringify(accounts),sessionSecret:secret};
 try{for(const name of names){const {cookie}=await finishFirst(db,cfg,name.toLowerCase(),'token-for-'+name);const request=new Request(origin,{headers:{cookie}});assert.deepEqual(await getAdminSession(request,secret,cfg.accounts,Date.now(),db),{role:'equipe',username:name.toLowerCase(),displayName:name,sections:name==='engenheira_demo'?['documentos','engenharia','clientes']:name==='projetista_demo'?['documentos','projetos','clientes']:[]});assert.equal(await getAdminSession(request,secret,'[]',Date.now(),db),null);assert.equal(await getAdminSession(request,secret,cfg.accounts,Date.now()+9*3600000,db),null);}
 assert.equal((await handleAdminAuthApi(login({username:'gestora_demo',password:'token-for-admin_demo'}),db,cfg)).status,401);assert.equal((await handleAdminAuthApi(login({username:'MegaEngenharia',password:'token-for-admin_demo'}),db,cfg)).status,401);
 }finally{db.sqlite.close();}
});
test('recovery requests are neutral; admin codes expire, are single-use, hash-only and revoke sessions',async()=>{
 const db=database();const cfg={...config,accounts:JSON.stringify([{...account,sections:['reservas']}])};const admin={username,sections:['reservas']};
 try{const {cookie}=await finishFirst(db,cfg,username,password);const old=new Request(origin,{headers:{cookie}});
 for(const login of [username,'unknown-user']){const r=await authPost('forgot-password',{login},db,cfg);assert.equal(r.status,200);assert.equal((await r.json()).ok,true);}
 assert.equal(db.sqlite.prepare('SELECT count(*) n FROM password_reset_requests').get().n,1);
 const issue=()=>handleAccessAdmin(new Request(origin+'/api/admin/access/reset-code',{method:'POST',headers:{origin,'content-type':'application/json','x-mega-intent':'management'},body:JSON.stringify({username})}),db,cfg.accounts,admin);
 const code=await(await issue()).json();assert.equal(code.token.length,43);assert.doesNotMatch(JSON.stringify(db.sqlite.prepare('SELECT * FROM password_resets').all()),new RegExp(code.token));
 const data={login:username,token:code.token,password:'Recovered password 2026',confirmPassword:'Recovered password 2026'};
 const expired=await handleAdminAuthApi(new Request(origin+'/api/admin/reset-password',{method:'POST',headers:{origin,'content-type':'application/json','x-mega-intent':'admin-login'},body:JSON.stringify(data)}),db,cfg,Date.now()+31*60000);assert.equal(expired.status,400);
 assert.equal((await authPost('reset-password',data,db,cfg)).status,200);assert.equal((await authPost('reset-password',data,db,cfg)).status,400);assert.equal(await getAdminSession(old,secret,cfg.accounts,Date.now(),db),null);
 assert.equal((await handleAdminAuthApi(login({username,password:'Recovered password 2026'}),db,cfg)).status,200);
 const forbidden=await handleAccessAdmin(new Request(origin+'/api/admin/access'),db,cfg.accounts,{username:'projetista_demo',sections:['projetos']});assert.equal(forbidden.status,403);
 assert.doesNotMatch(JSON.stringify(db.sqlite.prepare('SELECT * FROM activity_logs').all()),new RegExp(code.token));
 }finally{db.sqlite.close();}
});

test('gestor_demo rename preserves an existing password and signed session and grants the same permissions',async()=>{
 const db=database();try{
 const legacy={username:'gestor_antigo_demo',displayName:'gestor_antigo_demo',passwordHash:await passwordHash('original-token-2026'),sections:['reservas','documentos','projetos']};
 const savedHash=await passwordHash('Existing password 2026');db.sqlite.prepare('INSERT INTO team_credentials (username,password_hash,initial_completed,version) VALUES (?,?,1,1)').run('gestor_antigo_demo',savedHash);
 const cookie=(await issueAdminSessionCookie(secret,{...legacy,passwordHash:savedHash})).split(';')[0];const cfg={accounts:JSON.stringify([legacy]),sessionSecret:secret};
 const viewer=await getAdminSession(new Request(origin,{headers:{cookie}}),secret,cfg.accounts,Date.now(),db);assert.equal(viewer.username,'gestor_demo');assert.equal(viewer.displayName,'gestor_demo');assert.ok(viewer.sections.includes('clientes'));assert.ok(viewer.sections.includes('reservas'));
 assert.equal(db.sqlite.prepare("SELECT password_hash FROM team_credentials WHERE username='gestor_demo'").get().password_hash,savedHash);assert.equal(db.sqlite.prepare("SELECT username FROM team_credentials WHERE username='gestor_antigo_demo'").get(),undefined);
 const response=await handleAdminAuthApi(login({username:'gestor_demo',password:'Existing password 2026'}),db,cfg);assert.equal(response.status,200);assert.equal((await response.json()).firstAccess,undefined);
 assert.equal((await handleAdminAuthApi(login({username:'gestor_demo',password:'original-token-2026'}),db,cfg)).status,401);
 }finally{db.sqlite.close();}
});
