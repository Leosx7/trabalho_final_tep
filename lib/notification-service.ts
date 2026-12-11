import type { Database, Statement } from "./reservations-api";
import { transaction } from "./db-utils";

export interface IntegrationEnv {
  NOTIFICATIONS_ENABLED?: string;
  PAYMENTS_ENABLED?: string;
  WHATSAPP_CONTRACT_CONFIRMED?: string;
  WHATSAPP_API_URL?: string;
  WHATSAPP_API_TOKEN?: string;
  WHATSAPP_MODE?: string;
  WHATSAPP_TEMPLATE?: string;
  WHATSAPP_NEW_PROJECT_TEMPLATE?: string;
  WHATSAPP_NEW_MEASUREMENT_TEMPLATE?: string;
  WHATSAPP_WEEKLY_PROJECT_TEMPLATE?: string;
  WHATSAPP_TEMPLATE_LANGUAGE?: string;
  EMAIL_API_URL?: string;
  EMAIL_API_TOKEN?: string;
  EMAIL_FROM?: string;
  ASAAS_API_URL?: string;
  ASAAS_API_TOKEN?: string;
  ASAAS_WEBHOOK_TOKEN?: string;
  MEGA_AUTOMATION_EMAIL?: string;
  APP_URL?: string;
}
export class IntegrationError extends Error {
  constructor(public code: string) {
    super(code);
  }
}
import {NEW_PROJECT_NOTICE,WEEKLY_PROJECT_NOTICE,NEW_MEASUREMENT_NOTICE} from './notification-messages';
export {NEW_PROJECT_NOTICE,WEEKLY_PROJECT_NOTICE,NEW_MEASUREMENT_NOTICE} from './notification-messages';
type ProjectNotice = "new_project" | "weekly_project" | "new_measurement";
export async function apiJson(
  url: string,
  token: string,
  body?: unknown,
  extra: Record<string, string> = {},
) {
  const endpoint = new URL(url);
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password)
    throw new IntegrationError("url_invalida");
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: body === undefined ? "GET" : "POST",
      // Workers supports manual/follow; refuse redirects without forwarding credentials.
      redirect: "manual",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...extra,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new IntegrationError("resultado_incerto");
  }
  if (!response.ok)
    throw new IntegrationError(
      response.status >= 500 ? "resultado_incerto" : `http_${response.status}`,
    );
  try {
    return (await response.json()) as Record<string, any>;
  } catch {
    throw new IntegrationError("resposta_invalida");
  }
}

/** Server-only adapter. Generic providers accept {phone,message}; adjust only this adapter if necessary. */
export async function enviarWhatsApp(
  telefone: string,
  mensagem: string,
  env: IntegrationEnv,
  notice?: ProjectNotice,
) {
  if(env.WHATSAPP_MODE!=='meta'&&env.WHATSAPP_CONTRACT_CONFIRMED!=='true')throw new IntegrationError('confirme_contrato_whatsapp');
  if (!env.WHATSAPP_API_URL || !env.WHATSAPP_API_TOKEN)
    throw new IntegrationError("whatsapp_nao_configurado");
  if (!/^\d{10,15}$/.test(telefone))
    throw new IntegrationError("telefone_ausente_ou_invalido");
  // These two proactive notices use separately approved, STATIC bodies (no {{1}}).
  const templateName = notice === "new_project" ? env.WHATSAPP_NEW_PROJECT_TEMPLATE
    : notice === "new_measurement" ? env.WHATSAPP_NEW_MEASUREMENT_TEMPLATE
    : notice === "weekly_project" ? env.WHATSAPP_WEEKLY_PROJECT_TEMPLATE : env.WHATSAPP_TEMPLATE;
  const body =
    env.WHATSAPP_MODE === "meta"
      ? {
          messaging_product: "whatsapp",
          to: telefone,
          type: "template",
          template: {
            name: templateName,
            language: { code: env.WHATSAPP_TEMPLATE_LANGUAGE || "pt_BR" },
            ...(!notice ? { components: [
              { type: "body", parameters: [{ type: "text", text: mensagem }] },
            ] } : {}),
          },
        }
      : { phone: telefone, message: mensagem };
  if (env.WHATSAPP_MODE === "meta" && !templateName)
    throw new IntegrationError("template_nao_configurado");
  await apiJson(env.WHATSAPP_API_URL, env.WHATSAPP_API_TOKEN, body);
}

/** Fetch is native to Workers; HTTP email delivery avoids unsupported SMTP sockets. Resend-compatible. */
export async function enviarEmail(
  email: string,
  mensagem: string,
  env: IntegrationEnv,
  id: string,
) {
  if (!env.EMAIL_API_TOKEN || !env.EMAIL_FROM)
    throw new IntegrationError("email_nao_configurado");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new IntegrationError("email_ausente_ou_invalido");
  await apiJson(
    env.EMAIL_API_URL || "https://api.resend.com/emails",
    env.EMAIL_API_TOKEN,
    {
      from: env.EMAIL_FROM,
      to: [email],
      subject: "Mega Engenharia · Atualização",
      text: mensagem,
    },
    { "Idempotency-Key": id },
  );
}

