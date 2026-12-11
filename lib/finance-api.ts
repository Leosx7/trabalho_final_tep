import {secretEqual} from './security-input';
import type { Database } from "./reservations-api";
import type { EngineeringActor } from "./engineering-api";
import { isEngineeringAdmin } from "./engineering-api";
import { readJson, mutationOrigin, cleanText, transaction } from "./db-utils";
import { emitirFatura, synchronizeInvoice } from "./payment-gateway";
import { getProcessSession } from "./process-api";
import { adminAccounts } from "./admin-auth";
import { IntegrationError, type IntegrationEnv } from "./notification-service";
const json = (v: unknown, status = 200) =>
  Response.json(v, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
export async function handleFinanceApi(
  request: Request,
  db: Database | undefined,
  actor: EngineeringActor,
  env: IntegrationEnv,
  secret = "",
  accounts = "",
  clientSecret = "",
) {
  if (!db) return json({ error: "Banco indisponível." }, 503);
  const url = new URL(request.url),
    path = url.pathname;
  try {
    if (path === "/api/finance/webhook") {
      if (request.method !== "POST")
        return json({ error: "Método inválido." }, 405);
      if(env.PAYMENTS_ENABLED!=='true')return json({error:'Gateway desativado até a configuração.'},503);
      const token = request.headers.get("asaas-access-token") || "";
      if (!env.ASAAS_WEBHOOK_TOKEN || !await secretEqual(token,env.ASAAS_WEBHOOK_TOKEN))
        return json({ error: "Não autorizado." }, 401);
      const d = await readJson(request, 65536);
      if (
        typeof d.payment?.id !== "string" ||
        typeof d.payment.externalReference !== "string"
      )
        return json({ error: "Evento inválido." }, 400);
      const f = await db
        .prepare("SELECT id FROM faturas WHERE gateway_id=? AND id=?")
        .bind(d.payment.id, d.payment.externalReference)
        .first<{ id: string }>();
      if (!f) return json({ ok: true, ignored: true });
      await synchronizeInvoice(db, f.id, env);
      return json({ ok: true });
    }
    if (path === "/api/finance/client" && request.method === "GET") {
      const account = await getProcessSession(request, db, secret, Date.now(), clientSecret);
      if (!account?.initial_completed)
        return json({ error: "Entre e conclua a criação da sua senha." }, 401);
      return json({
        invoices: (
          await db
            .prepare(
              `SELECT id,description,valor,vencimento,status,link_boleto,codigo_pix,payment_url,paid_at FROM faturas
        WHERE client_id=? AND status NOT IN ('rascunho','erro','emitindo') ORDER BY vencimento DESC LIMIT 500`,
            )
            .bind(account.client_id)
            .all()
        ).results,
      });
    }
    if (!isEngineeringAdmin(actor))
      return json({ error: "Acesso restrito à administração." }, 403);
    if (request.method !== "GET" && !mutationOrigin(request, "finance"))
      return json({ error: "Origem inválida." }, 403);
    if (path === "/api/finance/admin" && request.method === "GET") {
      const clientFilter=url.searchParams.get('clientId')??'';
      if(clientFilter&&!/^[\w-]{1,80}$/.test(clientFilter))return json({error:'Cliente inválido.'},400);
      return json({
        invoices: (
          await db
            .prepare(
              `SELECT f.*,c.name client_name FROM faturas f JOIN workspace_clients c ON c.id=f.client_id WHERE c.deleted_at IS NULL AND (?='' OR c.id=?) ORDER BY f.created_at DESC LIMIT 500`,
            )
            .bind(clientFilter,clientFilter)
            .all()
        ).results,
        clients: (
          await db
            .prepare(
              "SELECT id,name,email,phone,gateway_customer_id,designer_username FROM workspace_clients WHERE deleted_at IS NULL AND (?='' OR id=?) ORDER BY name",
            )
            .bind(clientFilter,clientFilter)
            .all()
        ).results,
        gatewayConfigured: env.PAYMENTS_ENABLED==='true' && Boolean(env.ASAAS_API_TOKEN),
      });
    }
    if (path === "/api/finance/contacts" && request.method === "POST") {
      const d = await readJson(request);
      const email = typeof d.email === "string" ? d.email.trim() : "";
      const phone =
        typeof d.phone === "string" ? d.phone.replace(/\D/g, "") : "";
      if (
        email.length > 254 ||
        (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) ||
        (phone && !/^\d{10,15}$/.test(phone))
      )
        return json(
          { error: "Confira o e-mail e o WhatsApp com código do país e DDD." },
          400,
        );
      const customer =
        typeof d.gatewayCustomerId === "string"
          ? d.gatewayCustomerId.trim()
          : "";
      if (customer && !/^cus_[a-zA-Z0-9]+$/.test(customer))
        return json({ error: "ID do cliente Asaas inválido." }, 400);
      if (
        d.designerUsername &&
        !adminAccounts(accounts).some((a) => a.username === d.designerUsername)
      )
        return json({ error: "Projetista inválido." }, 400);
      const row = await db
        .prepare(
          "UPDATE workspace_clients SET email=?,phone=?,gateway_customer_id=?,designer_username=? WHERE id=? AND deleted_at IS NULL RETURNING id",
        )
        .bind(
          email,
          phone,
          customer || null,
          d.designerUsername || null,
          String(d.clientId),
        )
        .first();
      return row
        ? json({ ok: true })
        : json({ error: "Cliente não encontrado." }, 404);
    }
    if (path === "/api/finance/invoices" && request.method === "POST") {
      const d = await readJson(request);
      const title = cleanText(d.description);
      const date = d.vencimento;
      if (
        !title ||
        typeof date !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        new Date(date).toISOString().slice(0, 10) !== date ||
        !Number.isSafeInteger(d.valor) ||
        d.valor <= 0 ||
        d.valor > 1000000000 ||
        typeof d.id !== "string" ||
        !/^[a-f0-9-]{36}$/.test(d.id)
      )
        return json(
          {
            error:
              "Informe descrição, vencimento e valor positivo (em centavos).",
          },
          400,
        );
      if (
        !(await db
          .prepare(
            "SELECT id FROM workspace_clients WHERE id=? AND deleted_at IS NULL",
          )
          .bind(String(d.clientId))
          .first())
      )
        return json({ error: "Cliente não encontrado." }, 404);
      // Browser-generated UUID prevents duplicate drafts on network retry.
      const existing = await db
        .prepare(
          "SELECT client_id,valor,vencimento,description FROM faturas WHERE id=?",
        )
        .bind(d.id)
        .first<any>();
      if (existing)
        return existing.client_id === d.clientId &&
          existing.valor === d.valor &&
          existing.vencimento === date &&
          existing.description === title
          ? json({ id: d.id }, 200)
          : json({ error: "Identificador já utilizado." }, 409);
      await transaction(db, [
        db
          .prepare(
            "INSERT INTO faturas (id,client_id,description,valor,vencimento,created_at,created_by) VALUES (?,?,?,?,?,?,?)",
          )
          .bind(
            d.id,
            d.clientId,
            title,
            d.valor,
            date,
            new Date().toISOString(),
            actor!.username,
          ),
        db
          .prepare(
            "INSERT INTO activity_logs (id,username,action,module,description,created_at) VALUES (?,?,'Criação','Financeiro',?,?)",
          )
          .bind(
            crypto.randomUUID(),
            actor!.username,
            "Fatura criada: " + d.id,
            new Date().toISOString(),
          ),
      ]);
      return json({ id: d.id }, 201);
    }
    const match = /^\/api\/finance\/invoices\/([\w-]+)\/(emit|sync)$/.exec(
      path,
    );
    if (match && request.method === "POST") {
      if (match[2] === "emit") await emitirFatura(db, match[1], env);
      else await synchronizeInvoice(db, match[1], env);
      return json({ ok: true });
    }
    return json({ error: "Operação não encontrada." }, 404);
  } catch (failure) {
    return json(
      {
        error:
          failure instanceof IntegrationError
            ? failure.code
            : "Não foi possível concluir a operação.",
      },
      failure instanceof IntegrationError ? 503 : 400,
    );
  }
}
