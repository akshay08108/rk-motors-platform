export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export async function callApi<T>(base: string, operation: string, token?: string, body?: object, query?: Record<string, string>): Promise<T> {
  if (!base) throw new Error("The workshop service is not connected yet.");
  const response = await fetch(base + "?" + new URLSearchParams({ op: operation, ...query }), {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: "Bearer " + token } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
   });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new ApiError(response.status, result?.error ?? "Couldn’t reach the workshop. Try again.");
  return result;
}
export const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Something went wrong. Try again.";
