import { handleClientAuthProvider } from './client-auth-provider';
import type { Database } from './reservations-api';
const COOKIE_NAME = "__Host-mega_client";
const SESSION_SECONDS = 60 * 60;
const encoder = new TextEncoder();

export type ClientIdentity = {
  id: string;
  email: string;
  displayName: string;
  emailVerified?: boolean;
};

type ClientAuthConfig = {
  supabaseUrl?: string;
  publishableKey?: string;
  sessionSecret?: string;
  googleEnabled?: boolean;
};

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

async function hmac(value: string, secret: string) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}

function cookieValue(request: Request) {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === COOKIE_NAME) return value.join("=");
  }
  return "";
}

function validOrigin(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  return request.headers.get("origin") === new URL(request.url).origin && (!site || site === "same-origin");
}

function json(value: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(value, { status, headers: {
    "Cache-Control": "private, no-store, max-age=0",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  } });
}

async function issueCookie(identity: ClientIdentity, secret: string, now = Date.now()) {
  const payload = base64Url(encoder.encode(JSON.stringify({
    v: 1,
    id: identity.id,
    email: identity.email,
    name: identity.displayName,
    emailVerified: identity.emailVerified === true,
    exp: Math.floor(now / 1000) + SESSION_SECONDS,
  })));
  const signature = base64Url(await hmac(payload, secret));
  return `${COOKIE_NAME}=${payload}.${signature}; Path=/; Max-Age=${SESSION_SECONDS}; HttpOnly; Secure; SameSite=Lax`;
}

export async function getClientSession(request: Request, secret = "", now = Date.now()): Promise<ClientIdentity | null> {
  if (secret.length < 32) return null;
  const [payload, suppliedText, ...extra] = cookieValue(request).split(".");
  if (!payload || !suppliedText || extra.length) return null;
  try {
    const supplied = fromBase64Url(suppliedText);
    const expected = await hmac(payload, secret);
    if (!constantTimeEqual(supplied, expected)) return null;
    const value = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
    const nowSeconds = Math.floor(now / 1000);
    if (value?.v !== 1 || typeof value.id !== "string" || typeof value.email !== "string" ||
      typeof value.name !== "string" || !Number.isInteger(value.exp) || value.exp <= nowSeconds ||
      value.exp > nowSeconds + SESSION_SECONDS + 300 || value.id.length > 128 || value.email.length > 320 || value.name.length > 160) return null;
    return { id: value.id, email: value.email, displayName: value.name, ...(value.emailVerified === true ? {emailVerified:true} : {}) };
  } catch {
    return null;
  }
}

export async function handleClientAuthApi(request: Request, config: ClientAuthConfig, db?: Database): Promise<Response> {
  const pathname = new URL(request.url).pathname;
  if (pathname.startsWith('/api/auth/provider/')) return handleClientAuthProvider(request,config,db);
  if (pathname === "/api/auth/config" && request.method === "GET") {
    if (!config.supabaseUrl || !config.publishableKey) return json({ error: "Cadastro temporariamente indisponível." }, 503);
    return json({ supabaseUrl: config.supabaseUrl, publishableKey: config.publishableKey, googleEnabled: Boolean(config.googleEnabled) });
  }
  if (request.method !== "POST" || !validOrigin(request) || request.headers.get("x-mega-intent") !== "client-auth") {
    return json({ error: "Solicitação não autorizada." }, 403);
  }
  if (pathname === "/api/auth/logout") {
    return json({ ok: true }, 200, { "Set-Cookie": `${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax` });
  }
  if (pathname !== "/api/auth/session") return json({ error: "Operação não permitida." }, 405);
  if (!config.supabaseUrl || !config.publishableKey || !config.sessionSecret || config.sessionSecret.length < 32) {
    return json({ error: "Cadastro temporariamente indisponível." }, 503);
  }
  const authorization = request.headers.get("authorization") ?? "";
  if (!/^Bearer [A-Za-z0-9._~-]+$/.test(authorization) || authorization.length > 4096) {
    return json({ error: "Sessão inválida. Entre novamente." }, 401);
  }
  let response: Response;
  try {
    response = await fetch(`${config.supabaseUrl.replace(/\/$/, "")}/auth/v1/user`, {
      headers: { Authorization: authorization, apikey: config.publishableKey },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return json({ error: "Não foi possível validar a sessão." }, 503);
  }
  if (!response.ok) return json({ error: "Sessão inválida. Entre novamente." }, 401);
  const user = await response.json().catch(() => null) as Record<string, unknown> | null;
  const id = typeof user?.id === "string" ? user.id : "";
  const email = typeof user?.email === "string" ? user.email.trim().toLowerCase() : "";
  const metadata = user?.user_metadata && typeof user.user_metadata === "object" ? user.user_metadata as Record<string, unknown> : {};
  const candidateName = [metadata.full_name, metadata.name].find(value => typeof value === "string" && value.trim()) as string | undefined;
  if (!id || !email || id.length > 128 || email.length > 320) return json({ error: "Conta inválida." }, 401);
  // Only the Auth server's confirmation timestamp proves possession of this email.
  // user_metadata (including email_verified/clientId/CPF) must never grant process access.
  const emailVerified = user?.is_anonymous !== true && typeof user?.email_confirmed_at === 'string' && Number.isFinite(Date.parse(user.email_confirmed_at));
  const identity = { id: `supabase:${id}`, email, displayName: (candidateName?.trim() || email).slice(0, 160), emailVerified };
  const sessionResponse = json({ user: { email: identity.email, displayName: identity.displayName } }, 200, {
    "Set-Cookie": await issueCookie(identity, config.sessionSecret),
  });
  // Switching to an email/Google account must not leave a different legacy
  // process login ready to reappear when the shorter account cookie expires.
  sessionResponse.headers.append('Set-Cookie', '__Host-mega_process=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict');
  return sessionResponse;
}
