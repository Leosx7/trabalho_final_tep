import { ensureLots } from "./lots-api";
import { transaction } from "./db-utils";
import { z } from "zod";
import { LOT_CODES } from "./catalog";
import { authenticatedId, roleFor } from "./authz";
import { isProtected, protectValue, revealValue } from "./data-protection";
export { authenticatedId } from "./authz";
export interface Statement {
  bind(...values: (string | number | null)[]): Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}
export interface Database { prepare(sql: string): Statement }
export const reservationSchema = z.object({
  lotCode: z.string().trim().min(1).max(80).refine(v=>!/[<>\u0000-\u001f]/.test(v)),
  clientName: z.string().trim().min(2, "Informe um nome com pelo menos 2 caracteres.")
    .max(80, "O nome deve ter até 80 caracteres.")
    .refine(v => !/[<>\u0000-\u001f\u007f]/.test(v), "O nome contém caracteres inválidos."),
  phone: z.string().trim().max(30).default("").refine(v => {
    if (!v) return true;
    if (!/^\+?[\d\s().-]+$/.test(v)) return false;
    return /^(?:55)?[1-9]{2}[2-9]\d{7,8}$/.test(v.replace(/\D/g, ""));
  }, "Informe um telefone brasileiro com DDD, ou deixe o campo vazio.").transform(v => v.replace(/\D/g, "")),
  houseId: z.number().int().min(1).max(7).nullable(),
  desiredChanges: z.string().trim().max(1000, "Descreva as alterações em até 1.000 caracteres.")
    .refine(v => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v), "As alterações contêm caracteres inválidos.")
    .default(""),
  consent: z.literal(true, { error: "Confirme a ciência sobre o uso dos dados." }),
}).strict();
function json(value: unknown, status = 200, extra: Record<string, string> = {}) {
  return Response.json(value, { status, headers: {
    "Cache-Control": "private, no-store, max-age=0", "Vary": "Cookie, oai-authenticated-user-id",
    "X-Content-Type-Options": "nosniff", ...extra,
  } });
}
function validMutationOrigin(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  return request.headers.get("origin") === new URL(request.url).origin &&
    (!site || site === "same-origin") && request.headers.get("x-mega-intent") === "reservation";
}
class BodyError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
async function boundedJson(request: Request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? ""))
    throw new BodyError(415, "Envie os dados no formato JSON.");
  if (Number(request.headers.get("content-length") || 0) > 4096)
    throw new BodyError(413, "Os dados enviados excedem o limite permitido.");
  const reader = request.body?.getReader();
  if (!reader) throw new BodyError(400, "Preencha os dados da reserva.");
  let length = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 4096) { await reader.cancel(); throw new BodyError(413, "Os dados enviados excedem o limite permitido."); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw new BodyError(400, "Os dados enviados são inválidos."); }
}
async function allowMutation(db: Database, userId: string, now: number) {
  const windowStart = Math.floor(now / 3_600_000) * 3_600_000;
  const row = await db.prepare(`INSERT INTO rate_limits (key, window_start, attempts) VALUES (?, ?, 1)
    ON CONFLICT(key) DO UPDATE SET
    attempts = CASE WHEN rate_limits.window_start < excluded.window_start THEN 1 ELSE rate_limits.attempts + 1 END,
    window_start = excluded.window_start
    WHERE rate_limits.window_start < excluded.window_start OR rate_limits.attempts < 20 RETURNING attempts`)
    .bind(userId, windowStart).first();
  await db.prepare("DELETE FROM rate_limits WHERE window_start < ?").bind(windowStart - 86_400_000).run();
  return Boolean(row);
}
type StoredReservation = { id: string; lotCode: string; clientName: string; phone: string; houseId: number | null; desiredChanges: string; createdAt: string };
async function protectFields(id: string, clientName: string, phone: string, desiredChanges: string, secret: string) {
  const [protectedName, protectedPhone, protectedChanges] = await Promise.all([
    protectValue(clientName, secret, `${id}:clientName`),
    protectValue(phone, secret, `${id}:phone`),
    protectValue(desiredChanges, secret, `${id}:desiredChanges`),
  ]);
  return { protectedName, protectedPhone, protectedChanges };
}
async function revealReservations(db: Database, rows: StoredReservation[], secret: string) {
  return Promise.all(rows.map(async row => {
    const legacy = !isProtected(row.clientName) || !isProtected(row.phone) || !isProtected(row.desiredChanges);
    const [clientName, phone, desiredChanges] = await Promise.all([
      revealValue(row.clientName, secret, `${row.id}:clientName`),
      revealValue(row.phone, secret, `${row.id}:phone`),
      revealValue(row.desiredChanges, secret, `${row.id}:desiredChanges`),
    ]);
    if (legacy) {
      const protectedFields = await protectFields(row.id, clientName, phone, desiredChanges, secret);
      await db.prepare("UPDATE reservations SET client_name = ?, phone = ?, desired_changes = ? WHERE id = ?")
        .bind(protectedFields.protectedName, protectedFields.protectedPhone, protectedFields.protectedChanges, row.id).run();
    }
    const lot=await db.prepare("SELECT name FROM lots WHERE code=?").bind(row.lotCode).first<{name:string}>();
    return { ...row, lotName:lot?.name ?? row.lotCode, clientName, phone, desiredChanges };
  }));
}
export async function handleReservationsApi(request: Request, db: Database | undefined, now = Date.now(), adminEmails = "", passwordAdmin = false, dataEncryptionKey = ""): Promise<Response> {
  const { pathname } = new URL(request.url);
  const mutation = !["GET", "HEAD"].includes(request.method);
  const userId = authenticatedId(request);
  const adminRoute = pathname.startsWith("/api/admin/");
  const adminAuthorized = passwordAdmin || roleFor(request, adminEmails) === "admin";
  if (adminRoute && !adminAuthorized) return json({ error: "Acesso restrito ao administrador autorizado." }, 403);
  if (!adminRoute && pathname !== "/api/lots" && !userId) return json({ error: "Entre na sua conta para continuar." }, 401);
  if (mutation && !validMutationOrigin(request)) return json({ error: "Solicitação de origem não autorizada." }, 403);
  if (!db) return json({ error: "A consulta está temporariamente indisponível. Tente novamente mais tarde." }, 503);
  if (pathname !== "/api/lots" && !dataEncryptionKey) return json({ error: "A proteção dos dados está temporariamente indisponível." }, 503);
  try {
    await ensureLots(db);
    if (pathname === "/api/admin/reservations" && request.method === "GET") {
      const { results } = await db.prepare(`SELECT id, lot_code AS lotCode, client_name AS clientName,
        phone, house_id AS houseId, desired_changes AS desiredChanges, created_at AS createdAt
        FROM reservations ORDER BY lot_code LIMIT 1000`).all<StoredReservation>();
      return json({ reservations: await revealReservations(db, results, dataEncryptionKey) });
    }
    const adminMatch = pathname.match(/^\/api\/admin\/reservations\/([a-f0-9-]{36})$/i);
    if (adminMatch && request.method === "DELETE") {
      if (!await allowMutation(db, passwordAdmin ? "admin-session" : userId!, now)) return json({ error: "Muitas tentativas. Aguarde antes de tentar novamente." }, 429, { "Retry-After": "3600" });
      const row=await db.prepare('SELECT id FROM reservations WHERE id=?').bind(adminMatch[1]).first();
      if(!row)return json({error:'Reserva não encontrada. Atualize a lista.'},404);
      await transaction(db,[db.prepare("INSERT INTO activity_logs SELECT ?,?,'Exclusão','Reservas','Reserva cancelada do lote '||coalesce((SELECT name FROM lots WHERE code=lot_code),lot_code),? FROM reservations WHERE id=?").bind(crypto.randomUUID(),request.headers.get('x-mega-admin-username') ?? userId ?? 'administrador',new Date(now).toISOString(),adminMatch[1]),db.prepare('DELETE FROM reservations WHERE id=?').bind(adminMatch[1])]);
      return json({ ok: true });
    }
    if (pathname === "/api/lots" && request.method === "GET") {
      const rows=await db.prepare("SELECT code,name,size_m2_cents/100.0 sizeM2,CASE WHEN EXISTS(SELECT 1 FROM reservations WHERE lot_code=lots.code) THEN 'reservado' ELSE 'disponivel' END status FROM lots ORDER BY lower(name),code LIMIT 2000").all();
      return json({lots:rows.results});
    }
    if (pathname === "/api/reservations" && request.method === "GET") {
      const { results } = await db.prepare(`SELECT id, lot_code AS lotCode, client_name AS clientName,
        phone, house_id AS houseId, desired_changes AS desiredChanges, created_at AS createdAt FROM reservations
        WHERE owner_id = ? ORDER BY lot_code LIMIT 1000`).bind(userId!).all<StoredReservation>();
      return json({ reservations: await revealReservations(db, results, dataEncryptionKey) });
    }
    if (pathname === "/api/reservations" && request.method === "POST") {
      const validated = reservationSchema.safeParse(await boundedJson(request));
      if (!validated.success) return json({ error: validated.error.issues[0]?.message ?? "Confira os dados da reserva." }, 400);
      if (!await allowMutation(db, userId!, now)) return json({ error: "Muitas tentativas. Aguarde antes de tentar novamente." }, 429,
        { "Retry-After": String(Math.ceil((3_600_000 - now % 3_600_000) / 1000)) });
      const data = validated.data;
      const chosenLot=await db.prepare("SELECT name FROM lots WHERE code=?").bind(data.lotCode).first<{name:string}>();if(!chosenLot)return json({error:"Lote não encontrado."},400);
      const id = crypto.randomUUID(), createdAt = new Date(now).toISOString();
      const protectedFields = await protectFields(id, data.clientName, data.phone, data.desiredChanges, dataEncryptionKey);
      const inserted = await db.prepare(`INSERT INTO reservations
        (id, lot_code, owner_id, client_name, phone, house_id, desired_changes, created_at)
        SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS(SELECT 1 FROM lots WHERE code=?) ON CONFLICT(lot_code) DO NOTHING RETURNING id`)
        .bind(id, data.lotCode, userId!, protectedFields.protectedName, protectedFields.protectedPhone, data.houseId, protectedFields.protectedChanges, createdAt, data.lotCode).first();
      if (!inserted) return json({ error: "Este lote acabou de ser reservado. Atualize a lista e escolha outro." }, 409);
      return json({ reservation: { id, lotCode: data.lotCode, lotName:chosenLot.name, clientName: data.clientName, phone: data.phone,
        houseId: data.houseId, desiredChanges: data.desiredChanges, createdAt } }, 201);
    }
    const match = pathname.match(/^\/api\/reservations\/([a-f0-9-]{36})$/i);
    if (match && request.method === "DELETE") {
      if (!await allowMutation(db, userId!, now)) return json({ error: "Muitas tentativas. Aguarde antes de tentar novamente." }, 429, { "Retry-After": "3600" });
      if(!await db.prepare('SELECT id FROM reservations WHERE id=? AND owner_id=?').bind(match[1],userId!).first())return json({error:'Reserva não encontrada ou não pertence à sua conta.'},404);
      await transaction(db,[db.prepare("INSERT INTO activity_logs SELECT ?,?,'Exclusão','Reservas','Reserva cancelada do lote '||coalesce((SELECT name FROM lots WHERE code=lot_code),lot_code),? FROM reservations WHERE id=? AND owner_id=?").bind(crypto.randomUUID(),userId!,new Date(now).toISOString(),match[1],userId!),db.prepare('DELETE FROM reservations WHERE id=? AND owner_id=?').bind(match[1],userId!)]);
      return json({ ok: true });
    }
    return json({ error: "Operação não permitida." }, 405);
  } catch (error) {
    if (error instanceof BodyError) return json({ error: error.message }, error.status);
    return json({ error: "Não foi possível concluir a operação. Atualize a lista antes de tentar novamente." }, 503);
  }
}
