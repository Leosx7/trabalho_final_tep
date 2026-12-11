import { sql } from "drizzle-orm";
import { check, integer, sqliteTable, text, uniqueIndex, index } from "drizzle-orm/sqlite-core";
export const reservations = sqliteTable("reservations", {
  id: text("id").primaryKey(), lotCode: text("lot_code").notNull(), ownerId: text("owner_id").notNull(),
  clientName: text("client_name").notNull(), phone: text("phone").notNull().default(""),
  houseId: integer("house_id"), desiredChanges: text("desired_changes").notNull().default(""),
  createdAt: text("created_at").notNull(),
}, (t) => [
  uniqueIndex("idx_reservations_lot").on(t.lotCode), index("idx_reservations_owner").on(t.ownerId),
  check("valid_lot", sql`length(${t.lotCode}) BETWEEN 1 AND 80`),
  check("valid_house", sql`${t.houseId} IS NULL OR ${t.houseId} BETWEEN 1 AND 7`),
  check("valid_client_name", sql`length(${t.clientName}) BETWEEN 2 AND 80`),
]);
// Bounded per-user counters; no contact details are stored here.
export const rateLimits = sqliteTable("rate_limits", {
  key: text("key").primaryKey(), windowStart: integer("window_start").notNull(), attempts: integer("attempts").notNull(),
});

export const workspaceClients = sqliteTable('workspace_clients', {
  processClientAction: text('process_client_action').notNull().default(''),
  processClientActionVersion: integer('process_client_action_version').notNull().default(0),
  processClientActionAttachment: integer('process_client_action_attachment').notNull().default(0),
 terrainDescription:text('terrain_description').notNull().default(''), constructionProgress:integer('construction_progress'), propertyVersion:integer('property_version').notNull().default(1),
  id: text('id').primaryKey(), name: text('name').notNull(), email: text('email').notNull().default(''), phone: text('phone').notNull().default(''), gatewayCustomerId: text('gateway_customer_id'), designerUsername: text('designer_username'), deletedAt: text('deleted_at'), deletedBy: text('deleted_by'), createdAt: text('created_at').notNull(), createdBy: text('created_by').notNull(),
});
export const processActionResponses = sqliteTable('process_action_responses', {
  id: text('id').primaryKey(),
  clientId: text('client_id').notNull().references(() => workspaceClients.id),
  actionVersion: integer('action_version').notNull(),
  name: text('name').notNull(),
  contentType: text('content_type').notNull(),
  status: text('status', {enum: ['em_analise', 'aceito', 'corrigir']}).notNull(),
  reviewNote: text('review_note').notNull().default(''),
  submittedAt: text('submitted_at').notNull(),
  reviewedAt: text('reviewed_at'),
  reviewedBy: text('reviewed_by'),
}, t => [
  uniqueIndex('idx_process_action_response_version').on(t.clientId, t.actionVersion),
  check('valid_process_action_response_status', sql`${t.status} IN ('em_analise','aceito','corrigir')`),
]);
export const workspaceFiles = sqliteTable('workspace_files', {
  id: text('id').primaryKey(), section: text('section').notNull(), category: text('category').notNull(), stage: text('stage').notNull(),
  projectId: text('project_id').references(() => engineeringProjects.id), clientId: text('client_id').references(() => workspaceClients.id), title: text('title').notNull(), purpose: text('purpose').notNull().default(''), name: text('name').notNull(),
  contentType: text('content_type').notNull(), size: integer('size').notNull(), objectKey: text('object_key').notNull(),
  deletedAt: text('deleted_at'), deletedBy: text('deleted_by'), updatedAt: text('updated_at'), updatedBy: text('updated_by'),
  createdAt: text('created_at').notNull(), createdBy: text('created_by').notNull(),
}, t => [index('idx_workspace_files_scope').on(t.section, t.clientId, t.category, t.stage)]);
export const workspaceRequirements = sqliteTable('workspace_requirements', {
  id: text('id').primaryKey(), clientId: text('client_id').notNull().references(() => workspaceClients.id),
  updatedBy: text('updated_by'), title: text('title').notNull(), received: integer('received').notNull().default(0), createdAt: text('created_at').notNull(),
});
export const workspaceInstallments = sqliteTable('workspace_installments', {
  id: text('id').primaryKey(), clientId: text('client_id').notNull().references(() => workspaceClients.id), description: text('description').notNull(),
  amountCents: integer('amount_cents').notNull(), dueDate: text('due_date').notNull(), paidAt: text('paid_at'), paidBy: text('paid_by'),
  createdAt: text('created_at').notNull(),
});
export const workspacePaymentEvents = sqliteTable('workspace_payment_events', {
  id: text('id').primaryKey(), installmentId: text('installment_id').notNull().references(() => workspaceInstallments.id),
  action: text('action').notNull(), actor: text('actor').notNull(), createdAt: text('created_at').notNull(),
});

