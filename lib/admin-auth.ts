import { readJson, transaction } from './db-utils';
import { canAccessClients, canAccessEngineering, canonicalTeamUsername } from "./workspace-config";
import { parseTeamSections, type TeamSection } from "./team-access";
import type { Database } from "./reservations-api";

const COOKIE_NAME = "__Host-mega_admin";
const SESSION_SECONDS = 8 * 60 * 60;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 5;
const encoder = new TextEncoder();

type AdminConfig = {
  accounts?: string;
  sessionSecret?: string;
};

type AdminAccount = { username: string; displayName: string; passwordHash: string; email?: string; sections?: TeamSection[] };

export function adminAccounts(value = ""): AdminAccount[] {
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed) || parsed.length > 50) return [];
    const usernames = new Set<string>();
    for (const account of parsed) {
      if(account?.username==='gestor_antigo_demo'){account.username='gestor_demo';account.displayName='gestor_demo';}
      if (!account || typeof account.username !== "string" || !/^[a-z0-9_-]{1,80}$/.test(account.username) ||
          typeof account.displayName !== "string" || !account.displayName || account.displayName.length > 80 ||
          typeof account.passwordHash !== "string" || usernames.has(account.username)) return [];
      usernames.add(account.username);
    }
    return parsed;
  } catch { return []; }
}

function base64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) difference |= left[index] ^ right[index];
  return difference === 0;
}

async function digest(value: string) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

async function hmac(value: string, secret: string) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}

export async function verifyPassword(password: string, stored: string) {
  const [algorithm, iterationsText, saltText, expectedText] = stored.split("$");
  const iterations = Number(iterationsText);
  if (algorithm !== "pbkdf2-sha256" || !Number.isInteger(iterations) || iterations < 100_000 || iterations > 1_000_000) return false;
  try {
    const salt = fromBase64Url(saltText);
    const expected = fromBase64Url(expectedText);
    if (salt.length < 16 || expected.length !== 32) return false;
    const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
    const derived = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256));
    return constantTimeEqual(derived, expected);
  } catch {
    return false;
  }
}

function cookieValue(request: Request, cookieName = COOKIE_NAME) {
  const cookies = request.headers.get("cookie") ?? "";
  for (const part of cookies.split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === cookieName) return value.join("=");
  }
  return "";
}

export async function issueAdminSessionCookie(secret: string, account: AdminAccount, now = Date.now()) {
  const expires = Math.floor(now / 1000) + SESSION_SECONDS;
  const nonce = base64Url(crypto.getRandomValues(new Uint8Array(18)));
  const fingerprint = base64Url(await digest(account.passwordHash));
  const payload = `v2.${expires}.${nonce}.${account.username}.${fingerprint}`;
  const signature = base64Url(await hmac(payload, secret));
  return `${COOKIE_NAME}=${payload}.${signature}; Path=/; Max-Age=${SESSION_SECONDS}; HttpOnly; Secure; SameSite=Strict`;
}

