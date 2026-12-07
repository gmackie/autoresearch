/** JSON and digest encoding shared by the external protocol adapters. */
export { canonicalJson, digest as sha256 } from "../domain/canonical.js";
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Sha256 = `sha256:${string}`;

export function assertDigest(value: unknown, label = "digest"): asserts value is Sha256 {
  if (typeof value !== "string" || !/^sha256:[a-f0-9]{64}$/.test(value)) throw new Error(`Invalid ${label}`);
}

export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a JSON object");
  return value as Record<string, unknown>;
}

export function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

export function fromBase64Url(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) throw new Error("Invalid base64url");
  const bytes = Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
  if (base64Url(bytes) !== value) throw new Error("Noncanonical base64url");
  return bytes;
}

export function exactHttpsOrigin(value: string): string {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new Error("Expected an HTTPS origin without credentials or path");
  }
  return url.origin;
}
