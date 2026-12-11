import type { Database } from './reservations-api';
import { readJson } from './db-utils';

type Config = { supabaseUrl?: string; publishableKey?: string; sessionSecret?: string };
const methods: Record<string, string[]> = {
  token: ['POST'], signup: ['POST'], recover: ['POST'], resend: ['POST'],
  verify: ['POST'], logout: ['POST'], user: ['GET','PUT'], settings: ['GET'], health: ['GET'],
};
const reply = (message: string, status: number) => Response.json(
  { error: message, msg: message }, { status, headers: { 'Cache-Control': 'no-store' } },
);

/** Fixed Auth endpoints only; never forwards cookies, admin keys or arbitrary URLs. */
export async function handleClientAuthProvider(request: Request, config: Config, db?: Database, now = Date.now()) {
  const url = new URL(request.url);
  const endpoint = url.pathname.slice('/api/auth/provider/'.length);
  if (!Object.hasOwn(methods, endpoint) || !methods[endpoint].includes(request.method))
    return reply('Operação não permitida.', 405);
  const publicRead = endpoint === 'settings' || endpoint === 'health';
  if (!publicRead && (request.headers.get('x-mega-intent') !== 'client-auth' ||
    (request.headers.get('sec-fetch-site') && request.headers.get('sec-fetch-site') !== 'same-origin') ||
    (request.method !== 'GET' && request.headers.get('origin') !== url.origin)))
    return reply('Solicitação não autorizada.', 403);
  if (!config.supabaseUrl || !config.publishableKey || !config.sessionSecret || config.sessionSecret.length < 32 || !db)
    return reply('Acesso do cliente temporariamente indisponível.', 503);
  let upstream: URL;
  try {
    const base = new URL(config.supabaseUrl);
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || base.pathname !== '/')
      throw new Error();
    upstream = new URL('/auth/v1/' + endpoint, base);
  } catch { return reply('Acesso do cliente temporariamente indisponível.', 503); }
  for (const [key,value] of url.searchParams) {
    if (!['grant_type','redirect_to','scope'].includes(key)) return reply('Solicitação inválida.',400);
    if (key === 'redirect_to') {
      try { if (new URL(value).origin !== url.origin) return reply('Redirecionamento inválido.',400); }
      catch { return reply('Redirecionamento inválido.',400); }
    }
    upstream.searchParams.append(key,value);
  }
  // Hash the trusted edge address; never retain email addresses, passwords or IPs in this limiter.
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(
    config.sessionSecret + ':' + (request.headers.get('cf-connecting-ip') || 'unknown'),
  ));
  const key = 'client-auth:' + Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2,'0')).join('');
  const windowStart = Math.floor(now / 900000) * 900000;
  try {
    const allowed = await db.prepare(`INSERT INTO rate_limits(key,window_start,attempts) VALUES (?,?,1)
      ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN rate_limits.window_start<excluded.window_start THEN 1 ELSE rate_limits.attempts+1 END,
      window_start=excluded.window_start WHERE rate_limits.window_start<excluded.window_start OR rate_limits.attempts<60 RETURNING attempts`)
      .bind(key,windowStart).first();
    if (!allowed) return reply('Muitas tentativas. Aguarde alguns minutos e tente novamente.',429);
  } catch { return reply('Acesso do cliente temporariamente indisponível.',503); }
  let body: string | undefined;
  if (request.method === 'POST' || request.method === 'PUT') {
    try {
      const value = request.body ? await readJson(request,16384) : {};
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
      body = JSON.stringify(value);
    } catch { return reply('Dados inválidos. Confira os campos e tente novamente.',400); }
  }
  const headers = new Headers({ apikey: config.publishableKey, 'Content-Type':'application/json' });
  const authorization = request.headers.get('authorization');
  if (authorization) {
    if (!/^Bearer [A-Za-z0-9._~-]+$/.test(authorization) || authorization.length > 8192)
      return reply('Sessão inválida. Entre novamente.',401);
    headers.set('Authorization',authorization);
  }
  for (const name of ['x-client-info','x-supabase-api-version']) {
    const value = request.headers.get(name);
    if (value && value.length < 256) headers.set(name,value);
  }
  try {
    const response = await fetch(upstream, {
      // Workers supports manual/follow; "error" throws before making the request.
      method:request.method,headers,body,redirect:'manual',signal:AbortSignal.timeout(15000),
    });
    if (response.status >= 300 && response.status < 400)
      return reply('O serviço de acesso retornou uma resposta inválida. Tente novamente em instantes.',503);
    if (response.status >= 500) return reply('O serviço de acesso está temporariamente indisponível. Tente novamente em instantes.',503);
    const resultHeaders = new Headers({ 'Content-Type':'application/json', 'Cache-Control':'private, no-store' });
    const retry = response.headers.get('retry-after');
    if (retry && /^\d{1,6}$/.test(retry)) resultHeaders.set('Retry-After',retry);
    return new Response(response.body,{status:response.status,headers:resultHeaders});
  } catch {
    return reply('Não foi possível conectar ao serviço de acesso. Tente novamente em instantes.',503);
  }
}
