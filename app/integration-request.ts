export async function integrationRequest(
  area: "engineering" | "measurements" | "finance",
  path: string,
  data?: unknown,
  method = "POST",
) {
  const response = await fetch(`/api/${area}/${path}`, {
    method: data === undefined ? "GET" : method,
    credentials: "same-origin",
    headers:
      data === undefined
        ? {}
        : {
            "X-Mega-Intent": area,
            ...(data instanceof FormData
              ? {}
              : { "Content-Type": "application/json" }),
          },
    body:
      data === undefined
        ? undefined
        : data instanceof FormData
          ? data
          : JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok)
    throw new Error(result.error || "Não foi possível concluir.");
  return result;
}
