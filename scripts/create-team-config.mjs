import { randomBytes, pbkdf2Sync } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
if (existsSync(".dev.vars"))
  throw new Error(".dev.vars já existe. Preserve suas configurações.");
const tokens = new Map();
const accounts = ["admin_demo", "projetista"].map((username) => {
  const token = randomBytes(18).toString("base64url"),
    salt = randomBytes(16);
  tokens.set(username, token);
  // Same password format as the existing authentication implementation.
  const passwordHash = `pbkdf2-sha256$100000$${salt.toString("base64url")}$${pbkdf2Sync(token, salt, 100000, 32, "sha256").toString("base64url")}`;
  return {
    username,
    displayName:
      username === "admin_demo"
        ? "Admin de demonstração"
        : "Projetista de demonstração",
    passwordHash,
    sections:
      username === "admin_demo"
        ? ["reservas","documentos","projetos","clientes","lotes","historico","acessos","processos","financeiro","engenharia"]
        : ["projetos"],
  };
});
const lines = [
  `MEGA_ADMIN_ACCOUNTS='${JSON.stringify(accounts)}'`,
  ...[
    "MEGA_ADMIN_SESSION_SECRET",
    "MEGA_CLIENT_SESSION_SECRET",
    "MEGA_DATA_ENCRYPTION_KEY",
  ].map((key) => `${key}=${randomBytes(32).toString("base64url")}`),
  "NOTIFICATIONS_ENABLED=false",
  "PAYMENTS_ENABLED=false",
  "WHATSAPP_TEST_ENABLED=false",
  "APP_URL=https://localhost:5173",
  "ASAAS_API_URL=https://api-sandbox.asaas.com/v3",
];
writeFileSync(".dev.vars", lines.join("\n") + "\n", { mode: 0o600 });
console.log(
  "Configuração local criada em .dev.vars (ignorada pelo Git). Tokens de primeiro acesso:",
);
for (const [username, token] of tokens) console.log(username + ": " + token);
console.log(
  "No primeiro acesso, cada conta deverá definir sua própria senha. Não publique estes tokens.",
);