export const lots = sqliteTable('lots', {
  code: text('code').primaryKey(), name: text('name').notNull(), sizeM2: integer('size_m2_cents'),
  version: integer('version').notNull().default(1), updatedAt: text('updated_at').notNull(), updatedBy: text('updated_by').notNull(),
}, t => [uniqueIndex('idx_lots_name').on(sql`lower(${t.name})`),index('idx_lots_size').on(t.sizeM2,t.code),check('valid_lot_size',sql`${t.sizeM2} IS NULL OR ${t.sizeM2} > 0`)]);
export const appSettings = sqliteTable('app_settings',{key:text('key').primaryKey(),value:text('value').notNull()});
export const teamCredentials = sqliteTable('team_credentials', {
  username:text('username').primaryKey(),passwordHash:text('password_hash'),initialCompleted:integer('initial_completed').notNull().default(0),version:integer('version').notNull().default(0),updatedAt:text('updated_at'),updatedBy:text('updated_by'),
});
export const passwordResetRequests=sqliteTable('password_reset_requests',{
 id:text('id').primaryKey(),username:text('username').notNull(),status:text('status').notNull().default('pendente'),createdAt:text('created_at').notNull(),
},t=>[index('idx_reset_requests_status').on(t.status,t.createdAt)]);
export const passwordResets=sqliteTable('password_resets',{
 tokenHash:text('token_hash').primaryKey(),username:text('username').notNull(),expiresAt:integer('expires_at').notNull(),consumedAt:integer('consumed_at'),claimId:text('claim_id'),issuedBy:text('issued_by').notNull(),createdAt:text('created_at').notNull(),
},t=>[index('idx_password_resets_user').on(t.username,t.expiresAt)]);
export const activityLogs=sqliteTable('activity_logs',{
 id:text('id').primaryKey(),username:text('username').notNull(),action:text('action').notNull(),module:text('module').notNull(),description:text('description').notNull(),createdAt:text('created_at').notNull(),
},t=>[index('idx_activity_date').on(t.createdAt,t.id)]);

