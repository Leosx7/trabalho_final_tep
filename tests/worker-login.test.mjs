import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const { default: worker } = await import('../dist/server/index.js');
const migrations = readdirSync('drizzle').filter(file => file.endsWith('.sql')).sort().map(file => readFileSync(join('drizzle', file), 'utf8')).join('\n');
const context = { waitUntil() {}, passThroughOnException() {} };

test('hosted alias redirects to the custom domain before authentication or API handling', async () => {
  const env = { ASSETS: { fetch() { throw new Error('Alias must not serve assets'); } } };
  for (const [method, path] of [['GET', '/'], ['HEAD', '/administrador/clientes?busca=teste'], ['POST', '/api/admin/login'], ['GET', '/api/whatsapp/webhook?hub.challenge=123']]) {
    const response = await worker.fetch(new Request('https://mega-engenharia-locacoes.lj833946.chatgpt.site' + path, { method }), env, context);
    assert.equal(response.status, 308);
    assert.equal(response.headers.get('location'), 'https://megaengenharialocacoes.com.br' + path);
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(await response.text(), '');
  }
});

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

test('worker preserves the request body for administrator login', async () => {
  const db = database();
  const username = 'integration-admin';
  const password = 'integration-test-password';
  const env = {
    DB: db,
    ASSETS: { fetch: async () => new Response('Not found', { status: 404 }) },
    MEGA_ADMIN_ACCOUNTS: JSON.stringify([{ username, displayName: "Integration Admin", passwordHash: await passwordHash(password) }]),
    MEGA_ADMIN_SESSION_SECRET: 'integration-session-secret-that-is-longer-than-32-characters',
    MEGA_DATA_ENCRYPTION_KEY: Buffer.alloc(32, 4).toString('base64url'),
  };
  try {
    const response = await worker.fetch(new Request('https://mega.test/api/admin/login', {
      method: 'POST',
      headers: { origin: 'https://mega.test', 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'x-mega-intent': 'admin-login', 'cf-connecting-ip': '192.0.2.50' },
      body: JSON.stringify({ username, password }),
    }), env, context);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('set-cookie'), /^__Host-mega_first=/);
    assert.equal((await response.json()).firstAccess,true);
    const cookie=response.headers.get('set-cookie').split(';')[0];
    const blocked=await worker.fetch(new Request('https://mega.test/administrador',{headers:{cookie}}),env,context);assert.equal(blocked.status,303);assert.equal(blocked.headers.get('location'),'https://mega.test/criar-senha');
    const apiBlocked=await worker.fetch(new Request('https://mega.test/api/admin/lots',{headers:{cookie}}),env,context);assert.equal(apiBlocked.status,403);
  } finally { db.sqlite.close(); }
});

