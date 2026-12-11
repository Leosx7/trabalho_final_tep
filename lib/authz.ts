export type AccessRole = "client" | "admin";

export function authenticatedId(request: Request): string | null {
  // Only trusted behind Sites dispatch, which replaces these identity headers.
  const id = request.headers.get("oai-authenticated-user-id");
  const email = request.headers.get("oai-authenticated-user-email");
  return id && id.length <= 512 && email ? id : null;
}

export function roleFor(request: Request, adminEmails = ""): AccessRole | null {
  if (!authenticatedId(request)) return null;
  const email = request.headers.get("oai-authenticated-user-email")!.trim().toLowerCase();
  const authorized = adminEmails.split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
  return authorized.includes(email) ? "admin" : "client";
}
