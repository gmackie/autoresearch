export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** All requests stay on the current origin; credentials are never forwarded elsewhere. */
export async function api<T>(
  path: string,
  options: {
    signal?: AbortSignal;
    body?: unknown;
    method?: "GET" | "POST";
    idempotencyKey?: string;
  } = {},
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method: options.method ?? (options.body === undefined ? "GET" : "POST"),
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      Accept: "application/json",
      ...(options.body === undefined
        ? {}
        : { "Content-Type": "application/json" }),
      ...(options.idempotencyKey
        ? { "Idempotency-Key": options.idempotencyKey }
        : {}),
    },
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.body === undefined
      ? {}
      : { body: JSON.stringify(options.body) }),
  });
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    throw new ApiError(
      response.status === 401 || response.status === 403
        ? "Your session cannot access this workspace. Sign in through the configured access provider and retry."
        : "The API did not return JSON. Check that the Autoresearch API is running and this page is served from the same workspace.",
      "invalid_response",
      response.status,
    );
  }
  const data = (await response.json()) as T & {
    error?: { code?: string; message?: string };
  };
  if (!response.ok) {
    throw new ApiError(
      data.error?.message ?? `The request failed (${response.status}).`,
      data.error?.code ?? "request_failed",
      response.status,
    );
  }
  return data;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "The request could not be completed. Try again.";
}

export function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

export function downloadJson(filename: string, value: unknown): void {
  const url = URL.createObjectURL(
    new Blob([`${JSON.stringify(value, null, 2)}\n`], {
      type: "application/json",
    }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename.replace(/[^a-zA-Z0-9._-]/g, "-");
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function safeExternalUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}
