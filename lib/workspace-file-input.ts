const maxSize = 20 * 1024 * 1024;
const clean = (v: unknown, max: number) =>
  typeof v === "string" &&
  v.trim().length > 0 &&
  v.trim().length <= max &&
  !/[\u0000-\u001f<>]/.test(v)
    ? v.trim()
    : null;
export async function boundedBody(request: Request, limit: number) {
  if (Number(request.headers.get("content-length")) > limit)
    throw new Error("large");
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (reader)
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limit) {
        await reader.cancel();
        throw new Error("large");
      }
      chunks.push(value);
    }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.length;
  }
  return bytes;
}
export class FileInputError extends Error {}
export async function validatedFile(file: FormDataEntryValue | null) {
  if (!file || typeof file === "string" || !file.size || file.size > maxSize)
    throw new FileInputError("Selecione um arquivo de até 20 MB.");
  const name = clean(file.name, 200);
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (
    !name ||
    ![
      "pdf",
      "png",
      "jpg",
      "jpeg",
      "webp",
      "txt",
      "csv",
      "doc",
      "docx",
      "xls",
      "xlsx",
      "odt",
      "ods",
      "zip",
      "rar",
    ].includes(ext)
  )
    throw new FileInputError(
      "Formato permitido: PDF, imagem, Word, Excel, texto, ZIP ou RAR.",
    );
  const body = await file.arrayBuffer();
  const a = new Uint8Array(body);
  const start = new TextDecoder().decode(a.slice(0, 8));
  let type = "application/octet-stream";
  if (ext === "pdf" && start.startsWith("%PDF-")) type = "application/pdf";
  else if (ext === "png" && a[0] === 137 && start.slice(1, 4) === "PNG")
    type = "image/png";
  else if (
    ["jpg", "jpeg"].includes(ext) &&
    a[0] === 255 &&
    a[1] === 216 &&
    a[2] === 255
  )
    type = "image/jpeg";
  else if (
    ext === "webp" &&
    start.startsWith("RIFF") &&
    new TextDecoder().decode(a.slice(8, 12)) === "WEBP"
  )
    type = "image/webp";
  else if (
    ext === "rar" &&
    start.startsWith("Rar!\x1a\x07") &&
    (a[6] === 0 || (a[6] === 1 && a[7] === 0))
  )
    type = "application/vnd.rar";
  else if (["txt", "csv"].includes(ext)) type = "text/plain";
  else if (["pdf", "png", "jpg", "jpeg", "webp", "rar"].includes(ext))
    throw new FileInputError(
      "O conteúdo não corresponde ao formato do arquivo.",
    );
  return { name, body, type, size: file.size };
}