/** Add these statements to the SAME D1 batch as the business mutation (transactional outbox). */
export function workflowNotifications(
  db: Database,
  clientId: string,
  projectId: string | null,
  eventKey: string,
  notice: string,
  origin: string,
  guardSql = "1=1",
  guardArgs: (string | number | null)[] = [],
): Statement[] {
  return ["email", "whatsapp"].map((channel) =>
    db
      .prepare(
        `
    INSERT OR IGNORE INTO notification_outbox
      (id,event_key,channel,client_id,project_id,recipient_user,destination,message,created_at)
    SELECT ? || ':' || p.id, ?, ?, c.id, p.id, CASE WHEN p.module='engenharia' THEN 'engenheira_demo' ELSE p.responsible END, COALESCE(t.${channel === "email" ? "email" : "phone"},''),
      'Cliente: ' || c.name || char(10) || ? || char(10) || ? || CASE WHEN p.module='engenharia' THEN '/administrador/engenharia?project=' ELSE '/administrador/projetos?project=' END || p.id, ?
    FROM engineering_projects p JOIN workspace_clients c ON c.id=p.client_id
    LEFT JOIN team_profiles t ON (p.module='engenharia' AND t.username='engenheira_demo') OR (p.module='projetos' AND t.username=p.responsible AND t.role='projetista')
    WHERE c.id=? AND c.deleted_at IS NULL AND (p.module='engenharia' OR t.username IS NOT NULL) AND (? IS NULL OR p.id=?) AND (p.module<>'engenharia' OR ? LIKE 'request:%') AND (${guardSql})
  `,
      )
      .bind(
        eventKey + ":" + channel,
        eventKey,
        channel,
        notice,
        origin,
        new Date().toISOString(),
        clientId,
        projectId,
        projectId,
        eventKey,
        ...guardArgs,
      ),
  );
}
export const businessDate = (now = Date.now()) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(now));
export function addDays(day: string, amount: number) {
  const date = new Date(day + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

/** One WhatsApp reminder per pending project per local Monday; no disabled backlog. */
export async function enqueueWeeklyProjectReminders(db: Database, env: IntegrationEnv, now = Date.now()) {
  const day = businessDate(now);
  if (env.NOTIFICATIONS_ENABLED !== "true" || new Date(day + "T12:00:00Z").getUTCDay() !== 1)
    return;
  await db.prepare(`INSERT OR IGNORE INTO notification_outbox
    (id,event_key,channel,client_id,project_id,recipient_user,destination,message,expires_on,created_at)
    SELECT 'project-weekly:'||?||':'||p.id||':whatsapp', 'project-weekly:'||?||':'||p.id,
      'whatsapp',c.id,p.id,p.responsible,t.phone,?,?,?
    FROM engineering_projects p JOIN workspace_clients c ON c.id=p.client_id
    JOIN team_profiles t ON t.username=p.responsible AND t.role='projetista'
    WHERE p.module='projetos' AND p.status IN ('solicitado','em_andamento','aguardando_informacoes')
      AND c.deleted_at IS NULL AND t.phone<>''`)
    .bind(day,day,WEEKLY_PROJECT_NOTICE,day,new Date(now).toISOString()).run();
}

export async function enqueueDueReminders(
  db: Database,
  env: IntegrationEnv,
  now = Date.now(),
) {
  const today = businessDate(now);
  const statements: Statement[] = [];
  for (const days of [5, 3, 1])
    for (const channel of ["email", "whatsapp"]) {
      const date = addDays(today, days);
      statements.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO notification_outbox
      (id,event_key,channel,client_id,invoice_id,destination,message,expires_on,created_at)
      SELECT 'due:'||f.id||':'||f.vencimento||':${days}:${channel}',
      'due:'||f.id||':'||f.vencimento||':${days}', ?, c.id, f.id, c.${channel === "email" ? "email" : "phone"},
      'Olá, '||c.name||'. Sua fatura de R$ '||printf('%.2f',f.valor/100.0)||' vence em ${days} dia(s), em '||f.vencimento||'. Consulte: '||?, ?, ?
      FROM faturas f JOIN workspace_clients c ON c.id=f.client_id
      WHERE f.status='pendente' AND f.vencimento=? AND c.deleted_at IS NULL`,
          )
          .bind(
            channel,
            (env.APP_URL || "") + "/acompanhar",
            today,
            new Date(now).toISOString(),
            date,
          ),
      );
    }
  await transaction(db, statements);
}

export async function processNotificationQueue(
  db: Database,
  env: IntegrationEnv,
  now = Date.now(),
) {
  if (env.NOTIFICATIONS_ENABLED !== "true")
    return { sent: 0, failed: 0, cancelled: 0, disabled: true };
  const day = businessDate(now);
  const list = await db
    .prepare(
      `SELECT id FROM notification_outbox
    WHERE status IN ('pendente','enviando') AND next_attempt<=? AND attempts<8 ORDER BY created_at LIMIT 30`,
    )
    .bind(now)
    .all<{ id: string }>();
  const summary = { sent: 0, failed: 0, cancelled: 0 };
  for (const item of list.results) {
    const token = crypto.randomUUID();
    const row = await db
      .prepare(
        `UPDATE notification_outbox SET status='enviando',lease_token=?,next_attempt=?,attempts=attempts+1
      WHERE id=? AND status IN ('pendente','enviando') AND next_attempt<=? AND attempts<8 RETURNING *`,
      )
      .bind(token, Date.now() + 120000, item.id, Date.now())
      .first<any>();
    if (!row) continue;
    const client = row.client_id
      ? await db
          .prepare(
            "SELECT id,email,phone FROM workspace_clients WHERE id=? AND deleted_at IS NULL",
          )
          .bind(row.client_id)
          .first()
      : true;
    const invoice = row.invoice_id
      ? await db
          .prepare("SELECT id FROM faturas WHERE id=? AND status='pendente'")
          .bind(row.invoice_id)
          .first()
      : true;
    const assigned = row.project_id
      ? await db
          .prepare(
            `SELECT p.id,p.status,p.module FROM engineering_projects p JOIN team_profiles t ON (p.module='engenharia' AND t.username='engenheira_demo') OR (p.module='projetos' AND t.username=p.responsible AND t.role='projetista')
      WHERE p.id=? AND (CASE WHEN p.module='engenharia' THEN 'engenheira_demo' ELSE p.responsible END)=? AND COALESCE(t.${row.channel === "email" ? "email" : "phone"},'')=?`,
          )
          .bind(row.project_id, row.recipient_user, row.destination)
          .first<{id:string;status:string;module:string}>()
      : true;
    const weekly = row.event_key.startsWith('project-weekly:');
    const obsoleteWeekly = weekly && (!assigned || assigned === true || assigned.module !== 'projetos' ||
      !['solicitado','em_andamento','aguardando_informacoes'].includes(assigned.status));
    const obsoleteEngineeringNotice=assigned&&assigned!==true&&assigned.module==='engenharia'&&!row.event_key.startsWith('request:');
    // Never dispatch project-to-client notices queued by the superseded routing.
    const obsoleteProjectClientNotice =
      !row.recipient_user &&
      /^(request|file|replacement):/.test(row.event_key) &&
      row.event_key.endsWith(":client");
    const contactMatches =
      row.recipient_user ||
      !row.client_id ||
      !client ||
      typeof client !== "object"
        ? true
        : client[row.channel === "email" ? "email" : "phone"] ===
          row.destination;
    if (
      obsoleteProjectClientNotice ||
      obsoleteWeekly ||
      obsoleteEngineeringNotice ||
      !contactMatches ||
      !client ||
      !invoice ||
      !assigned ||
      (row.expires_on && row.expires_on !== day)
    ) {
      await db
        .prepare(
          "UPDATE notification_outbox SET status='cancelado',lease_token=NULL WHERE id=? AND lease_token=?",
        )
        .bind(row.id, token)
        .run();
      summary.cancelled++;
      continue;
    }
    try {
      if (row.channel === "email")
        await enviarEmail(row.destination, row.message, env, row.id);
      else {
        const notice: ProjectNotice | undefined = weekly ? 'weekly_project'
          : row.event_key.startsWith('request:') ? (assigned&&assigned!==true&&assigned.module==='engenharia'?'new_measurement':'new_project') : undefined;
        await enviarWhatsApp(row.destination, notice === 'new_project' ? NEW_PROJECT_NOTICE
          : notice === 'new_measurement' ? NEW_MEASUREMENT_NOTICE : notice === 'weekly_project' ? WEEKLY_PROJECT_NOTICE : row.message, env, notice);
      }
      await db
        .prepare(
          "UPDATE notification_outbox SET status='enviado',sent_at=?,lease_token=NULL,last_error=NULL WHERE id=? AND lease_token=?",
        )
        .bind(new Date().toISOString(), row.id, token)
        .run();
      summary.sent++;
    } catch (failure) {
      // Never log provider bodies, tokens, telephone numbers or message text.
      const code =
        failure instanceof IntegrationError ? failure.code : "falha_temporaria";
      await db
        .prepare(
          "UPDATE notification_outbox SET status=?,last_error=?,next_attempt=?,lease_token=NULL WHERE id=? AND lease_token=?",
        )
        .bind(
          row.attempts >= 8 ? "falhou" : "pendente",
          code,
          Date.now() + Math.min(3600000, 60000 * 2 ** row.attempts),
          row.id,
          token,
        )
        .run();
      summary.failed++;
    }
  }
  return summary;
}
export async function dailyAutomation(db: Database, env: IntegrationEnv) {
  if (!env.APP_URL || !/^https:\/\//.test(env.APP_URL))
    throw new IntegrationError("app_url_nao_configurada");
  await enqueueDueReminders(db, env);
  await enqueueWeeklyProjectReminders(db, env);
  return processNotificationQueue(db, env);
}
