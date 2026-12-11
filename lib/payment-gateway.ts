import {
  apiJson,
  IntegrationError,
  type IntegrationEnv,
} from "./notification-service";
import type { Database } from "./reservations-api";
export function gatewayUrl(env: IntegrationEnv, path: string) {
  const base = env.ASAAS_API_URL || "https://api-sandbox.asaas.com/v3";
  const url = new URL(base);
  if (
    !["api-sandbox.asaas.com", "api.asaas.com"].includes(url.hostname) ||
    url.protocol !== "https:"
  )
    throw new IntegrationError("gateway_url_invalida");
  return base.replace(/\/$/, "") + path;
}
const gatewayCall = (env: IntegrationEnv, path: string, body?: unknown) =>
  apiJson(gatewayUrl(env, path), env.ASAAS_API_TOKEN!, body, {
    access_token: env.ASAAS_API_TOKEN!,
    "User-Agent": "Mega-Engenharia-CRM",
  });
export const safePaymentUrl = (v: unknown) =>
  typeof v === "string" && v.length < 2048 && /^https:\/\//.test(v) ? v : null;
export function remoteStatus(status: string) {
  if (["RECEIVED", "CONFIRMED", "RECEIVED_IN_CASH"].includes(status))
    return "pago";
  if (["PENDING", "OVERDUE"].includes(status)) return "pendente";
  if (
    [
      "REFUNDED",
      "REFUND_REQUESTED",
      "CHARGEBACK_REQUESTED",
      "CHARGEBACK_DISPUTE",
      "AWAITING_CHARGEBACK_REVERSAL",
    ].includes(status)
  )
    return "estornado";
  if (status === "DELETED") return "cancelado";
  return "revisao";
}
export async function emitirFatura(
  db: Database,
  id: string,
  env: IntegrationEnv,
) {
  if(env.PAYMENTS_ENABLED!=='true')throw new IntegrationError('gateway_desativado');
  if (!env.ASAAS_API_TOKEN)
    throw new IntegrationError("gateway_nao_configurado");
  const now = Date.now();
  const f = await db
    .prepare(
      `UPDATE faturas SET lock_until=?,gateway_state=CASE WHEN status='emitindo' THEN 'incerto' ELSE gateway_state END,status='emitindo'
    WHERE id=? AND status IN ('rascunho','erro','revisao','emitindo') AND lock_until<?
    RETURNING *`,
    )
    .bind(now + 120000, id, now)
    .first<any>();
  if (!f) throw new IntegrationError("fatura_em_processamento_ou_emitida");
  const customer = await db
    .prepare(
      "SELECT gateway_customer_id FROM workspace_clients WHERE id=? AND deleted_at IS NULL",
    )
    .bind(f.client_id)
    .first<{ gateway_customer_id: string }>();
  let posted = false;
  try {
    if (!customer?.gateway_customer_id)
      throw new IntegrationError("cadastre_customer_id_asaas");
    // Reconcile externalReference first. Never blindly repeat POST after an uncertain network result.
    const lookup = await gatewayCall(
      env,
      "/payments?externalReference=" + encodeURIComponent(id) + "&limit=10",
    );
    if (!Array.isArray(lookup.data) || lookup.data.length > 1)
      throw new IntegrationError("conciliacao_manual_necessaria");
    let payment = lookup.data[0];
    if (!payment) {
      // A previous ambiguous POST requires operator reconciliation rather than a second charge.
      if (f.gateway_state === "incerto")
        throw new IntegrationError("conciliacao_manual_necessaria");
      posted = true;
      payment = await gatewayCall(env, "/payments", {
        customer: customer.gateway_customer_id,
        billingType: "BOLETO",
        value: f.valor / 100,
        dueDate: f.vencimento,
        description: f.description,
        externalReference: id,
      });
    }
    if (
      !payment.id ||
      payment.externalReference !== id ||
      payment.customer !== customer.gateway_customer_id ||
      Math.round(payment.value * 100) !== f.valor
    )
      throw new IntegrationError("conciliacao_manual_necessaria");
    let pix: string | null = null;
    // A BOLETO charge offers PIX when enabled in the Asaas account; never create a second charge.
    try {
      const data = await gatewayCall(
        env,
        "/payments/" + encodeURIComponent(payment.id) + "/pixQrCode",
      );
      pix = typeof data.payload === "string" ? data.payload : null;
    } catch {
      /* Boleto remains available; configure PIX in Asaas. */
    }
    await db
      .prepare(
        `UPDATE faturas SET gateway_id=?,status=?,link_boleto=?,codigo_pix=?,payment_url=?,lock_until=0,gateway_state='emitida',paid_at=? WHERE id=? AND lock_until=?`,
      )
      .bind(
        payment.id,
        remoteStatus(payment.status),
        safePaymentUrl(payment.bankSlipUrl),
        pix,
        safePaymentUrl(payment.invoiceUrl),
        remoteStatus(payment.status) === "pago"
          ? new Date().toISOString()
          : null,
        id,
        now + 120000,
      )
      .run();
  } catch (failure) {
    await db
      .prepare(
        "UPDATE faturas SET status=?,gateway_state=?,lock_until=0 WHERE id=? AND lock_until=?",
      )
      .bind(
        posted || f.gateway_state === "incerto" ? "revisao" : "erro",
        posted || f.gateway_state === "incerto" ? "incerto" : "erro",
        id,
        now + 120000,
      )
      .run();
    throw failure;
  }
}
export async function synchronizeInvoice(
  db: Database,
  id: string,
  env: IntegrationEnv,
) {
  if(env.PAYMENTS_ENABLED!=='true')throw new IntegrationError('gateway_desativado');
  if (!env.ASAAS_API_TOKEN)
    throw new IntegrationError("gateway_nao_configurado");
  const lock = Date.now() + 120000;
  const claimed = await db
    .prepare(
      "UPDATE faturas SET lock_until=? WHERE id=? AND lock_until<? RETURNING id",
    )
    .bind(lock, id, Date.now())
    .first();
  if (!claimed) throw new IntegrationError("fatura_em_processamento");
  try {
    const f = await db
      .prepare(
        "SELECT f.*,c.gateway_customer_id FROM faturas f JOIN workspace_clients c ON c.id=f.client_id WHERE f.id=? AND c.deleted_at IS NULL",
      )
      .bind(id)
      .first<any>();
    if (!f?.gateway_id) return;
    // Fetch authoritative current state, rather than trusting delayed/out-of-order webhook payloads.
    const p = await gatewayCall(
      env,
      "/payments/" + encodeURIComponent(f.gateway_id),
    );
    if (
      p.id !== f.gateway_id ||
      p.externalReference !== id ||
      Math.round(p.value * 100) !== f.valor ||
      p.customer !== f.gateway_customer_id
    )
      throw new IntegrationError("pagamento_divergente");
    await db
      .prepare(
        "UPDATE faturas SET status=?,paid_at=? WHERE id=? AND gateway_id=?",
      )
      .bind(
        p.deleted ? "cancelado" : remoteStatus(p.status),
        remoteStatus(p.status) === "pago"
          ? f.paid_at || new Date().toISOString()
          : null,
        id,
        f.gateway_id,
      )
      .run();
  } finally {
    await db
      .prepare("UPDATE faturas SET lock_until=0 WHERE id=? AND lock_until=?")
      .bind(id, lock)
      .run();
  }
}
