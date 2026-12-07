import { assertDigest, sha256, type Sha256 } from "./encoding.ts";
import { ReceiptError, verifyReleaseReceipt, type ReceiptTrust, type VerifySubject } from "./verify.ts";
import { immutable } from "../domain/canonical.js";

/** A file/service-binding handoff protocol; no deployment endpoint is inferred from a prototype URL. */
export interface BranchlineReleaseBinding {
  readonly kind: "autoresearch.branchline.handoff.v1";
  readonly subject: VerifySubject;
  readonly artifact: {
    readonly uri: string;
    readonly digest: Sha256;
    readonly sourceRepository: string;
    readonly sourceCommit: string;
    readonly buildId: string;
  };
  readonly targetId: string;
  readonly environmentDigest: Sha256;
  readonly verifyReceipt: string;
  readonly verifyReceiptDigest: Sha256;
  readonly verifyReceiptId: string;
}

export async function prepareBranchlineHandoff(input: {
  readonly expected: VerifySubject;
  readonly artifact: BranchlineReleaseBinding["artifact"];
  readonly targetId: string;
  readonly environmentDigest: Sha256;
  readonly verifyReceipt: string;
}, trust: ReceiptTrust): Promise<{ readonly binding: BranchlineReleaseBinding; readonly bindingDigest: Sha256 }> {
  input = immutable(input);
  assertDigest(input.artifact.digest); assertDigest(input.environmentDigest);
  if (input.artifact.digest !== input.expected.artifactDigest || input.environmentDigest !== input.expected.environmentDigest) throw new ReceiptError("identity_mismatch", "Release artifact or environment differs from the verified subject");
  if (!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(input.artifact.sourceCommit)) throw new Error("Release requires an exact source commit");
  if (!input.artifact.buildId || !input.targetId || !input.artifact.sourceRepository) throw new Error("Release build, target, and repository identity are required");
  const uri = new URL(input.artifact.uri);
  if (!["r2:", "https:"].includes(uri.protocol) || uri.username || uri.password || uri.search || uri.hash) throw new Error("Release artifact URI must identify an immutable object without embedded credentials");
  const receipt = await verifyReleaseReceipt(input.verifyReceipt, input.expected, trust);
  if (receipt.decision !== "eligible") throw new ReceiptError("held", "Verify has held this release");
  const binding: BranchlineReleaseBinding = {
    kind: "autoresearch.branchline.handoff.v1", subject: input.expected, artifact: input.artifact,
    targetId: input.targetId, environmentDigest: input.environmentDigest,
    verifyReceipt: input.verifyReceipt, verifyReceiptDigest: receipt.tokenDigest, verifyReceiptId: receipt.receiptId,
  };
  return immutable({ binding, bindingDigest: await sha256(binding) });
}
