/** External references are pinned identities, never credentials or execution authority. */
export const SYSTEM_LINKS_SCHEMA = 'autoresearch.system-links.v1';
export const SYSTEM_LINK_ORIGINS = Object.freeze({
  kanbanger: 'https://tasks.gmac.io',
  source: 'https://source-scm-console.comfygait128.chatgpt.site',
  runway: 'https://runway.comfygait128.chatgpt.site',
});

const PROVIDERS = Object.keys(SYSTEM_LINK_ORIGINS);
const FIELDS = {
  kanbanger: { workspaceId: 256, projectId: 256, key: 100, name: 512, workspaceSlug: 256, url: 2048 },
  source: { repositoryId: 256, repositoryName: 512, revision: 128, treeOid: 128, manifestDigest: 128, url: 2048 },
  runway: { workspaceId: 256, planId: 256, planRevision: 128, deploymentId: 256, environment: 120, url: 2048 },
};
const ID_FIELDS = {
  kanbanger: ['workspaceId', 'projectId', 'workspaceSlug'],
  source: ['repositoryId'],
  runway: ['workspaceId', 'planId', 'deploymentId'],
};
const GIT_OID = /^[a-f0-9]{40}$/;
const SHA256 = /^sha256:[a-f0-9]{64}$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
const OPAQUE_ID = /^[^\s/\\\u0000-\u001f\u007f-\u009f]+$/u;
const own = (value, key) => Object.hasOwn(value, key);
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const freeze = value => {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
};
const issue = (field, code, message) => ({ section: 'context', field: `systemLinks.${field}`, code, message });
const invalid = issues => {
  const error = new Error(issues.map(item => item.message).join(' '));
  error.name = 'SystemLinksValidationError';
  error.issues = issues;
  return error;
};

/** Each call returns a detached value, so editing a draft never rewrites a stored pin. */
export function emptySystemLinks() {
  return freeze({ schema: SYSTEM_LINKS_SCHEMA, kanbanger: null, source: null, runway: null });
}

function inspect(input) {
  const result = { schema: SYSTEM_LINKS_SCHEMA, kanbanger: null, source: null, runway: null };
  const errors = [];
  if (input == null) return { result, errors };
  if (!plain(input)) {
    errors.push(issue('schema', 'object', 'System links must be an object.'));
    return { result, errors };
  }
  if (own(input, 'schema') && input.schema !== SYSTEM_LINKS_SCHEMA) {
    errors.push(issue('schema', 'schema', `Use the ${SYSTEM_LINKS_SCHEMA} system links schema.`));
  }
  if (Object.keys(input).some(key => key !== 'schema' && !PROVIDERS.includes(key))) {
    errors.push(issue('schema', 'unsupported-field', 'System links contain unsupported fields.'));
  }
  for (const provider of PROVIDERS) {
    const raw = own(input, provider) ? input[provider] : null;
    if (raw == null) continue;
    if (!plain(raw)) {
      errors.push(issue(provider, 'object', `${provider} references must be an object.`));
      continue;
    }
    if (Object.keys(raw).some(key => !own(FIELDS[provider], key))) {
      errors.push(issue(provider, 'unsupported-field', `${provider} references contain unsupported fields; keep credentials and connection status outside campaign pins.`));
    }
    const record = {};
    for (const [field, limit] of Object.entries(FIELDS[provider])) {
      if (!own(raw, field) || raw[field] == null) continue;
      if (typeof raw[field] !== 'string') {
        errors.push(issue(`${provider}.${field}`, 'type', `${provider} ${field} must be text.`));
        continue;
      }
      let value = raw[field].trim();
      if (!value) continue;
      if (value.length > limit || CONTROL.test(value)) {
        errors.push(issue(`${provider}.${field}`, 'bounds', `${provider} ${field} must contain at most ${limit} characters and no control characters.`));
        continue;
      }
      if (['revision', 'treeOid', 'manifestDigest', 'planRevision'].includes(field)) value = value.toLowerCase();
      record[field] = value;
    }
    if (Object.keys(record).length) result[provider] = record;
    if (record.url) {
      const checked = checkedUrl(provider, record.url, record);
      if (!checked) errors.push(issue(`${provider}.url`, 'url', `Use a credential-free HTTPS link on ${SYSTEM_LINK_ORIGINS[provider]}.`));
      else record.url = checked;
    }
  }
  return { result, errors };
}

