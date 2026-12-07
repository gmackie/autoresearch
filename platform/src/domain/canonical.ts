import type { Digest, JsonValue } from "./types.js";

export class DomainError extends Error {
  readonly _tag = "DomainError";
  constructor(readonly code: string, message: string) { super(message); this.name = "DomainError"; }
}
export function invariant(condition: unknown, code: string, message: string): asserts condition {
  if (!condition) throw new DomainError(code, message);
}
/** Canonical JSON v1: sorted own string keys, finite JSON numbers, no exotic objects. */
export function canonicalJson(value: unknown): string {
  const active = new Set<object>();
  const visit = (item: unknown): string => {
    if (item === null || typeof item === "boolean") return JSON.stringify(item);
    if (typeof item === "string") {
      invariant(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(item), "non_json", "Unpaired UTF-16 surrogate is not canonical JSON");
      return JSON.stringify(item);
    }
    if (typeof item === "number") { invariant(Number.isFinite(item), "non_json", "Non-finite numbers are not JSON"); return JSON.stringify(item); }
    invariant(typeof item === "object", "non_json", "Only JSON values can be digested");
    invariant(!active.has(item), "non_json", "Cyclic values are not JSON");
    invariant(Object.getOwnPropertySymbols(item).length === 0, "non_json", "Symbol properties are not JSON");
    active.add(item);
    try {
      if (Array.isArray(item)) {
        invariant(Object.getPrototypeOf(item) === Array.prototype, "non_json", "Only ordinary arrays are canonical");
        const descriptors = Object.getOwnPropertyDescriptors(item);
        invariant(Object.keys(descriptors).length === item.length + 1, "non_json", "Sparse arrays and custom array fields are not JSON");
        const values: string[] = [];
        for (let index = 0; index < item.length; index++) {
          const descriptor = descriptors[String(index)];
          invariant(descriptor?.enumerable && "value" in descriptor, "non_json", "Array accessors and sparse elements are not JSON");
          values.push(visit(descriptor.value));
        }
        return `[${values.join(",")}]`;
      }
      invariant(Object.getPrototypeOf(item) === Object.prototype || Object.getPrototypeOf(item) === null, "non_json", "Only plain objects are canonical");
      const descriptors = Object.getOwnPropertyDescriptors(item);
      const keys = Object.keys(descriptors).sort();
      return `{${keys.map((key) => {
        const descriptor = descriptors[key]!;
        invariant(descriptor.enumerable && "value" in descriptor, "non_json", "Accessors and hidden properties are not JSON");
        return `${visit(key)}:${visit(descriptor.value)}`;
      }).join(",")}}`;
    } finally { active.delete(item); }
  };
  return visit(value);
}
export async function digest(value: unknown): Promise<Digest> {
  const bytes = new TextEncoder().encode(canonicalJson(value));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return `sha256:${Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}
/** Clone first so a caller cannot mutate a sealed contract through a retained reference. */
export function immutable<T>(value: T): T {
  const copy: unknown = JSON.parse(canonicalJson(value));
  const freeze = (item: unknown): void => { if (item !== null && typeof item === "object") { for (const child of Object.values(item)) freeze(child); Object.freeze(item); } };
  freeze(copy); return copy as T;
}
export function asJson(value: unknown): JsonValue { return JSON.parse(canonicalJson(value)) as JsonValue; }
export function nonnegativeInteger(value: number, field: string): void { invariant(Number.isSafeInteger(value) && value >= 0, "invalid_integer", `${field} must be a nonnegative safe integer`); }
export function exactDigest(value: string): asserts value is Digest { invariant(/^sha256:[a-f0-9]{64}$/.test(value), "invalid_digest", "Expected a lowercase SHA-256 digest"); }
export function validTimestamp(value: string): void { invariant(Number.isFinite(Date.parse(value)) && /^\d{4}-\d\d-\d\dT/.test(value), "invalid_timestamp", "Expected an ISO timestamp"); }
