const PREFIX = "enc:v1:";
const encoder = new TextEncoder();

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

async function encryptionKey(secret: string) {
  const bytes = fromBase64Url(secret);
  if (bytes.length !== 32) throw new Error("Data protection is unavailable");
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export function isProtected(value: string) {
  return value.startsWith(PREFIX);
}

export async function protectValue(value: string, secret: string, context: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({
    name: "AES-GCM",
    iv,
    additionalData: encoder.encode(context),
    tagLength: 128,
  }, await encryptionKey(secret), encoder.encode(value)));
  return `${PREFIX}${base64Url(iv)}:${base64Url(encrypted)}`;
}

export async function revealValue(value: string, secret: string, context: string) {
  if (!isProtected(value)) return value;
  const parts = value.split(":");
  if (parts.length !== 4 || parts[0] !== "enc" || parts[1] !== "v1") throw new Error("Protected data is invalid");
  const clear = await crypto.subtle.decrypt({
    name: "AES-GCM",
    iv: fromBase64Url(parts[2]),
    additionalData: encoder.encode(context),
    tagLength: 128,
  }, await encryptionKey(secret), fromBase64Url(parts[3]));
  return new TextDecoder("utf-8", { fatal: true }).decode(clear);
}
