import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const bundle = await build({ entryPoints: ['lib/client-auth.ts'], bundle: true, platform: 'node', format: 'esm', write: false });
const { getClientSession, handleClientAuthApi } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const origin = 'https://mega.test';
const secret = 'client-session-test-secret-with-more-than-32-characters';
const config = { supabaseUrl: 'https://project.supabase.co', publishableKey: 'sb_publishable_test', sessionSecret: secret, googleEnabled: false };

function authRequest(path, token = 'valid.token.value', extra = {}) {
  const headers = new Headers({ origin, 'sec-fetch-site': 'same-origin', 'x-mega-intent': 'client-auth', authorization: `Bearer ${token}` });
  for (const [key, value] of Object.entries(extra)) value === null ? headers.delete(key) : headers.set(key, value);
  return new Request(origin + path, { method: 'POST', headers });
}

test('public auth config exposes only publishable settings', async () => {
  const response = await handleClientAuthApi(new Request(origin + '/api/auth/config'), config);
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.match(text, /sb_publishable_test/);
  assert.doesNotMatch(text, /client-session-test-secret/);
});

test('client session validates the Supabase token and signs a hardened cookie', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, options) => {
    assert.equal(options.headers.apikey, config.publishableKey);
    assert.equal(options.headers.Authorization, 'Bearer valid.token.value');
    return Response.json({ id: '5d7d9d5c-44c3-4fb7-a46d-596e02acf4ca', email: 'CLIENT@EXAMPLE.TEST', user_metadata: { full_name: 'Cliente Teste' } });
  };
  try {
    const response = await handleClientAuthApi(authRequest('/api/auth/session'), config);
    assert.equal(response.status, 200);
    const setCookie = response.headers.get('set-cookie');
    assert.match(setCookie, /^__Host-mega_client=/);
    assert.match(setCookie, /HttpOnly/); assert.match(setCookie, /Secure/); assert.match(setCookie, /SameSite=Lax/);
    const cookie = setCookie.split(';', 1)[0];
    const session = await getClientSession(new Request(origin, { headers: { cookie } }), secret);
    assert.deepEqual(session, { id: 'supabase:5d7d9d5c-44c3-4fb7-a46d-596e02acf4ca', email: 'client@example.test', displayName: 'Cliente Teste' });
    assert.equal(await getClientSession(new Request(origin, { headers: { cookie: cookie + 'x' } }), secret), null);
  } finally { globalThis.fetch = originalFetch; }
});

test('client auth rejects foreign origins and invalid tokens', async () => {
  const foreign = await handleClientAuthApi(authRequest('/api/auth/session', 'valid.token.value', { origin: 'https://evil.test' }), config);
  assert.equal(foreign.status, 403);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ message: 'invalid' }, { status: 401 });
  try { assert.equal((await handleClientAuthApi(authRequest('/api/auth/session'), config)).status, 401); }
  finally { globalThis.fetch = originalFetch; }
});

const transportBundle = await build({entryPoints:['lib/client-auth-transport.ts'],bundle:true,platform:'node',format:'esm',write:false});
const {clientAuthFetch,clientAuthError,clientFormError}=await import('data:text/javascript;base64,'+Buffer.from(transportBundle.outputFiles[0].text).toString('base64'));
const {DatabaseSync}=await import('node:sqlite');
function providerDb(){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec('CREATE TABLE rate_limits(key TEXT PRIMARY KEY,window_start INTEGER NOT NULL,attempts INTEGER NOT NULL)');
 return {sqlite,prepare(sql){const st=sqlite.prepare(sql);let args=[];return {bind(...v){args=v;return this;},async first(){return st.get(...args)||null;}};}};
}
function providerRequest(endpoint,body={},extra={}){
 return new Request(origin+'/api/auth/provider/'+endpoint,{method:'POST',headers:{origin,'sec-fetch-site':'same-origin','x-mega-intent':'client-auth','content-type':'application/json',...extra},body:JSON.stringify(body)});
}