export async function getAdminSession(request: Request, secret = "", accounts = "", now = Date.now(), db?: Database) {
  if (secret.length < 32) return null;
  const parts = cookieValue(request).split(".");
  if (parts.length !== 6 || parts[0] !== "v2") return null;
  const expires = Number(parts[1]);
  const nowSeconds = Math.floor(now / 1000);
  if (!Number.isInteger(expires) || expires <= nowSeconds || expires > nowSeconds + SESSION_SECONDS + 300) return null;
  try {
    const supplied = fromBase64Url(parts[5]);
    const expected = await hmac(parts.slice(0, 5).join("."), secret);
    if (!constantTimeEqual(supplied, expected)) return null;
    const account = adminAccounts(accounts).find(item => item.username === canonicalTeamUsername(parts[3]));
    if (!account || !db) return null;
    if(account.username==='gestor_demo')await migrateMaykon(db);
    const credential=await db.prepare('SELECT password_hash,initial_completed FROM team_credentials WHERE username=?').bind(account.username).first<{password_hash:string|null;initial_completed:number}>();
    if(!credential?.initial_completed || !credential.password_hash || base64Url(await digest(credential.password_hash)) !== parts[4]) return null;
    const profile=await db.prepare('SELECT role FROM team_profiles WHERE username=?').bind(account.username).first<{role:string}>();
    // Owner-authorized additive grant, also applied to existing signed sessions.
    // projetista_demo is the existing account spelling; projetista_antigo_demo is accepted for that named grant too.
    const staffGrant: TeamSection[] = ['engenheira_demo','projetista_demo','projetista_antigo_demo'].includes(account.username) ? ['documentos','clientes'] : [];
    if(account.username==='engenheira_demo')staffGrant.push('engenharia');
    if(['projetista_demo','projetista_antigo_demo'].includes(account.username))staffGrant.push('projetos');
    const sections = parseTeamSections([...parseTeamSections(account.sections), ...staffGrant]).filter(s=>s!=='engenharia'||canAccessEngineering(account.username));
    if(profile?.role==='projetista')return {username:account.username,displayName:account.displayName,role:'projetista',sections:parseTeamSections(['projetos', ...staffGrant]).filter(s=>s!=='engenharia'||canAccessEngineering(account.username))};
    return { role:'equipe', username: account.username, displayName: account.displayName, sections: [...sections.filter(s => !["clientes","processos","lotes","historico","acessos","financeiro"].includes(s)), ...staffGrant.filter(s=>s==='clientes'), ...(sections.includes("reservas") ? ["lotes" as const,"historico" as const,"acessos" as const,"financeiro" as const] : []), ...(canAccessClients(account.username) && sections.includes("reservas") ? ["clientes" as const,"processos" as const] : [])] };
  } catch { return null; }
}

export async function hasValidAdminSession(request: Request, secret = "", now = Date.now(), accounts = "", db?:Database) {
  return Boolean(await getAdminSession(request, secret, accounts, now, db));
}

function json(value: unknown, status = 200, extra: Record<string, string> = {}) {
  return Response.json(value, { status, headers: {
    "Cache-Control": "private, no-store, max-age=0",
    "Vary": "Cookie",
    "X-Content-Type-Options": "nosniff",
    ...extra,
  } });
}

function validOrigin(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  return request.headers.get("origin") === new URL(request.url).origin && (!site || site === "same-origin");
}

async function loginKey(request: Request, secret: string) {
  const address = request.headers.get("cf-connecting-ip") ?? "unknown";
  return `admin-login:${base64Url(await digest(`${secret}:${address}`))}`;
}

async function allowLogin(db: Database, key: string, now: number) {
  const windowStart = Math.floor(now / LOGIN_WINDOW_MS) * LOGIN_WINDOW_MS;
  const row = await db.prepare(`INSERT INTO rate_limits (key, window_start, attempts) VALUES (?, ?, 1)
    ON CONFLICT(key) DO UPDATE SET
    attempts = CASE WHEN rate_limits.window_start < excluded.window_start THEN 1 ELSE rate_limits.attempts + 1 END,
    window_start = excluded.window_start
    WHERE rate_limits.window_start < excluded.window_start OR rate_limits.attempts < ? RETURNING attempts`)
    .bind(key, windowStart, MAX_LOGIN_ATTEMPTS).first();
  return Boolean(row);
}

async function credentials(request: Request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) return null;
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (!bytes.length || bytes.length > 2048) return null;
  try {
    const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    if (Object.keys(value).some(key => !["username", "password"].includes(key))) return null;
    if (typeof value.username !== "string" || typeof value.password !== "string") return null;
    if (!value.username.trim() || value.username.length > 80 || !value.password || value.password.length > 128) return null;
    return { username: canonicalTeamUsername(value.username.trim().toLocaleLowerCase("pt-BR")), password: value.password };
  } catch {
    return null;
  }
}


