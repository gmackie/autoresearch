/** Provider references are durable; catalog access is a separate capability.
 * No visitor credentials, cross-Site identity headers, or catalog snapshots are
 * inferred from an installed ChatGPT plugin. Enable a catalog only after a
 * supported caller-scoped provider adapter has been provisioned and verified.
 */
export function systemLinkCapabilities() {
  return {
    kanbanger: { configured: false, catalogAvailable: false, status: 'reference-only', supportsReferences: true, reason: 'Project references are saved. A KanBanger project catalog is not connected to this Site.' },
    source: { configured: false, catalogAvailable: false, status: 'reference-only', supportsReferences: true, reason: 'Repository revisions can be pinned. A caller-authorized Source catalog is not connected to this Site.' },
    runway: { configured: false, catalogAvailable: false, status: 'reference-only', supportsReferences: true, reason: 'Plan and deployment references are saved. Live Runway deployment status is not connected to this Site.' },
  };
}
