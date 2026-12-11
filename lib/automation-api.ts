import type { Database } from "./reservations-api";
import { dailyAutomation, type IntegrationEnv } from "./notification-service";
import { readJson } from "./db-utils";
/** Sites authenticates MCP identity. On this public site we additionally require the configured owner email. */
export async function handleAutomationMcp(
  request: Request,
  db: Database | undefined,
  env: IntegrationEnv,
) {
  if (request.method !== "POST")
    return new Response("Method not allowed", { status: 405 });
  let rpc: any;
  try {
    rpc = await readJson(request, 8192);
  } catch {
    return Response.json({ error: "JSON inválido." }, { status: 400 });
  }
  const result = (value: unknown) =>
    Response.json({ jsonrpc: "2.0", id: rpc.id ?? null, result: value });
  const error = (code: number, message: string) =>
    Response.json({
      jsonrpc: "2.0",
      id: rpc.id ?? null,
      error: { code, message },
    });
  if (rpc.method === "server/discover")
    return result({
      supportedVersions: ["2026-07-28"],
      capabilities: { tools: {} },
    });
  if (rpc.method === "initialize")
    return result({
      protocolVersion: "2026-07-28",
      capabilities: { tools: {} },
      serverInfo: { name: "mega-engineering-automation", version: "1.0.0" },
    });
  if (rpc.method === "notifications/initialized")
    return new Response(null, { status: 202 });
  if (rpc.method === "tools/list")
    return result({
      tools: [
        {
          name: "run_daily_billing",
          description:
            "Verifica faturas que vencem em 5, 3 e 1 dia, prepara lembretes de projetos pendentes às segundas-feiras e processa a fila de avisos autorizados. Não cria cobranças financeiras. Sem envios enquanto as notificações estiverem desativadas.",
          inputSchema: {
            type: "object",
            properties: {},
            additionalProperties: false,
          },
        },
      ],
    });
  if (rpc.method !== "tools/call" || rpc.params?.name !== "run_daily_billing")
    return error(-32601, "Método não encontrado.");
  const email = request.headers
    .get("oai-authenticated-user-email")
    ?.toLowerCase();
  if (
    !env.MEGA_AUTOMATION_EMAIL ||
    !request.headers.get("oai-authenticated-user-id") ||
    email !== env.MEGA_AUTOMATION_EMAIL.toLowerCase()
  )
    return error(-32001, "Acesso restrito ao proprietário.");
  if (!db) return error(-32000, "Banco indisponível.");
  try {
    return result({
      content: [
        { type: "text", text: JSON.stringify(await dailyAutomation(db, env)) },
      ],
    });
  } catch {
    return result({
      isError: true,
      content: [{ type: "text", text: "Não foi possível executar a rotina." }],
    });
  }
}