const FIRST_COOKIE='__Host-mega_first';
export async function hashPassword(password:string){
 const salt=crypto.getRandomValues(new Uint8Array(16));const key=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
 const value=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt,iterations:100000},key,256);
 return `pbkdf2-sha256$100000$${base64Url(salt)}$${base64Url(new Uint8Array(value))}`;
}
const passwordValid=(p:unknown):p is string=>typeof p==='string'&&p.length>=10&&p.length<=128;
const clearFirst=()=>`${FIRST_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;
async function issueFirst(secret:string,account:AdminAccount,now:number){
 const payload=`first.${Math.floor(now/1000)+600}.${account.username}.${base64Url(await digest(account.passwordHash))}.${base64Url(crypto.getRandomValues(new Uint8Array(18)))}`;
 return `${FIRST_COOKIE}=${payload}.${base64Url(await hmac(payload,secret))}; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Strict`;
}
export async function getFirstAccess(request:Request,secret='',accounts='',now=Date.now()){
 try{const parts=cookieValue(request,FIRST_COOKIE).split('.');const exp=Number(parts[1]);if(secret.length<32||!Number.isInteger(exp)||parts.length!==6||parts[0]!=='first'||exp<=now/1000||exp>now/1000+900)return null;
 const account=adminAccounts(accounts).find(a=>a.username===canonicalTeamUsername(parts[2]));if(!account||base64Url(await digest(account.passwordHash))!==parts[3])return null;
 if(!constantTimeEqual(fromBase64Url(parts[5]),await hmac(parts.slice(0,5).join('.'),secret)))return null;return account;
 }catch{return null;}
}
const renames=new WeakMap<Database,Promise<void>>();
async function migrateMaykon(db:Database){
 const pending=renames.get(db);if(pending)return pending;
 const work=(async()=>{
 if(!await db.prepare("SELECT username FROM team_credentials WHERE username='gestor_antigo_demo'").first())return;
 if(await db.prepare("SELECT username FROM team_credentials WHERE username='gestor_demo'").first())throw new Error('Há dois cadastros para este usuário.');
 await transaction(db,[db.prepare("INSERT INTO activity_logs (id,username,action,module,description,created_at) SELECT ?,'sistema','Edição','Acessos','Nome do usuário corrigido para gestor_demo',? WHERE EXISTS(SELECT 1 FROM team_credentials WHERE username='gestor_antigo_demo')").bind(crypto.randomUUID(),new Date().toISOString()),db.prepare("UPDATE team_credentials SET username='gestor_demo' WHERE username='gestor_antigo_demo'"),db.prepare("UPDATE password_reset_requests SET username='gestor_demo' WHERE username='gestor_antigo_demo'"),db.prepare("UPDATE password_resets SET username='gestor_demo' WHERE username='gestor_antigo_demo'")]);
 })();renames.set(db,work);try{await work;}finally{renames.delete(db);}
}
async function ensureCredential(db:Database,username:string){if(username==='gestor_demo')await migrateMaykon(db);await db.prepare('INSERT INTO team_credentials (username) VALUES (?) ON CONFLICT(username) DO NOTHING').bind(username).run();}
export async function handleAdminAuthApi(request:Request,db:Database|undefined,config:AdminConfig,now=Date.now()){
 const path=new URL(request.url).pathname;
 if(request.method!=='POST'||!validOrigin(request))return json({error:'Solicitação não autorizada.'},403);
 if(path==='/api/admin/logout'){const headers=new Headers();headers.append('Set-Cookie',`${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`);headers.append('Set-Cookie',clearFirst());return Response.json({ok:true},{headers});}
 if(request.headers.get('x-mega-intent')!=='admin-login')return json({error:'Solicitação não autorizada.'},403);
 const accounts=adminAccounts(config.accounts);const secret=config.sessionSecret??'';
 if(!db||!accounts.length||secret.length<32)return json({error:'O acesso está temporariamente indisponível.'},503);
 try{
 if(accounts.some(a=>a.username==='gestor_demo'))await migrateMaykon(db);
 const key=await loginKey(request,secret);
 if(!await allowLogin(db,path+':'+key,now))return json({error:'Muitas tentativas. Aguarde 15 minutos e tente novamente.'},429,{'Retry-After':'900'});
 if(path==='/api/admin/login'){
  const input=await credentials(request);if(!input)return json({error:'Preencha usuário e senha ou token.'},400);
  const account=accounts.find(a=>a.username===input.username||a.email?.toLowerCase()===input.username);
  if(account)await ensureCredential(db,account.username);
  const stored=account?await db.prepare('SELECT password_hash FROM team_credentials WHERE username=?').bind(account.username).first<{password_hash:string|null}>():null;
  const valid=await verifyPassword(input.password,stored?.password_hash??(account??accounts[0]).passwordHash);
  if(!account||!valid)return json({error:'Usuário ou senha inválidos.'},401);
  await db.prepare('DELETE FROM rate_limits WHERE key=?').bind(path+':'+key).run();
  if(!stored?.password_hash)return json({ok:true,firstAccess:true,redirect:'/criar-senha'},200,{'Set-Cookie':await issueFirst(secret,account,now)});
  return json({ok:true,redirect:'/administrador'},200,{'Set-Cookie':await issueAdminSessionCookie(secret,{...account,passwordHash:stored.password_hash},now)});
 }
 if(path==='/api/admin/create-password'){
  const first=await getFirstAccess(request,secret,config.accounts,now);if(first)await ensureCredential(db,first.username);if(!first)return json({error:'Primeiro acesso expirado. Entre novamente com o token.'},401);
  const data=await readJson(request);if(!passwordValid(data.password)||data.password!==data.confirmPassword)return json({error:'Use pelo menos 10 caracteres e confirme a mesma senha.'},400);
  if(await verifyPassword(data.password,first.passwordHash))return json({error:'Escolha uma senha diferente do token inicial.'},400);
  const hash=await hashPassword(data.password);const updated=await db.prepare('UPDATE team_credentials SET password_hash=?,initial_completed=1,version=version+1,updated_at=?,updated_by=? WHERE username=? AND password_hash IS NULL AND initial_completed=0 RETURNING username').bind(hash,new Date(now).toISOString(),first.username,first.username).first();
  if(!updated)return json({error:'O token inicial já foi utilizado. Entre com sua senha.'},409);
  const headers=new Headers();headers.append('Set-Cookie',await issueAdminSessionCookie(secret,{...first,passwordHash:hash},now));headers.append('Set-Cookie',clearFirst());return Response.json({ok:true,redirect:'/administrador'},{headers});
 }
 if(path==='/api/admin/forgot-password'){
  const data=await readJson(request);const login=typeof data.login==='string'?canonicalTeamUsername(data.login.trim().toLowerCase()):'';if(!login||login.length>320)return json({error:'Informe seu e-mail ou usuário.'},400);
  const account=accounts.find(a=>a.username===login||a.email?.toLowerCase()===login);
  if(account&&!await db.prepare("SELECT id FROM password_reset_requests WHERE username=? AND status='pendente'").bind(account.username).first())await db.prepare('INSERT INTO password_reset_requests (id,username,created_at) VALUES (?,?,?)').bind(crypto.randomUUID(),account.username,new Date(now).toISOString()).run();
  return json({ok:true,message:'Se o usuário estiver cadastrado, a solicitação ficará disponível para a administração. Solicite ao administrador seu código temporário.'});
 }
 if(path==='/api/admin/reset-password'){
  const data=await readJson(request);const login=typeof data.login==='string'?canonicalTeamUsername(data.login.trim().toLowerCase()):'';const token=typeof data.token==='string'?data.token:'';
  if(!passwordValid(data.password)||data.password!==data.confirmPassword)return json({error:'Use pelo menos 10 caracteres e confirme a mesma senha.'},400);
  const account=accounts.find(a=>a.username===login||a.email?.toLowerCase()===login);if(!account||!/^[A-Za-z0-9_-]{43}$/.test(token))return json({error:'Código inválido ou expirado.'},400);
  const tokenHash=base64Url(await digest(token));const reset=await db.prepare('SELECT username FROM password_resets WHERE token_hash=? AND username=? AND consumed_at IS NULL AND expires_at>?').bind(tokenHash,account.username,now).first();if(!reset)return json({error:'Código inválido ou expirado.'},400);
  if(await verifyPassword(data.password,account.passwordHash))return json({error:'A nova senha deve ser diferente do token inicial.'},400);
  const hash=await hashPassword(data.password);const claim=crypto.randomUUID();await ensureCredential(db,account.username);
  await transaction(db,[db.prepare('UPDATE password_resets SET consumed_at=?,claim_id=? WHERE token_hash=? AND username=? AND consumed_at IS NULL AND expires_at>?').bind(now,claim,tokenHash,account.username,now),db.prepare('UPDATE team_credentials SET password_hash=?,initial_completed=1,version=version+1,updated_at=?,updated_by=? WHERE username=? AND EXISTS(SELECT 1 FROM password_resets WHERE token_hash=? AND claim_id=?)').bind(hash,new Date(now).toISOString(),account.username,account.username,tokenHash,claim)]);
  const consumed=await db.prepare('SELECT claim_id FROM password_resets WHERE token_hash=? AND claim_id=?').bind(tokenHash,claim).first();if(!consumed)return json({error:'Código já utilizado. Solicite outro.'},400);
  return json({ok:true,message:'Senha redefinida. Entre com a nova senha.'},200,{'Set-Cookie':clearFirst()});
 }
 return json({error:'Operação não permitida.'},405);
 }catch{return json({error:'Não foi possível concluir. Confira os dados e tente novamente.'},400);}
}
export async function handleAccessAdmin(request:Request,db:Database|undefined,accountsValue:string,actor:{username:string;sections:readonly string[]}|null,now=Date.now()){
 if(!actor?.sections.includes('reservas'))return json({error:'Acesso restrito aos administradores.'},403);if(!db)return json({error:'Banco indisponível.'},503);
 const accounts=adminAccounts(accountsValue);
 if(accounts.some(a=>a.username==='gestor_demo'))await migrateMaykon(db);
 if(request.method==='GET')return json({accounts:accounts.map(a=>({username:a.username,name:a.displayName})),requests:(await db.prepare("SELECT id,username,created_at FROM password_reset_requests WHERE status='pendente' ORDER BY created_at DESC LIMIT 100").all()).results});
 if(request.method!=='POST'||!validOrigin(request)||request.headers.get('x-mega-intent')!=='management')return json({error:'Origem inválida.'},403);
 try{const data=await readJson(request);const account=accounts.find(a=>a.username===canonicalTeamUsername(data.username));if(!account)return json({error:'Usuário não encontrado.'},404);
 const token=base64Url(crypto.getRandomValues(new Uint8Array(32)));const tokenHash=base64Url(await digest(token));const expiresAt=now+30*60*1000;
 await transaction(db,[db.prepare('UPDATE password_resets SET consumed_at=? WHERE username=? AND consumed_at IS NULL').bind(now,account.username),db.prepare('INSERT INTO password_resets (token_hash,username,expires_at,issued_by,created_at) VALUES (?,?,?,?,?)').bind(tokenHash,account.username,expiresAt,actor.username,new Date(now).toISOString()),db.prepare("UPDATE password_reset_requests SET status='atendido' WHERE username=? AND status='pendente'").bind(account.username)]);
 return json({token,username:account.username,expiresAt:new Date(expiresAt).toISOString()});
 }catch{return json({error:'Não foi possível gerar o código.'},503);}
}
