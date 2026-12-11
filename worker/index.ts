import {handleWhatsAppWebhook} from "../lib/whatsapp-webhook";
import {handleWhatsAppTests,type WhatsAppTestEnv} from "../lib/whatsapp-test-api";
import { handleFinanceApi } from "../lib/finance-api";
import { handleEngineeringApi } from "../lib/engineering-api";
import { handleAutomationMcp } from "../lib/automation-api";
import {
  dailyAutomation,
  processNotificationQueue,
  type IntegrationEnv,
} from "../lib/notification-service";
import { handleProcessApi } from "../lib/process-api";
import { handleManagementApi } from "../lib/lots-api";
import {handleOperationsApi} from '../lib/operations-api';
import { handleWorkspaceApi, type FileBucket } from "../lib/workspace-api";
import { sectionForPath, teamLanding } from "../lib/team-access";
import handler from "vinext/server/app-router-entry";
import { handleReservationsApi, type Database } from "../lib/reservations-api";
import { roleFor } from "../lib/authz";
import {
  handleAdminAuthApi,
  getAdminSession,
  handleAccessAdmin,
  getFirstAccess,
} from "../lib/admin-auth";
import { getClientSession, handleClientAuthApi } from "../lib/client-auth";
interface Env extends IntegrationEnv, WhatsAppTestEnv {
  BUCKET?: FileBucket;
  ASSETS: { fetch(request: Request): Promise<Response> };
  DB?: Database;
  MEGA_ADMIN_EMAILS?: string;
  MEGA_ADMIN_ACCOUNTS?: string;
  MEGA_ADMIN_SESSION_SECRET?: string;
  MEGA_CLIENT_SESSION_SECRET?: string;
  MEGA_DATA_ENCRYPTION_KEY?: string;
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_GOOGLE_ENABLED?: string;
}
interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}
export default {
  async scheduled(_event: unknown, env: Env, ctx: ExecutionContext) {
    if (env.DB) ctx.waitUntil(dailyAutomation(env.DB, env));
  },
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    // Keep the hosted alias from serving a second copy of the production site.
    if (url.hostname === "mega-engenharia-locacoes.lj833946.chatgpt.site") {
      url.protocol = "https:";
      url.hostname = "megaengenharialocacoes.com.br";
      url.port = "";
      return Response.redirect(url.toString(), 308);
    }
    const nonce = btoa(
      String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))),
    );
    const csp = [
      "default-src 'self'",
      `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
      "script-src-attr 'none'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data: https://*.googleusercontent.com",
      "connect-src 'self' https://*.supabase.co",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self' https://accounts.google.com https://github.com",
      "frame-ancestors 'self' https://chatgpt.com https://*.chatgpt.com",
    ].join("; ");
    const requestHeaders = new Headers(request.headers);
    // Vinext propagates this per-response nonce to framework hydration scripts.
    requestHeaders.set("content-security-policy", csp);
    requestHeaders.set("x-mega-request-origin", url.origin);
    // Ignore client-supplied identity headers. Only verified server state is forwarded.
    requestHeaders.delete("x-mega-client-session");
    requestHeaders.delete("x-mega-admin-username");
    requestHeaders.delete("x-mega-admin-name");
    requestHeaders.delete("x-mega-team-sections");
    requestHeaders.delete("x-mega-team-role");
    const adminSession = await getAdminSession(
      request,
      env.MEGA_ADMIN_SESSION_SECRET,
      env.MEGA_ADMIN_ACCOUNTS,
      Date.now(),
      env.DB,
    );
    const firstAccess = await getFirstAccess(
      request,
      env.MEGA_ADMIN_SESSION_SECRET,
      env.MEGA_ADMIN_ACCOUNTS,
    );
    const passwordAdmin = Boolean(adminSession);
    if (adminSession) {
      requestHeaders.set("x-mega-team-role", adminSession.role);
      requestHeaders.set("x-mega-admin-username", adminSession.username);
      requestHeaders.set(
        "x-mega-admin-name",
        encodeURIComponent(adminSession.displayName),
      );
      requestHeaders.set(
        "x-mega-team-sections",
        adminSession.sections.join(","),
      );
    }
    const clientSession = await getClientSession(
      request,
      env.MEGA_CLIENT_SESSION_SECRET,
    );
    if (clientSession) {
      requestHeaders.set("oai-authenticated-user-id", clientSession.id);
      requestHeaders.set("oai-authenticated-user-email", clientSession.email);
      requestHeaders.set(
        "oai-authenticated-user-full-name",
        encodeURIComponent(clientSession.displayName),
      );
      requestHeaders.set(
        "oai-authenticated-user-full-name-encoding",
        "percent-encoded-utf-8",
      );
      requestHeaders.set("x-mega-client-session", "valid");
    }
    const identityRequest = new Request(request.url, {
      headers: requestHeaders,
    });
    const fullAdmin = Boolean(adminSession?.sections.includes("reservas"));
    const effectiveRole = passwordAdmin
      ? fullAdmin
        ? "admin"
        : "staff"
      : (roleFor(identityRequest, env.MEGA_ADMIN_EMAILS) ?? "anonymous");
    requestHeaders.set("x-mega-role", effectiveRole);
    requestHeaders.set(
      "x-mega-admin-session",
      passwordAdmin ? "valid" : "invalid",
    );
    const adminAuthRoute =
      url.pathname === "/api/admin/login" ||
      [
        "/api/admin/logout",
        "/api/admin/create-password",
        "/api/admin/forgot-password",
        "/api/admin/reset-password",
      ].includes(url.pathname);
    const clientAuthRoute = url.pathname.startsWith("/api/auth/");
    const requestedSection = sectionForPath(url.pathname);
    const whatsappTestsPage=url.pathname==='/administrador/whatsapp-testes'||url.pathname.startsWith('/administrador/whatsapp-testes/');
    const deniedPage = Boolean((whatsappTestsPage&&adminSession?.username!=='admin_demo')||
      adminSession &&
        requestedSection &&
        !adminSession.sections.includes(requestedSection),
    );
    const deniedApi = Boolean(
      adminSession &&
        !fullAdmin &&
        url.pathname.startsWith("/api/admin/") &&
        !adminAuthRoute,
    );
    const managementActor =
      adminSession ??
      (effectiveRole === "admin"
        ? {
            username:
              requestHeaders.get("oai-authenticated-user-id") ??
              "administrador",
            sections: ["reservas"],
          }
        : null);
    const initialBlocked = Boolean(
      firstAccess &&
        !adminSession &&
        (url.pathname.startsWith("/administrador") ||
          url.pathname.startsWith("/api/workspace/") ||
          (url.pathname.startsWith("/api/admin/") && !adminAuthRoute)),
    );
    const response = initialBlocked
      ? url.pathname.startsWith("/api/")
        ? Response.json(
            { error: "Crie sua senha antes de continuar." },
            { status: 403 },
          )
        : Response.redirect(new URL("/criar-senha", url.origin).toString(), 303)
      : deniedPage
        ? url.pathname.replace(/\/+$/, "") === "/administrador"
          ? Response.redirect(
              new URL(
                teamLanding(adminSession!.sections),
                url.origin,
              ).toString(),
              303,
            )
          : new Response("Acesso não autorizado a esta área.", { status: 403 })
        : deniedApi
          ? Response.json(
              { error: "Sua conta não tem acesso a esta área." },
              { status: 403 },
            )
          : url.pathname === '/api/whatsapp/webhook'
            ? await handleWhatsAppWebhook(request,env.DB,env)
          : url.pathname === "/mcp"
            ? await handleAutomationMcp(request, env.DB, env)
            : url.pathname.startsWith("/api/finance/")
              ? await handleFinanceApi(
                  request,
                  env.DB,
                  adminSession,
                  env,
                  env.MEGA_ADMIN_SESSION_SECRET,
                  env.MEGA_ADMIN_ACCOUNTS,
                  env.MEGA_CLIENT_SESSION_SECRET,
                )
              : (url.pathname.startsWith("/api/engineering/") || url.pathname.startsWith("/api/measurements/"))
                ? await handleEngineeringApi(
                    request,
                    env.DB,
                    adminSession,
                    env.MEGA_ADMIN_ACCOUNTS,
                    env,
                    env.BUCKET,
                  )
                : url.pathname.startsWith("/api/process-admin/") ||
                    url.pathname.startsWith("/api/process-client/")
                  ? await handleProcessApi(
                      request,
                      env.DB,
                      adminSession,
                      env.MEGA_ADMIN_SESSION_SECRET,
                      Date.now(),
                      env.MEGA_CLIENT_SESSION_SECRET,
                      env.BUCKET,
                    )
                  : adminAuthRoute
                    ? await handleAdminAuthApi(request, env.DB, {
                        accounts: env.MEGA_ADMIN_ACCOUNTS,
                        sessionSecret: env.MEGA_ADMIN_SESSION_SECRET,
                      })
                    : url.pathname.startsWith("/api/admin/access")
                      ? await handleAccessAdmin(
                          request,
                          env.DB,
                          env.MEGA_ADMIN_ACCOUNTS ?? "",
                          managementActor,
                        )
                      : (url.pathname === '/api/admin/whatsapp-tests'||url.pathname === '/api/admin/whatsapp-tests/webhook')
                        ? await handleWhatsAppTests(request,env.DB,adminSession,env)
                      : url.pathname.startsWith('/api/admin/operations/')
                        ? await handleOperationsApi(request,env.DB,adminSession)
                      : url.pathname.startsWith("/api/admin/lots") ||
                          url.pathname === "/api/admin/activity"
                        ? await handleManagementApi(
                            request,
                            env.DB,
                            managementActor,
                          )
                        : clientAuthRoute
                          ? await handleClientAuthApi(request, {
                              supabaseUrl: env.SUPABASE_URL,
                              publishableKey: env.SUPABASE_PUBLISHABLE_KEY,
                              sessionSecret: env.MEGA_CLIENT_SESSION_SECRET,
                              googleEnabled:
                                env.SUPABASE_GOOGLE_ENABLED === "true",
                            }, env.DB)
                          : url.pathname.startsWith("/api/workspace/")
                            ? await handleWorkspaceApi(
                                request,
                                env.DB as Parameters<
                                  typeof handleWorkspaceApi
                                >[1],
                                env.BUCKET,
                                adminSession,
                              )
                            : url.pathname.startsWith("/api/")
                              ? await handleReservationsApi(
                                  new Request(request, {
                                    headers: requestHeaders,
                                  }),
                                  env.DB,
                                  Date.now(),
                                  env.MEGA_ADMIN_EMAILS,
                                  fullAdmin,
                                  env.MEGA_DATA_ENCRYPTION_KEY,
                                )
                              : await handler.fetch(
                                  new Request(request, {
                                    headers: requestHeaders,
                                  }),
                                  env,
                                  ctx,
                                );
    if (
      env.DB &&
      env.NOTIFICATIONS_ENABLED === "true" &&
      response.ok &&
      request.method !== "GET" &&
      ["/api/workspace/", "/api/process-admin/", "/api/engineering/"].some(
        (p) => url.pathname.startsWith(p),
      )
    ) {
      ctx.waitUntil(processNotificationQueue(env.DB, env));
    }
    const headers = new Headers(response.headers);
    headers.set("Content-Security-Policy", csp);
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Referrer-Policy", "no-referrer");
    headers.set(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=(), payment=()",
    );
    headers.set("Cache-Control", "private, no-store, max-age=0");
    if (url.protocol === "https:")
      headers.set("Strict-Transport-Security", "max-age=31536000");
    const forbiddenPage =
      url.pathname.replace(/\/+$/, "") === "/administrador" &&
      effectiveRole === "client";
    return new Response(response.body, {
      status: forbiddenPage ? 403 : response.status,
      statusText: forbiddenPage ? "Forbidden" : response.statusText,
      headers,
    });
  },
};