/**
 * Preserve incomplete known fields for drafts. Never truncate an identity, coerce
 * an object into text, retain unknown fields, or silently accept an unsafe URL.
 * Call validateSystemLinks before making a runnable campaign or digest input.
 */
export function normalizeSystemLinks(input) {
  const { result, errors } = inspect(input);
  if (errors.length) throw invalid(errors);
  return freeze(result);
}

/** Semantic validation is separate so an editor may hold a partially filled form. */
export function validateSystemLinks(input) {
  const { result, errors } = inspect(input);
  const requireField = (provider, field, message) => {
    if (!result[provider]?.[field]) errors.push(issue(`${provider}.${field}`, 'required', message));
  };
  for (const provider of PROVIDERS) {
    const record = result[provider];
    if (!record) continue;
    for (const field of ID_FIELDS[provider]) {
      if (record[field] && (!OPAQUE_ID.test(record[field]) || ['.', '..'].includes(record[field]))) {
        errors.push(issue(`${provider}.${field}`, 'id', `${provider} ${field} must be a nonempty ID without spaces, slashes, or control characters.`));
      }
    }
  }
  if (result.kanbanger) {
    requireField('kanbanger', 'workspaceId', 'Select a KanBanger workspace.');
    requireField('kanbanger', 'projectId', 'Select a KanBanger project.');
  }
  if (result.source) {
    requireField('source', 'repositoryId', 'Select a Source repository.');
    requireField('source', 'revision', 'Pin the Source repository to its full 40-character commit revision.');
    for (const field of ['revision', 'treeOid']) {
      if (result.source[field] && !GIT_OID.test(result.source[field])) {
        errors.push(issue(`source.${field}`, 'git-oid', `Source ${field} must be a full 40-character hexadecimal Git object ID.`));
      }
    }
    if (result.source.manifestDigest && !SHA256.test(result.source.manifestDigest)) {
      errors.push(issue('source.manifestDigest', 'digest', 'Source manifestDigest must be sha256: followed by 64 hexadecimal characters; a Git tree ID is a different value.'));
    }
  }
  if (result.runway) {
    requireField('runway', 'workspaceId', 'Select a Runway workspace.');
    if (!result.runway.deploymentId && !result.runway.planId) {
      errors.push(issue('runway.planId', 'required', 'Select a Runway deployment reference or a plan with its revision.'));
    }
    if (result.runway.planId || result.runway.planRevision) {
      requireField('runway', 'planId', 'Include the Runway plan ID with its revision.');
      requireField('runway', 'planRevision', 'Pin the Runway plan revision.');
    }
    if (result.runway.planRevision && !SHA256.test(result.runway.planRevision)) {
      errors.push(issue('runway.planRevision', 'digest', 'Runway planRevision must be sha256: followed by 64 hexadecimal characters.'));
    }
  }
  return errors;
}

export function hasSystemLinks(input) {
  const normalized = normalizeSystemLinks(input);
  return PROVIDERS.some(provider => normalized[provider] !== null);
}

