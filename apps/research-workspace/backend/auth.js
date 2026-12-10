// The backend service credential authenticates the proxy. These subjects are
// supplied only by that proxy after its hosting identity check, never by a browser.
const encoder = new TextEncoder();
export const WORKSPACE_ID = /^[A-Za-z0-9_-]{1,80}$/;
export const validSubject = value => typeof value === 'string' && value.length > 0 && value.length <= 512 && !/[\x00-\x20\x7f]/.test(value);
export async function personalWorkspaceId(subject) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`autoresearch.workspace.v1:${subject}`));
  return `ws_${[...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')}`;
}
export const workspaceName = id => `workspace:${id}`;
export const campaignName = (id, workspaceId) => workspaceId ? `workspace:${workspaceId}:campaign:${id}` : `campaign:${id}`;
export const trialName = (campaignId, trialId, workspaceId) => workspaceId ? `workspace:${workspaceId}:trial:${campaignId}:${trialId}` : `trial:${campaignId}:${trialId}`;
export function internalRequest(path, body, headers = {}) {
  return new Request(`https://durable.internal${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
}
export async function trustedIdentity(request) {
  const actor = request.headers.get('x-research-actor');
  if (!validSubject(actor)) return { error: 'An authenticated research actor is required.', status: 401 };
  const personal = await personalWorkspaceId(actor);
  const workspaceId = request.headers.get('x-research-workspace') || personal;
  if (!WORKSPACE_ID.test(workspaceId)) return { error: 'Invalid workspace identifier.', status: 400 };
  return { actor, workspaceId, personal: workspaceId === personal };
}
