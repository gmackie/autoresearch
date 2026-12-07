import { assertDigest, fromBase64Url, record, sha256, type Sha256 } from "./encoding.ts";
import { immutable } from "../domain/canonical.js";

/** Proposed service protocol. The inspected Verify repository has no deployed signing API. */
export const VERIFY_RELEASE_KIND = "autoresearch.verify.release.v1" as const;
export const EVALUATOR_RESULT_KIND = "autoresearch.evaluator.result.v1" as const;
export const RECEIPT_JWS_TYPE = "autoresearch-receipt+jws";

export interface VerifySubject {
  readonly campaignId: string;
  readonly candidateDigest: Sha256;
  readonly artifactDigest: Sha256;
  readonly contractDigest: Sha256;
  readonly suiteDigest: Sha256;
  readonly environmentDigest: Sha256;
}

export interface ReceiptIdentity {
  readonly issuer: string;
  readonly audience: string;
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly receiptId: string;
}

export interface VerifyReleaseReceipt extends ReceiptIdentity {
  readonly kind: typeof VERIFY_RELEASE_KIND;
  readonly subject: VerifySubject;
  readonly mode: "live";
  readonly decision: "eligible" | "held";
  readonly confirmationEvidenceDigest: Sha256;
  readonly confirmationRunId: string;
}

export interface VerifiedReleaseReceipt extends VerifyReleaseReceipt {
  readonly authenticated: true;
  readonly tokenDigest: Sha256;
}

export interface EvaluatorSubject {
  readonly campaignId: string;
  readonly candidateDigest: Sha256;
  readonly trialId: string;
  readonly attemptId: string;
  readonly contractDigest: Sha256;
  readonly suiteDigest: Sha256;
  readonly environmentDigest: Sha256;
  readonly evaluatorId: string;
}

export interface EvaluatorReceipt extends ReceiptIdentity {
  readonly kind: typeof EVALUATOR_RESULT_KIND;
  readonly subject: EvaluatorSubject;
  readonly resultDigest: Sha256;
  readonly mode: "fixture" | "live";
}

export interface ReceiptTrust {
  readonly audience: string;
  /** Installed by an operator, never fetched from a receipt's jku/jwk/x5u. */
  readonly keys: Readonly<Record<string, { readonly issuer: string; readonly publicJwk: JsonWebKey }>>;
  readonly now?: () => number;
  readonly maxAgeMs?: number;
  readonly maxLifetimeMs?: number;
  readonly clockSkewMs?: number;
}

export class ReceiptError extends Error {
  readonly code: "invalid_receipt" | "untrusted_signer" | "expired_receipt" | "identity_mismatch" | "held";
  constructor(code: ReceiptError["code"], message: string) { super(message); this.name = "ReceiptError"; this.code = code; }
}

const subjectKeys = ["campaignId", "candidateDigest", "artifactDigest", "contractDigest", "suiteDigest", "environmentDigest"] as const;
const evaluatorKeys = ["campaignId", "candidateDigest", "trialId", "attemptId", "contractDigest", "suiteDigest", "environmentDigest", "evaluatorId"] as const;
const identifier = /^[A-Za-z0-9][A-Za-z0-9_.:/@-]{0,255}$/;

function checkedSubject(value: unknown, keys: readonly string[]): Record<string, string> {
  const subject = record(value);
  if (Object.keys(subject).length !== keys.length || keys.some((key) => !(key in subject))) throw new ReceiptError("identity_mismatch", "Receipt subject fields do not match the protocol");
  for (const key of keys) {
    if (key.endsWith("Digest")) assertDigest(subject[key], key);
    else if (typeof subject[key] !== "string" || !identifier.test(subject[key] as string)) throw new ReceiptError("identity_mismatch", "Invalid receipt subject identity");
  }
  return subject as Record<string, string>;
}

function matchSubject(received: unknown, expected: unknown, keys: readonly string[]): void {
  const actual = checkedSubject(received, keys);
  const wanted = checkedSubject(expected, keys);
  if (keys.some((key) => actual[key] !== wanted[key])) throw new ReceiptError("identity_mismatch", "Receipt is bound to a different candidate, contract, suite, artifact, or environment");
}

function timestamp(value: unknown): number {
  if (typeof value !== "string") throw new ReceiptError("invalid_receipt", "Receipt timestamps must be canonical UTC strings");
  const time = Date.parse(value);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== value) throw new ReceiptError("invalid_receipt", "Receipt timestamps must be canonical UTC strings");
  return time;
}

