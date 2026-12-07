import { Data } from "effect";

export class PlatformError extends Data.TaggedError("PlatformError")<{
  readonly code: string;
  readonly message: string;
  readonly status: number;
}> {}

export function platformError(error: unknown): PlatformError {
  if (error instanceof PlatformError) return error;
  if (error instanceof Error && "code" in error && typeof error.code === "string") {
    return new PlatformError({ code: error.code, message: error.message, status: 409 });
  }
  return new PlatformError({ code: "operation_failed", message: "The operation did not complete. Its durable state is retained for retry.", status: 500 });
}

export function requireCondition(condition: unknown, code: string, message: string, status = 400): asserts condition {
  if (!condition) throw new PlatformError({ code, message, status });
}