test('team permissions protect pages and APIs independently of forged headers or other signed-in identities', async () => {
  const db = database();
  const sessionSecret = 'team-test-session-secret-longer-than-thirty-two-characters';
  const sectionsFor = name => ['projetista_demo','projetista_antigo_demo','outsider','engenheira_demo'].includes(name) ? ['projetos'] : ['reservas', 'documentos', 'projetos'];
  const accounts = await Promise.all(['admin_demo', 'gestora_demo', 'gestor_demo', 'engenheira_demo', 'projetista_demo', 'projetista_antigo_demo', 'outsider'].map(async username => ({ username, displayName: username, passwordHash: await passwordHash('test-token-' + username), sections: sectionsFor(username) })));
  const env = { DB: db, ASSETS: { fetch: async () => new Response('Not found', { status: 404 }) }, MEGA_ADMIN_ACCOUNTS: JSON.stringify(accounts), MEGA_ADMIN_SESSION_SECRET: sessionSecret, MEGA_ADMIN_EMAILS: 'owner@example.test', MEGA_DATA_ENCRYPTION_KEY: Buffer.alloc(32, 4).toString('base64url') };
  try {
    for (const account of accounts) {
      db.sqlite.prepare('DELETE FROM rate_limits').run();
      const login = await worker.fetch(new Request('https://mega.test/api/admin/login', { method: 'POST', headers: { origin: 'https://mega.test', 'content-type': 'application/json', 'x-mega-intent': 'admin-login' }, body: JSON.stringify({ username: account.username, password: 'test-token-' + account.username }) }), env, context);
      assert.equal(login.status, 200);
      const firstCookie = login.headers.get('set-cookie').split(';')[0];
      const created=await worker.fetch(new Request('https://mega.test/api/admin/create-password',{method:'POST',headers:{origin:'https://mega.test','content-type':'application/json','x-mega-intent':'admin-login',cookie:firstCookie},body:JSON.stringify({password:'new-secure-password-'+account.username,confirmPassword:'new-secure-password-'+account.username})}),env,context);
      assert.equal(created.status,200);
      const cookie=created.headers.get('set-cookie').split(';')[0];
      const effectiveSections = [...new Set([...account.sections,...(['engenheira_demo','projetista_demo','projetista_antigo_demo'].includes(account.username)?['documentos','clientes']:[])])];
      const headers = { cookie, accept: 'text/html', 'x-mega-role': 'admin', 'x-mega-team-sections': 'reservas,documentos,projetos', 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'owner@example.test' };
      for (const [section, suffix] of [['reservas', ''], ['documentos', '/documentos'], ['projetos', '/projetos'], ['clientes', '/clientes'],['lotes','/lotes'],['historico','/historico'],['acessos','/acessos'],['processos','/processos'],['processos','/logins-clientes']]) {
        const response = await worker.fetch(new Request('https://mega.test/administrador' + suffix, { headers }), env, context);
        const allowed = section==='clientes'?['admin_demo','gestora_demo','gestor_demo','engenheira_demo','projetista_demo','projetista_antigo_demo'].includes(account.username):['processos','lotes','historico','acessos'].includes(section) ? ['admin_demo', 'gestora_demo', 'gestor_demo'].includes(account.username) : effectiveSections.includes(section);
        assert.equal(response.status, allowed ? 200 : section === 'reservas' ? 303 : 403, account.username + ': ' + section);
        const html = await response.text();
        if (allowed) {
          for (const link of ['documentos', 'projetos']) assert.equal(html.includes('href="/administrador/' + link + '"'), effectiveSections.includes(link), account.username + ': nav ' + link);
          if (!account.sections.includes('reservas')) assert.ok(!html.includes('Reservas dos clientes'));
          assert.ok(html.includes(account.displayName));
        } else if (section === 'reservas') assert.equal(response.headers.get('location'), 'https://mega.test/administrador/' + (effectiveSections.includes('documentos') ? 'documentos' : effectiveSections[0]));
      }
      if(['admin_demo','gestora_demo','gestor_demo'].includes(account.username)) {
        const logins=await worker.fetch(new Request('https://mega.test/administrador/logins-clientes',{headers}),env,context);
        assert.equal(logins.status,200);assert.match(await logins.text(),/Logins dos clientes/);
      }
      const engineeringPage=await worker.fetch(new Request('https://mega.test/administrador/engenharia',{headers}),env,context);
      assert.equal(engineeringPage.status,['admin_demo','gestora_demo','gestor_demo','engenheira_demo'].includes(account.username)?200:403,account.username+': engineering restriction');
      const docsResponse=await worker.fetch(new Request('https://mega.test/api/workspace/files?section=documentos',{headers}),env,context);
      assert.equal(docsResponse.status,effectiveSections.includes('documentos')?200:403,account.username+': documents API');
      if(['engenheira_demo','projetista_demo','projetista_antigo_demo'].includes(account.username)) {
        db.sqlite.prepare("INSERT INTO team_profiles(username,role) VALUES (?,'projetista')").run(account.username);
        const designerDocs=await worker.fetch(new Request('https://mega.test/api/workspace/files?section=documentos',{headers}),env,context);
        assert.equal(designerDocs.status,200,account.username+': designer documents grant');
        db.sqlite.prepare('DELETE FROM team_profiles WHERE username=?').run(account.username);
      }
      for (const method of ['GET', 'DELETE']) {
        const suffix = method === 'DELETE' ? '/00000000-0000-0000-0000-000000000000' : '';
        const response = await worker.fetch(new Request('https://mega.test/api/admin/reservations' + suffix, { method, headers: { ...headers, origin: 'https://mega.test', 'x-mega-intent': 'reservation' } }), env, context);
        assert.equal(response.status, account.sections.includes('reservas') ? method === 'GET' ? 200 : 404 : 403);
        await response.text();
      }
      const wa=await worker.fetch(new Request('https://mega.test/api/admin/whatsapp-tests',{headers}),env,context);
      assert.equal(wa.status,account.username==='admin_demo'?200:403,account.username+': WhatsApp test API restriction');
      const waPage=await worker.fetch(new Request('https://mega.test/administrador/whatsapp-testes',{headers}),env,context);
      assert.equal(waPage.status,account.username==='admin_demo'?200:403,account.username+': WhatsApp test page restriction');
      for(const path of ['lots','activity','access']) {
        const response=await worker.fetch(new Request('https://mega.test/api/admin/'+path,{headers}),env,context);
        assert.equal(response.status,account.sections.includes('reservas')?200:403);
      }
      const operations=await worker.fetch(new Request('https://mega.test/api/admin/operations/summary',{headers}),env,context);
      assert.equal(operations.status,['admin_demo','gestora_demo','gestor_demo'].includes(account.username)?200:403,account.username+': operations permissions');
      const processApi=await worker.fetch(new Request('https://mega.test/api/process-admin/clients',{headers}),env,context);
      assert.equal(processApi.status,['admin_demo','gestora_demo','gestor_demo'].includes(account.username)?200:403);
      if (account.username === 'admin_demo') {
        const restrictedEnv = { ...env, MEGA_ADMIN_ACCOUNTS: JSON.stringify(accounts.map(a => a.username === 'admin_demo' ? { ...a, sections: ['projetos'] } : a)) };
        const restricted = await worker.fetch(new Request('https://mega.test/api/admin/reservations', { headers }), restrictedEnv, context);
        assert.equal(restricted.status, 403, 'permission changes apply to existing sessions immediately');
        await restricted.text();
      }
    }
    for (const suffix of ['/documentos', '/projetos', '/clientes', '/processos', '/logins-clientes']) {
      const forged = await worker.fetch(new Request('https://mega.test/administrador' + suffix, { headers: { accept: 'text/html', 'x-mega-admin-session': 'valid', 'x-mega-team-sections': 'documentos,projetos' } }), { ...env, MEGA_ADMIN_EMAILS: '' }, context);
      const html = await forged.text();
      assert.ok([302,303,307,308].includes(forged.status) || html.includes('/login'));
      assert.ok(!html.includes('Categorias de documentos') && !html.includes('Categorias de projetos'));
    }
  } finally { db.sqlite.close(); }
});

