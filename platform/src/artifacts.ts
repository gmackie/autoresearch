import { canonicalJson, digest, exactDigest } from "./domain/canonical.js";
import type { Digest } from "./domain/types.js";
import { requireCondition } from "./errors.js";

export const evidenceKey = (value: Digest): string => { exactDigest(value); return `sha256/${value.slice(7)}.json`; };

/** A sealed JSON artifact hashes its payload, excluding the self-referential digest field. */
export async function putSealedArtifact<T extends { readonly digest: Digest }>(bucket: R2Bucket, value: T): Promise<Digest> {
  const { digest: expected, ...payload } = value;
  requireCondition(await digest(payload) === expected, "artifact_digest_mismatch", "Artifact bytes do not match their declared digest.", 409);
  const content = canonicalJson(payload);
  const key = evidenceKey(expected);
  const created = await bucket.put(key, content, { onlyIf: { etagDoesNotMatch: "*" }, httpMetadata: { contentType: "application/json" }, customMetadata: { format: "autoresearch.sealed-json.v1" } });
  if (created === null) {
    const existing = await bucket.get(key);
    requireCondition(existing && await existing.text() === content, "immutable_artifact_conflict", "Existing evidence differs from the requested artifact.", 409);
  }
  return expected;
}

export async function readSealedArtifact(bucket: R2Bucket, expected: Digest): Promise<Record<string, unknown>> {
  const object = await bucket.get(evidenceKey(expected));
  requireCondition(object, "evidence_not_found", "Evidence artifact was not found.", 404);
  const body: unknown = await object.json();
  requireCondition(body !== null && typeof body === "object" && !Array.isArray(body) && await digest(body) === expected, "corrupt_evidence", "Stored evidence failed its integrity check.", 500);
  return { ...body, digest: expected };
}
