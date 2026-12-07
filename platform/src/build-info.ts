import type { Digest } from "./domain/types.js";
export interface BuildInfo { readonly revision: string; readonly dirty: boolean; readonly evaluatorDigest: Digest; readonly environmentDigest: Digest; readonly builtAt: string }
declare const __BUILD_INFO__: BuildInfo | undefined;
const localDigest = `sha256:${"0".repeat(64)}` as Digest;
export const BUILD_INFO: BuildInfo = typeof __BUILD_INFO__ === "undefined" ? { revision: "local-unbundled", dirty: true, evaluatorDigest: localDigest, environmentDigest: localDigest, builtAt: "unbundled" } : __BUILD_INFO__;