test('login and signup use the same-origin transport while keeping SDK responses and server validation',async()=>{
 const {createClient}=await import('@supabase/supabase-js');
 const original=globalThis.fetch;const db=providerDb();const calls=[];
 globalThis.fetch=async(input,init)=>{
  if(String(input).startsWith('/api/auth/provider/')){
   const headers=new Headers(init.headers);headers.set('origin',origin);headers.set('sec-fetch-site','same-origin');
   return handleClientAuthApi(new Request(origin+input,{...init,headers}),config,db);
  }
  calls.push({url:String(input),init});
  if(String(input).includes('/token'))return Response.json({error_code:'invalid_credentials',msg:'Invalid login credentials'},{status:400});
  return Response.json({user:{id:'test-user',email:'test@example.test'},session:null});
 };
 const client=createClient(config.supabaseUrl,config.publishableKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:clientAuthFetch(config.supabaseUrl)}});
 try{
  const login=await client.auth.signInWithPassword({email:'test@example.test',password:'synthetic-test-only'});
  assert.equal(login.error.message,'Invalid login credentials');
  const signup=await client.auth.signUp({email:'test@example.test',password:'synthetic-test-only',options:{data:{full_name:'Teste'},emailRedirectTo:origin+'/login?confirmado=1'}});
  assert.equal(signup.error,null);assert.equal(signup.data.user.id,'test-user');
  assert.equal(calls.length,2);assert.equal(new URL(calls[0].url).origin,config.supabaseUrl);
  assert.equal(calls[0].init.headers.get('apikey'),config.publishableKey);
  assert.equal(JSON.parse(calls[1].init.body).data.full_name,'Teste');
  assert.equal(calls[1].init.redirect,'manual');
 }finally{globalThis.fetch=original;db.sqlite.close();}
});

test('auth relay blocks foreign origins, arbitrary destinations, oversized bodies and excess requests',async()=>{
 const db=providerDb();const original=globalThis.fetch;let called=0;
 globalThis.fetch=async()=>{called++;return Response.json({msg:'Invalid login credentials'},{status:400});};
 try{
  assert.equal((await handleClientAuthApi(providerRequest('token',{}, {origin:'https://evil.test'}),config,db)).status,403);
  assert.equal((await handleClientAuthApi(providerRequest('admin/users'),config,db)).status,405);
  assert.equal((await handleClientAuthApi(providerRequest('signup?redirect_to=https://evil.test'),config,db)).status,400);
  assert.equal((await handleClientAuthApi(providerRequest('signup',{data:'x'.repeat(17000)}),config,db)).status,400);
  assert.equal(called,0);
  db.sqlite.exec('DELETE FROM rate_limits');
  for(let i=0;i<60;i++)assert.equal((await handleClientAuthApi(providerRequest('token'),config,db)).status,400);
  assert.equal((await handleClientAuthApi(providerRequest('token'),config,db)).status,429);
  assert.equal(called,60);
  assert.ok(!db.sqlite.prepare('SELECT key FROM rate_limits').get().key.includes('test@example'));
 }finally{globalThis.fetch=original;db.sqlite.close();}
});

test('provider outage returns a Portuguese retryable error and never exposes secrets or credentials',async()=>{
 const db=providerDb();const original=globalThis.fetch;
 globalThis.fetch=async()=>{throw new Error('private provider details');};
 try{
  const response=await handleClientAuthApi(providerRequest('token',{email:'private@example.test',password:'never-log-me'}),config,db);
  assert.equal(response.status,503);const body=await response.text();
  assert.match(body,/Não foi possível conectar/);assert.doesNotMatch(body,/private|never-log|client-session-test-secret/);
  assert.match(clientAuthError(new TypeError('Failed to fetch')),/Verifique sua conexão/);
  assert.equal(clientAuthError(new Error('Invalid login credentials')),'E-mail ou senha inválidos.');
 }finally{globalThis.fetch=original;db.sqlite.close();}
});

test('a failed config request is not cached forever',async()=>{
 const b=await build({entryPoints:['lib/supabase-client.ts'],bundle:true,platform:'node',format:'esm',write:false});
 const {getAuthConfig}=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'));
 const original=globalThis.fetch;let count=0;
 globalThis.fetch=async()=>{if(++count===1)throw new TypeError('Failed to fetch');return Response.json({supabaseUrl:config.supabaseUrl,publishableKey:config.publishableKey});};
 try{await assert.rejects(getAuthConfig());assert.equal((await getAuthConfig()).supabaseUrl,config.supabaseUrl);assert.equal(count,2);}
 finally{globalThis.fetch=original;}
});