async function authenticate(token: string, kind: string, trust: ReceiptTrust): Promise<Record<string, unknown>> {
  try {
    if (typeof token !== "string" || token.length > 24_000) throw new ReceiptError("invalid_receipt", "Invalid signed receipt size");
    const segments = token.split(".");
    if (segments.length !== 3) throw new ReceiptError("invalid_receipt", "Expected a compact JWS receipt");
    const [encodedHeader, encodedPayload, encodedSignature] = segments as [string, string, string];
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const header = record(JSON.parse(decoder.decode(fromBase64Url(encodedHeader))));
    if (header.alg !== "EdDSA" || header.typ !== RECEIPT_JWS_TYPE || typeof header.kid !== "string" || Object.keys(header).some((key) => !["alg", "typ", "kid"].includes(key))) throw new ReceiptError("invalid_receipt", "Unsupported receipt signing header");
    const signer = Object.hasOwn(trust.keys, header.kid) ? trust.keys[header.kid] : undefined;
    if (!signer) throw new ReceiptError("untrusted_signer", "Receipt signer is not pinned");
    if (signer.publicJwk.kty !== "OKP" || signer.publicJwk.crv !== "Ed25519" || signer.publicJwk.d !== undefined) throw new ReceiptError("untrusted_signer", "Expected a pinned Ed25519 public key");
    const signature = fromBase64Url(encodedSignature);
    if (signature.length !== 64) throw new ReceiptError("invalid_receipt", "Invalid receipt signature size");
    const publicKey = await crypto.subtle.importKey("jwk", signer.publicJwk, { name: "Ed25519" }, false, ["verify"]);
    const valid = await crypto.subtle.verify("Ed25519", publicKey, Uint8Array.from(signature), new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`));
    if (!valid) throw new ReceiptError("invalid_receipt", "Receipt signature did not verify");
    const payload = record(JSON.parse(decoder.decode(fromBase64Url(encodedPayload))));
    if (payload.kind !== kind || payload.issuer !== signer.issuer || payload.audience !== trust.audience) throw new ReceiptError("untrusted_signer", "Receipt protocol, issuer, or audience does not match");
    if (typeof payload.receiptId !== "string" || !identifier.test(payload.receiptId)) throw new ReceiptError("invalid_receipt", "Invalid receipt id");
    const now = (trust.now ?? Date.now)();
    const issued = timestamp(payload.issuedAt);
    const expires = timestamp(payload.expiresAt);
    const maxAge = trust.maxAgeMs ?? 15 * 60_000;
    const maxLifetime = trust.maxLifetimeMs ?? 15 * 60_000;
    const skew = trust.clockSkewMs ?? 30_000;
    if (![now, maxAge, maxLifetime, skew].every(Number.isFinite) || maxAge <= 0 || maxLifetime <= 0 || skew < 0 || skew > 60_000) throw new ReceiptError("invalid_receipt", "Invalid receipt trust clock policy");
    if (issued > now + skew || expires <= now || expires <= issued || expires - issued > maxLifetime || now - issued > maxAge) throw new ReceiptError("expired_receipt", "Receipt is expired, future-dated, or outside its freshness policy");
    return payload;
  } catch (error) {
    if (error instanceof ReceiptError) throw error;
    throw new ReceiptError("invalid_receipt", "Malformed or unverifiable receipt");
  }
}

export async function verifyReleaseReceipt(token: string, expected: VerifySubject, trust: ReceiptTrust): Promise<VerifiedReleaseReceipt> {
  expected = immutable(expected);
  const payload = await authenticate(token, VERIFY_RELEASE_KIND, trust);
  matchSubject(payload.subject, expected, subjectKeys);
  if (payload.mode !== "live" || !["eligible", "held"].includes(String(payload.decision))) throw new ReceiptError("invalid_receipt", "Only independent live confirmation can establish release eligibility");
  assertDigest(payload.confirmationEvidenceDigest, "confirmation evidence digest");
  if (typeof payload.confirmationRunId !== "string" || !identifier.test(payload.confirmationRunId)) throw new ReceiptError("invalid_receipt", "Invalid confirmation run identity");
  const allowed = ["kind", "subject", "mode", "decision", "confirmationEvidenceDigest", "confirmationRunId", "issuer", "audience", "issuedAt", "expiresAt", "receiptId"];
  if (Object.keys(payload).some((key) => !allowed.includes(key))) throw new ReceiptError("invalid_receipt", "Unknown release receipt fields");
  return immutable({ ...payload, authenticated: true, tokenDigest: await sha256(token) }) as unknown as VerifiedReleaseReceipt;
}

export async function verifyEvaluatorReceipt<T>(token: string, result: T, expected: EvaluatorSubject, trust: ReceiptTrust): Promise<{ readonly authenticated: true; readonly receipt: EvaluatorReceipt; readonly tokenDigest: Sha256; readonly result: T }> {
  expected = immutable(expected); result = immutable(result);
  const payload = await authenticate(token, EVALUATOR_RESULT_KIND, trust);
  matchSubject(payload.subject, expected, evaluatorKeys);
  // The digest binds every observation; expected identity is also checked in the result itself.
  const resultRecord = record(result);
  for (const key of evaluatorKeys) if (resultRecord[key] !== expected[key]) throw new ReceiptError("identity_mismatch", "Evaluator result identity does not match its signed subject");
  if (!["fixture", "live"].includes(String(payload.mode)) || payload.mode !== resultRecord.mode) throw new ReceiptError("identity_mismatch", "Evaluator execution mode does not match");
  assertDigest(payload.resultDigest, "result digest");
  if (payload.resultDigest !== await sha256(result)) throw new ReceiptError("identity_mismatch", "Evaluator result does not match the signed evidence digest");
  const allowed = ["kind", "subject", "resultDigest", "mode", "issuer", "audience", "issuedAt", "expiresAt", "receiptId"];
  if (Object.keys(payload).some((key) => !allowed.includes(key))) throw new ReceiptError("invalid_receipt", "Unknown evaluator receipt fields");
  return immutable({ authenticated: true as const, receipt: payload as unknown as EvaluatorReceipt, tokenDigest: await sha256(token), result });
}
