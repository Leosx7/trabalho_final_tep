import assert from 'node:assert/strict';
import test from 'node:test';
const {default:worker}=await import('../dist/server/index.js');
const env={ASSETS:{fetch:async()=>new Response('Not found',{status:404})}};
const context={waitUntil(){},passThroughOnException(){}};
test('public catalog renders brand, seven houses and accessible controls without leaking customers',async()=>{
 const response=await worker.fetch(new Request('https://mega.test/inicio',{headers:{accept:'text/html','x-mega-request-origin':'https://evil.test'}}),env,context);
 assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/text\/html/);
 const html=await response.text();assert.match(html,/Mega Engenharia e Locações/);assert.match(html,/lang="pt-BR"/);assert.match(html,/Planta 7/);assert.match(html,/alterações desejadas/i);assert.match(html,/minhas reservas/i);assert.match(html,/Pular para o conteúdo/);assert.match(html,/https:\/\/mega.test\/og.png/);assert.doesNotMatch(html,/Starter Project|window\.storage|https:\/\/evil.test\/og.png/);
 const policy=response.headers.get('content-security-policy');assert.match(policy,/script-src-attr 'none'/);assert.match(policy,/object-src 'none'/);assert.doesNotMatch(policy.split(';').find(d=>d.trim().startsWith('script-src ')),/unsafe-inline|unsafe-eval/);
 const nonce=policy.match(/'nonce-([^']+)'/)[1];const scripts=[...html.matchAll(/<script\b[^>]*>/g)].map(m=>m[0]);assert.ok(scripts.length>0);for(const script of scripts){if(script.includes('application/ld+json'))continue;assert.ok(script.includes(`nonce="${nonce}"`),'script missing matching nonce: '+script);}
 assert.equal(response.headers.get('x-content-type-options'),'nosniff');assert.equal(response.headers.get('referrer-policy'),'no-referrer');assert.match(response.headers.get('cache-control'),/no-store/);
});
test('root opens the login screen first',async()=>{
 const response=await worker.fetch(new Request('https://mega.test/',{headers:{accept:'text/html'}}),env,context);
 const html=await response.text();
 assert.ok([302,303,307,308].includes(response.status)||html.includes('/login'),'root must redirect to login');
});
test('worker API responds safely when production binding is missing',async()=>{
 const response=await worker.fetch(new Request('https://mega.test/api/lots'),env,context);assert.equal(response.status,503);assert.match(response.headers.get('content-security-policy'),/default-src/);assert.doesNotMatch(await response.text(),/stack|SQLITE|owner_id/);
});
test('CSP nonces are fresh for each document',async()=>{
 const a=await worker.fetch(new Request('https://mega.test/',{headers:{accept:'text/html'}}),env,context);
 const b=await worker.fetch(new Request('https://mega.test/',{headers:{accept:'text/html'}}),env,context);
 assert.notEqual(a.headers.get('content-security-policy'),b.headers.get('content-security-policy'));await a.text();await b.text();
});

test('login page offers isolated client and administrator authentication',async()=>{
 const response=await worker.fetch(new Request('https://mega.test/login',{headers:{accept:'text/html'}}),env,context);
 assert.equal(response.status,200);const html=await response.text();
 for(const expected of ['Sou cliente','Equipe Mega','Criar cadastro','Entrar como administrador','Apenas visualizar o site','href="/inicio"','Google','type="password"','Dados privados'])assert.ok(html.includes(expected),'missing '+expected);
 assert.ok(!html.includes('/signin-with-chatgpt?return_to=%2Fadministrador'),'admin uses the separate server-side credential');
 assert.ok(!html.includes('MEGA_ADMIN_PASSWORD_HASH'),'server secret name leaked');
});
test('reservation signup keeps the selected lot and returns the client to it',async()=>{
 const response=await worker.fetch(new Request('https://mega.test/login?cadastro=cliente&lote=D.02',{headers:{accept:'text/html'}}),env,context);
 assert.equal(response.status,200);const html=await response.text();
 for(const expected of ['Cadastre-se para reservar','reserva do lote D.02','Criar cadastro','D.02'])assert.ok(html.includes(expected),'missing '+expected);
});
test('protected client and admin pages do not expose private content anonymously',async()=>{
 const client=await worker.fetch(new Request('https://mega.test/cliente',{headers:{accept:'text/html'}}),env,context);
 const clientHtml=await client.text();assert.equal(client.status,200);assert.ok(clientHtml.includes('Verificando sua sessão'));assert.ok(!clientHtml.includes('Reservas da minha conta'));
 const admin=await worker.fetch(new Request('https://mega.test/administrador',{headers:{accept:'text/html'}}),env,context);
 const adminHtml=await admin.text();assert.ok([302,303,307,308].includes(admin.status)||adminHtml.includes('/login'),'missing admin login redirect');
 assert.ok(!adminHtml.includes('Reservas dos clientes'),'anonymous admin content leak');
});
test('client is denied the admin page even with a forged internal role header',async()=>{
 const response=await worker.fetch(new Request('https://mega.test/administrador',{headers:{accept:'text/html','oai-authenticated-user-id':'client','oai-authenticated-user-email':'client@example.test','x-mega-role':'admin'}}),{...env,MEGA_ADMIN_EMAILS:'manager@example.test'},context);
 assert.equal(response.status,403);const html=await response.text();assert.ok(html.includes('Acesso não autorizado'));assert.ok(!html.includes('Reservas dos clientes'));
});
test('authorized administrator renders management while client shell never exposes admin content',async()=>{
 const headers={accept:'text/html','oai-authenticated-user-id':'manager','oai-authenticated-user-email':'manager@example.test'};
 const admin=await worker.fetch(new Request('https://mega.test/administrador',{headers}),{...env,MEGA_ADMIN_EMAILS:'manager@example.test'},context);
 assert.equal(admin.status,200);assert.ok((await admin.text()).includes('Reservas dos clientes'));
 const client=await worker.fetch(new Request('https://mega.test/cliente',{headers:{...headers,'oai-authenticated-user-id':'client','oai-authenticated-user-email':'client@example.test'}}),{...env,MEGA_ADMIN_EMAILS:'manager@example.test'},context);
 assert.equal(client.status,200);const html=await client.text();assert.ok(html.includes('Verificando sua sessão'));assert.ok(!html.includes('Reservas dos clientes'));
});