test('Workers-compatible fetch refuses upstream redirects without following them',async()=>{
 const db=providerDb();const original=globalThis.fetch;let calls=0;
 globalThis.fetch=async(_url,init)=>{
  if(init.redirect==='error')throw new TypeError('Invalid redirect value in Workers');
  assert.equal(init.redirect,'manual');calls++;
  return new Response(null,{status:302,headers:{location:'https://other.example.test/collect'}});
 };
 try{
  const response=await handleClientAuthApi(providerRequest('token'),config,db);
  assert.equal(response.status,503);assert.equal(calls,1);assert.equal(response.headers.get('location'),null);
 }finally{globalThis.fetch=original;db.sqlite.close();}
});


test('client-facing password and signup errors are translated without leaking unknown provider details',()=>{
 const cases=[
  [{code:'weak_password',message:'Password should be at least 12 characters',reasons:['length']},'Sua senha está curta. Use pelo menos 12 caracteres.'],
  [{code:'weak_password',message:'Password should contain required characters',reasons:['characters']},'Sua senha precisa ser mais forte. Inclua letras maiúsculas, letras minúsculas, números e um símbolo, como !, @ ou #.'],
  [{code:'weak_password',message:'Password is compromised',reasons:['pwned']},'Essa senha já apareceu em vazamentos. Escolha uma senha diferente e que você não use em outros sites.'],
  [{code:'same_password',message:'New password should be different from the old password.'},'Escolha uma nova senha diferente da senha anterior.'],
  [{code:'email_address_invalid',message:'Invalid email'},'Confira seu e-mail. Digite um endereço válido, como nome@exemplo.com.'],
  [{code:'over_request_rate_limit',message:'Too many requests'},'Foram feitas muitas tentativas em pouco tempo. Aguarde alguns minutos e tente novamente.'],
  [new Error('Password should be at least 6 characters.'),'Sua senha está curta. Use pelo menos 10 caracteres.'],
  [new Error('Informe seu nome completo.'),'Informe seu nome completo.'],
 ];
 for(const [error,expected] of cases)assert.equal(clientAuthError(error),expected);
 assert.equal(clientAuthError(new Error('Unhandled database error for private@example.test')),'Não foi possível concluir esta tentativa. Confira os dados e tente novamente. Se continuar, fale com a equipe Mega.');
});

test('inline form validation explains missing fields and short passwords without native browser popups',()=>{
 const valid={mode:'signup',name:'Cliente Teste',email:'test@example.test',password:'SenhaForte123!',confirmPassword:''};
 assert.equal(clientFormError(valid),null);
 assert.match(clientFormError({...valid,name:''}),/nome completo/);
 assert.match(clientFormError({...valid,email:'invalid'}),/e-mail/);
 assert.equal(clientFormError({...valid,password:'123'}),'Sua senha está curta. Use pelo menos 10 caracteres.');
 assert.match(clientFormError({...valid,mode:'recovery',confirmPassword:'different'}),/senhas não são iguais/);
 assert.equal(clientFormError({...valid,mode:'forgot',password:''}),null);
 assert.equal(clientFormError({...valid,mode:'login',email:'cliente-123'}),null);
});


test('character requirements containing at least never become a short-password error',()=>{
 const message='Password should contain at least one character of each: abcdefghijklmnopqrstuvwxyz, ABCDEFGHIJKLMNOPQRSTUVWXYZ, 0123456789, !@#$%^&*';
 for(const error of [new Error(message),{code:'weak_password',message,reasons:['characters']},{code:'weak_password',message,reasons:[]}]){
  const text=clientAuthError(error);
  assert.match(text,/letras maiúsculas/);assert.match(text,/números/);assert.match(text,/símbolo/);assert.doesNotMatch(text,/curta|pelo menos 10/);
 }
 assert.match(clientAuthError({code:'weak_password',message:'Password must contain at least 1 character of each type.',reasons:['characters']}),/mais forte/);
 assert.equal(clientAuthError(new Error('Password should be at least 12 characters.')),'Sua senha está curta. Use pelo menos 12 caracteres.');
 assert.equal(clientFormError({mode:'signup',name:'Cliente Teste',email:'test@example.test',password:'abcdefghijkl',confirmPassword:''}),null);
});