// One shared editable workflow; client progress always joins the live client registry.
export const processStages=sqliteTable('process_stages',{
 id:text('id').primaryKey(),title:text('title').notNull(),description:text('description').notNull().default(''),position:integer('position').notNull(),archived:integer('archived').notNull().default(0),version:integer('version').notNull().default(1),updatedAt:text('updated_at').notNull(),updatedBy:text('updated_by').notNull(),
},t=>[index('idx_process_stage_order').on(t.archived,t.position)]);
export const processStates=sqliteTable('process_states',{
 clientId:text('client_id').notNull().references(()=>workspaceClients.id),stageId:text('stage_id').notNull().references(()=>processStages.id),status:text('status').notNull(),version:integer('version').notNull().default(1),lastUpdateId:text('last_update_id').notNull(),
},t=>[uniqueIndex('idx_process_state').on(t.clientId,t.stageId)]);
export const processUpdates=sqliteTable('process_updates',{
 id:text('id').primaryKey(),clientId:text('client_id').notNull().references(()=>workspaceClients.id),stageId:text('stage_id'),stageTitle:text('stage_title'),status:text('status'),message:text('message').notNull(),createdAt:text('created_at').notNull(),createdBy:text('created_by').notNull(),
},t=>[index('idx_process_updates_client').on(t.clientId,t.createdAt)]);
export const processAccounts=sqliteTable('process_accounts',{
 clientId:text('client_id').primaryKey().references(()=>workspaceClients.id),username:text('username').notNull(),passwordHash:text('password_hash').notNull(),initialCompleted:integer('initial_completed').notNull().default(0),disabled:integer('disabled').notNull().default(0),version:integer('version').notNull().default(1),updatedAt:text('updated_at').notNull(),updatedBy:text('updated_by').notNull(),
},t=>[uniqueIndex('idx_process_account_username').on(t.username)]);

// Contact profiles extend the existing secret-managed team registry; passwords remain unchanged.
export const teamProfiles = sqliteTable('team_profiles', {
  username: text('username').primaryKey(), role: text('role').notNull().default('equipe'),
  email: text('email').notNull().default(''), phone: text('phone').notNull().default(''),
});
export const engineeringProjects = sqliteTable('engineering_projects', {
 module:text('module').notNull().default('projetos'), requestKind:text('request_kind').notNull().default('project'),
  id: text('id').primaryKey(), clientId: text('client_id').notNull().references(() => workspaceClients.id),
  title: text('title').notNull(), briefing: text('briefing').notNull().default(''), dueDate: text('due_date'), status: text('status').notNull().default('solicitado'), projectType: text('project_type').notNull().default('Arquitetônico'), version: integer('version').notNull().default(1), responsible: text('responsible').notNull(), createdAt: text('created_at').notNull(),
}, t => [index('idx_projects_responsible').on(t.responsible, t.clientId)]);
export const faturas = sqliteTable('faturas', {
  id: text('id').primaryKey(), clientId: text('client_id').notNull().references(() => workspaceClients.id),
  description: text('description').notNull(), valor: integer('valor').notNull(), vencimento: text('vencimento').notNull(),
  status: text('status').notNull().default('rascunho'), linkBoleto: text('link_boleto'), codigoPix: text('codigo_pix'),
  gatewayId: text('gateway_id'), gatewayState: text('gateway_state'), paymentUrl: text('payment_url'),
  lockUntil: integer('lock_until').notNull().default(0), createdAt: text('created_at').notNull(), createdBy: text('created_by').notNull(),
  paidAt: text('paid_at'),
}, t => [index('idx_faturas_due').on(t.status,t.vencimento), index('idx_faturas_client').on(t.clientId),
  uniqueIndex('idx_faturas_gateway').on(t.gatewayId), check('valid_invoice_value',sql`${t.valor}>0`)]);
export const notificationOutbox = sqliteTable('notification_outbox', {
  id: text('id').primaryKey(), eventKey: text('event_key').notNull(), channel: text('channel').notNull(),
  clientId: text('client_id').references(() => workspaceClients.id), projectId: text('project_id').references(() => engineeringProjects.id),
  invoiceId: text('invoice_id').references(() => faturas.id), recipientUser: text('recipient_user'),
  destination: text('destination').notNull(), message: text('message').notNull(),
  status: text('status').notNull().default('pendente'), attempts: integer('attempts').notNull().default(0),
  nextAttempt: integer('next_attempt').notNull().default(0), leaseToken: text('lease_token'),
  expiresOn: text('expires_on'), lastError: text('last_error'), createdAt: text('created_at').notNull(), sentAt: text('sent_at'),
}, t => [uniqueIndex('idx_notification_event').on(t.eventKey,t.channel,t.destination),
  index('idx_notification_pending').on(t.status,t.nextAttempt)]);