test('webhook challenge is reachable without login while setup rejects forged admin_demo headers',async()=>{
 const db=database();const env={DB:db,ASSETS:{fetch:async()=>new Response('Not found',{status:404})},WHATSAPP_WEBHOOK_VERIFY_TOKEN:'fixture-verify'};
 try{
  const challenge=await worker.fetch(new Request('https://mega.test/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=fixture-verify&hub.challenge=123'),env,context);assert.equal(challenge.status,200);assert.equal(await challenge.text(),'123');
  const denied=await worker.fetch(new Request('https://mega.test/api/admin/whatsapp-tests/webhook',{headers:{'x-mega-admin-session':'valid','x-mega-admin-username':'admin_demo','x-mega-team-sections':'reservas'}}),env,context);assert.equal(denied.status,401);
 }finally{db.sqlite.close();}
});

test('worker connects confirmed self-service accounts to process and finance without trusting identity headers',async()=>{
 const db=database(),original=globalThis.fetch;
 const env={DB:db,ASSETS:{fetch:async()=>new Response('Not found',{status:404})},MEGA_ADMIN_SESSION_SECRET:'worker-process-fixture-secret-long-enough',MEGA_CLIENT_SESSION_SECRET:'worker-client-fixture-secret-long-enough',SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture'};
 globalThis.fetch=async()=>Response.json({id:'worker-self-fixture',email:'owner@example.test',email_confirmed_at:'2026-01-01T00:00:00Z'});
 try{
  db.sqlite.prepare("INSERT INTO workspace_clients(id,name,email,created_at,created_by) VALUES ('self','Fixture Owner','owner@example.test','2026-01-01','admin_demo')").run();
  const login=await worker.fetch(new Request('https://mega.test/api/auth/session',{method:'POST',headers:{origin:'https://mega.test','x-mega-intent':'client-auth',authorization:'Bearer fixture.token'}}),env,context);assert.equal(login.status,200);
  const cookie=login.headers.get('set-cookie').split(';')[0];
  const me=await worker.fetch(new Request('https://mega.test/api/process-client/me',{headers:{cookie}}),env,context);assert.equal(me.status,200);assert.equal((await me.json()).client.id,'self');
  const finance=await worker.fetch(new Request('https://mega.test/api/finance/client',{headers:{cookie}}),env,context);assert.equal(finance.status,200);assert.deepEqual((await finance.json()).invoices,[]);
  const fake=await worker.fetch(new Request('https://mega.test/api/process-client/me',{headers:{'x-mega-client-session':'valid','oai-authenticated-user-id':'supabase:worker-self-fixture','oai-authenticated-user-email':'owner@example.test'}}),env,context);assert.equal(fake.status,401);
 }finally{globalThis.fetch=original;db.sqlite.close();}
});