/** Stable evidence identity deliberately excludes editable labels and display URLs. */
export function systemLinksDigestInput(input) {
  const errors = validateSystemLinks(input);
  if (errors.length) throw invalid(errors);
  const normalized = normalizeSystemLinks(input);
  const result = { schema: SYSTEM_LINKS_SCHEMA, kanbanger: null, source: null, runway: null };
  const identity = {
    kanbanger: ['workspaceId', 'projectId'],
    source: ['repositoryId', 'revision', 'treeOid', 'manifestDigest'],
    runway: ['workspaceId', 'planId', 'planRevision', 'deploymentId', 'environment'],
  };
  for (const provider of PROVIDERS) {
    if (!normalized[provider]) continue;
    result[provider] = Object.fromEntries(identity[provider]
      .filter(field => own(normalized[provider], field))
      .map(field => [field, normalized[provider][field]]));
  }
  return freeze(result);
}

function checkedUrl(provider, value, record = {}) {
  if (!own(SYSTEM_LINK_ORIGINS, provider) || typeof value !== 'string' || value.length > 2048 || CONTROL.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.origin !== SYSTEM_LINK_ORIGINS[provider] || url.username || url.password || url.hash) return null;
    // Only the observed Source repository query is accepted. OAuth codes, tokens,
    // redirect targets, and unrecognized query parameters never become metadata.
    if (provider === 'source') {
      if (url.pathname !== '/' || [...url.searchParams.keys()].some(key => !['view', 'tab', 'id'].includes(key))) return null;
      if (url.searchParams.has('view') && url.searchParams.get('view') !== 'runtime') return null;
      if (url.searchParams.has('tab') && url.searchParams.get('tab') !== 'repositories') return null;
      if (url.searchParams.has('id') && record.repositoryId && url.searchParams.get('id') !== record.repositoryId) return null;
      if (['view', 'tab', 'id'].some(key => url.searchParams.getAll(key).length > 1)) return null;
    } else if (url.search) return null;
    if (provider === 'kanbanger' && url.pathname !== '/') {
      const match = /^\/dashboard\/([^/]+)\/projects\/([^/]+)\/?$/.exec(url.pathname);
      if (!match || (record.projectId && decodeURIComponent(match[2]) !== record.projectId)
        || (record.workspaceSlug && decodeURIComponent(match[1]) !== record.workspaceSlug)) return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

/** Safe display helpers do not imply a provider connection or permission to act. */
export function systemLinkUrl(provider, record) {
  if (!own(SYSTEM_LINK_ORIGINS, provider) || !plain(record)) return null;
  let normalized;
  try { normalized = normalizeSystemLinks({ [provider]: record }); } catch { return null; }
  if (validateSystemLinks(normalized).length) return null;
  const selected = normalized[provider];
  if (!selected) return null;
  if (provider === 'source') {
    const url = new URL(SYSTEM_LINK_ORIGINS.source);
    url.searchParams.set('view', 'runtime');
    url.searchParams.set('tab', 'repositories');
    url.searchParams.set('id', selected.repositoryId);
    return url.href;
  }
  if (provider === 'kanbanger' && selected.workspaceSlug) {
    return `${SYSTEM_LINK_ORIGINS.kanbanger}/dashboard/${encodeURIComponent(selected.workspaceSlug)}/projects/${encodeURIComponent(selected.projectId)}`;
  }
  return selected.url || `${SYSTEM_LINK_ORIGINS[provider]}/`;
}

export function systemLinkLabel(provider, record) {
  const fallback = ({ kanbanger: 'KanBanger project', source: 'Source repository', runway: 'Runway deployment' })[provider] || '';
  if (!own(SYSTEM_LINK_ORIGINS, provider) || !plain(record)) return fallback;
  let normalized;
  try { normalized = normalizeSystemLinks({ [provider]: record })[provider]; } catch { return fallback; }
  if (provider === 'kanbanger') return normalized?.name || normalized?.key || normalized?.projectId || 'KanBanger project';
  if (provider === 'source') return normalized?.repositoryName || normalized?.repositoryId || 'Source repository';
  if (provider === 'runway') return normalized?.environment || normalized?.deploymentId || normalized?.planId || 'Runway deployment';
  return '';
}
