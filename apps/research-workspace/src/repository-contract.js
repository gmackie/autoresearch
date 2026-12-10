/** Repository scientific identity. Hashes establish integrity, not provider authority.
 * Constructors receive server-resolved source and installed evaluator profiles.
 * Candidate code must never choose its own scorer, required inventory or fixture.
 */
import { canonicalJson, hashArtifact, createArtifact, verifyArtifact, immutable, ScientificContractError } from './scientific-contract.js';
import { normalizeRepositoryPlan, validateRepositoryPlan, recipeById } from './repository-recipes.js';
import { normalizeSearchPolicy } from './search-policy.js';
import { normalizeSystemLinks, systemLinksDigestInput, validateSystemLinks } from './system-links.js';

export const REPOSITORY_SNAPSHOT_SCHEMA = 'autoresearch.repository-snapshot.v1';
export const REPOSITORY_PROFILE_SCHEMA = 'autoresearch.repository-profile.v1';
export const REPOSITORY_WORKLOAD_SCHEMA = 'autoresearch.repository-workload.v1';
export const REPOSITORY_CONTRACT_SCHEMA = 'autoresearch.repository-contract.v1';
export const REPOSITORY_CANDIDATE_SCHEMA = 'autoresearch.repository-candidate.v1';
export const REPOSITORY_EVIDENCE_SCHEMA = 'autoresearch.repository-evidence.v1';
export const REPOSITORY_COMMAND_SCHEMA = 'autoresearch.repository-command.v1';
export const REPOSITORY_LIMITS = immutable({ maxFiles: 512, maxSourceBytes: 2097152, maxFileBytes: 1048576, maxCases: 256, maxObservations: 16384 });
const HASH = /^sha256:[a-f0-9]{64}$/;
const OID = /^[a-f0-9]{40}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const finite = value => typeof value === 'number' && Number.isFinite(value);
const requireValue = (condition, message) => { if (!condition) throw new ScientificContractError(message); };
const encoder = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
const unhex = value => Uint8Array.from(value.match(/../g), part => Number.parseInt(part, 16));
const join = values => { const result = new Uint8Array(values.reduce((sum, value) => sum + value.length, 0)); let offset = 0; for (const value of values) { result.set(value, offset); offset += value.length; } return result; };
function keys(value, allowed, label) { requireValue(plain(value), `${label} must be an object.`); for (const key of Object.keys(value)) requireValue(allowed.includes(key), `Unsupported ${label} field: ${key}.`); }
function text(value, label, max = 256) { requireValue(typeof value === 'string' && value.length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value), `${label} must be bounded text without control characters.`); return value; }
function identifier(value, label) { requireValue(typeof value === 'string' && ID.test(value), `${label} needs a valid identity.`); return value; }
function digest(value, label) { requireValue(typeof value === 'string' && HASH.test(value), `${label} needs a SHA-256 digest.`); return value; }
function path(value, label = 'Repository path') { text(value, label, 512); requireValue(!value.startsWith('/') && !value.includes('\\') && !value.includes(':') && !/[?*\[\]{}]/.test(value) && value.split('/').every(part => part && part !== '.' && part !== '..' && part.toLowerCase() !== '.git'), `${label} must be a canonical relative path without traversal or Git metadata.`); return value; }
function utf8(value, label) { requireValue(typeof value === 'string' && !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value), `${label} must contain valid UTF-8 text.`); return encoder.encode(value); }
function compareBytes(left, right) { const a = encoder.encode(left), b = encoder.encode(right); for (let i = 0; i < Math.min(a.length, b.length); i += 1) if (a[i] !== b[i]) return a[i] - b[i]; return a.length - b.length; }
export async function hashRepositoryBytes(value) { const bytes = typeof value === 'string' ? utf8(value, 'Artifact') : value; requireValue(bytes instanceof Uint8Array, 'Artifact bytes must be UTF-8 text or a Uint8Array.'); return `sha256:${hex(await crypto.subtle.digest('SHA-256', bytes))}`; }
export async function repositoryGitOid(type, value) { requireValue(['blob', 'tree', 'commit'].includes(type), 'Unsupported Git object type.'); const bytes = typeof value === 'string' ? utf8(value, 'Git object') : value; requireValue(bytes instanceof Uint8Array, 'Git object must contain bytes.'); return hex(await crypto.subtle.digest('SHA-1', join([encoder.encode(`${type} ${bytes.length}\0`), bytes]))); }

/** Canonical complete Git tree; only regular and executable UTF-8 files. */
export async function repositoryTreeIdentity(input) {
  requireValue(Array.isArray(input) && input.length > 0 && input.length <= REPOSITORY_LIMITS.maxFiles, 'A repository snapshot needs between 1 and 512 files.');
  const files = [], root = new Map(); let totalBytes = 0;
  for (const raw of input) {
    keys(raw, ['path', 'mode', 'content', 'blobOid', 'sha256', 'size'], 'source file');
    const name = path(raw.path), mode = raw.mode ?? '100644';
    requireValue(['100644', '100755'].includes(mode), 'Only regular or executable files are supported; symlinks and submodules are rejected.');
    const bytes = utf8(raw.content, `Source ${name}`); totalBytes += bytes.length;
    requireValue(bytes.length <= REPOSITORY_LIMITS.maxFileBytes && totalBytes <= REPOSITORY_LIMITS.maxSourceBytes, 'Repository source exceeds its bounded byte allowance.');
    const blobOid = await repositoryGitOid('blob', bytes), sha256 = await hashRepositoryBytes(bytes);
    for (const [key, expected] of Object.entries({ blobOid, sha256, size: bytes.length })) requireValue(raw[key] === undefined || raw[key] === expected, `Source ${name} ${key} does not match its bytes.`);
    const file = { path: name, mode, content: raw.content, blobOid, sha256, size: bytes.length };
    files.push(file);
    const segments = name.split('/'); let directory = root;
    for (const segment of segments.slice(0, -1)) { if (!directory.has(segment)) directory.set(segment, new Map()); requireValue(directory.get(segment) instanceof Map, 'Source contains a file/directory collision.'); directory = directory.get(segment); }
    const leaf = segments.at(-1); requireValue(!directory.has(leaf), 'Source paths must be unique and cannot collide with a directory.'); directory.set(leaf, file);
  }
  async function tree(directory) {
    const entries = [...directory.entries()].sort(([a, av], [b, bv]) => compareBytes(a + (av instanceof Map ? '/' : ''), b + (bv instanceof Map ? '/' : ''))), chunks = [];
    for (const [name, entry] of entries) { const directoryEntry = entry instanceof Map, oid = directoryEntry ? await tree(entry) : entry.blobOid; chunks.push(encoder.encode(`${directoryEntry ? '40000' : entry.mode} ${name}\0`), unhex(oid)); }
    return repositoryGitOid('tree', join(chunks));
  }
  files.sort((a, b) => compareBytes(a.path, b.path));
  const manifest = { schema: 'autoresearch.repository-content-manifest.v1', files: files.map(({ content, ...file }) => file) };
  return immutable({ files, treeOid: await tree(root), contentManifestDigest: await hashArtifact(manifest), totalBytes, manifest });
}

export async function createRepositorySnapshot(raw) {
  keys(raw, ['repositoryId', 'files', 'rawCommit', 'revision', 'treeOid', 'manifestDigest', 'providerManifest'], 'repository snapshot');
  const repositoryId = text(raw.repositoryId, 'Repository ID'), tree = await repositoryTreeIdentity(raw.files);
  requireValue(raw.treeOid === undefined || raw.treeOid === tree.treeOid, 'Repository tree OID does not match the complete source snapshot.');
  const rawCommit = raw.rawCommit ?? null; let revision = null;
  if (rawCommit !== null) {
    requireValue(utf8(rawCommit, 'Raw Git commit').length <= 262144 && rawCommit.startsWith(`tree ${tree.treeOid}\n`), 'Git commit must name the exact verified source tree.');
    revision = await repositoryGitOid('commit', rawCommit);
  }
  requireValue(raw.revision === undefined || raw.revision === null && revision === null || raw.revision === revision, 'Repository commit OID does not match its exact Git commit bytes.');
  let providerManifest = null, manifestDigest = tree.contentManifestDigest, manifestKind = 'verified-content';
  if (raw.providerManifest !== undefined) { providerManifest = JSON.parse(canonicalJson(raw.providerManifest)); manifestDigest = await hashArtifact(providerManifest); manifestKind = 'verified-provider-manifest'; requireValue(raw.manifestDigest === undefined || raw.manifestDigest === manifestDigest, 'Repository manifest digest does not match its canonical manifest.'); }
  else if (raw.manifestDigest !== undefined && raw.manifestDigest !== tree.contentManifestDigest) { manifestDigest = digest(raw.manifestDigest, 'Provider manifest'); manifestKind = 'provider-reference'; }
  return createArtifact(REPOSITORY_SNAPSHOT_SCHEMA, { repositoryId, revision, treeOid: tree.treeOid, manifestDigest, manifestKind, contentManifestDigest: tree.contentManifestDigest, providerManifest, rawCommit, files: tree.files, totalBytes: tree.totalBytes, commitVerified: revision !== null });
}

export async function verifyRepositorySnapshot(snapshot, { requireCommit = false, expectedSource = null } = {}) {
  keys(snapshot, ['schema', 'digest', 'repositoryId', 'revision', 'treeOid', 'manifestDigest', 'manifestKind', 'contentManifestDigest', 'providerManifest', 'rawCommit', 'files', 'totalBytes', 'commitVerified'], 'repository snapshot artifact');
  await verifyArtifact(snapshot, REPOSITORY_SNAPSHOT_SCHEMA);
  const recreated = await createRepositorySnapshot({ repositoryId: snapshot.repositoryId, files: snapshot.files, rawCommit: snapshot.rawCommit, revision: snapshot.revision, treeOid: snapshot.treeOid, manifestDigest: snapshot.manifestDigest, ...(snapshot.providerManifest === null ? {} : { providerManifest: snapshot.providerManifest }) });
  requireValue(recreated.digest === snapshot.digest, 'Repository snapshot contains inconsistent manifest or commit verification fields.');
  requireValue(!requireCommit || snapshot.commitVerified && OID.test(snapshot.revision), 'A verified immutable Git commit is required before repository execution.');
  if (expectedSource) for (const key of ['repositoryId', 'revision', 'treeOid', 'manifestDigest']) requireValue(expectedSource[key] === snapshot[key], `Snapshot ${key} differs from the caller-authorized Source acquisition.`);
  return true;
}

const AGGREGATIONS = ['mean', 'median', 'sum', 'max', 'p95', 'p99', 'ratio', 'rate'];
export async function createRepositoryProfile(raw) {
  keys(raw, ['schema', 'digest', 'id', 'version', 'runtime', 'entrypoint', 'harnessDigest', 'environmentDigest', 'metrics', 'checks', 'limits'], 'repository profile');
  requireValue(raw.schema === undefined || raw.schema === REPOSITORY_PROFILE_SCHEMA, 'Unsupported repository profile schema.');
  identifier(raw.id, 'Installed profile'); requireValue(Number.isSafeInteger(raw.version) && raw.version > 0, 'Profile version must be a positive integer.');
  text(raw.runtime, 'Runtime', 256); path(raw.entrypoint, 'Entrypoint'); digest(raw.harnessDigest, 'Harness'); digest(raw.environmentDigest, 'Environment');
  keys(raw.limits, ['timeoutMs', 'maxOutputBytes'], 'profile limits');
  requireValue(Number.isSafeInteger(raw.limits.timeoutMs) && raw.limits.timeoutMs >= 1 && raw.limits.timeoutMs <= 300000, 'Profile timeout must be between 1 and 300000 milliseconds.');
  requireValue(Number.isSafeInteger(raw.limits.maxOutputBytes) && raw.limits.maxOutputBytes >= 1 && raw.limits.maxOutputBytes <= 2097152, 'Profile output allowance must be between 1 byte and 2 MiB.');
  requireValue(Array.isArray(raw.metrics) && raw.metrics.length > 0 && raw.metrics.length <= 64, 'Profile must declare its installed metrics.');
  const metrics = raw.metrics.map(metric => {
    keys(metric, ['metric', 'unit', 'aggregation', 'sampleUnit', 'repetitionAggregation', 'scale'], 'profile metric');
    identifier(metric.metric, 'Metric'); requireValue(typeof metric.unit === 'string' && metric.unit.length <= 64, 'Metric unit must be explicit.'); text(metric.sampleUnit, 'Sample unit', 64);
    requireValue(AGGREGATIONS.includes(metric.aggregation), 'Unknown metric estimator.');
    const repetitionAggregation = metric.repetitionAggregation ?? 'median', scale = metric.scale ?? (metric.unit === 'percent' ? 100 : 1);
    requireValue(['mean', 'median', 'max'].includes(repetitionAggregation), 'Unknown repetition estimator.'); requireValue(finite(scale) && scale > 0, 'Ratio/rate scale must be positive.');
    return { metric: metric.metric, unit: metric.unit, aggregation: metric.aggregation, sampleUnit: metric.sampleUnit, repetitionAggregation, scale, missing: 'block', percentile: metric.aggregation.startsWith('p') ? 'nearest-rank' : null };
  });
  requireValue(new Set(metrics.map(metric => metric.metric)).size === metrics.length, 'Profile metric keys must be unique.');
  requireValue(Array.isArray(raw.checks) && raw.checks.length <= 64 && raw.checks.every(check => typeof check === 'string' && ID.test(check)), 'Profile checks must be named installed predicates.');
  requireValue(new Set(raw.checks).size === raw.checks.length, 'Profile check keys must be unique.');
  const artifact = await createArtifact(REPOSITORY_PROFILE_SCHEMA, { id: raw.id, version: raw.version, runtime: raw.runtime, entrypoint: raw.entrypoint, harnessDigest: raw.harnessDigest, environmentDigest: raw.environmentDigest, metrics, checks: [...raw.checks].sort(), limits: { ...raw.limits } });
  if (raw.digest !== undefined) requireValue(raw.digest === artifact.digest, 'Installed profile digest does not match its definitions.');
  return artifact;
}

export async function verifyRepositoryProfile(profile) {
  await verifyArtifact(profile, REPOSITORY_PROFILE_SCHEMA);
  // Reconstruct only input fields; the remaining metric fields are derived.
  const metrics = profile.metrics.map(({ missing, percentile, ...metric }) => metric);
  const recreated = await createRepositoryProfile({ ...profile, metrics });
  requireValue(recreated.digest === profile.digest, 'Profile estimator bindings are inconsistent.');
  return true;
}

/** Expected values are hashed server-side and never included in this manifest. */
export async function createRepositoryWorkload(raw) {
  keys(raw, ['id', 'version', 'fixtures'], 'repository workload'); identifier(raw.id, 'Workload');
  requireValue(Number.isSafeInteger(raw.version) && raw.version > 0, 'Workload version must be positive.');
  keys(raw.fixtures, ['exportName', 'development', 'holdout'], 'private repository fixtures');
  requireValue(typeof raw.fixtures.exportName === 'string' && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(raw.fixtures.exportName), 'Fixture exportName must name one JavaScript export.');
  const splits = {}, allIds = new Set();
  for (const split of ['development', 'holdout']) {
    const cases = raw.fixtures[split]; requireValue(Array.isArray(cases) && cases.length > 0 && cases.length <= REPOSITORY_LIMITS.maxCases, `The ${split} workload needs between 1 and 256 cases.`);
    for (const item of cases) {
      keys(item, ['id', 'args', 'expected'], 'private repository case'); identifier(item.id, 'Case');
      requireValue(!allIds.has(item.id), 'Development and holdout case identities must be unique.'); allIds.add(item.id);
      requireValue(Array.isArray(item.args) && Object.hasOwn(item, 'expected'), 'Each case needs explicit arguments and an expected result.');
      requireValue(encoder.encode(canonicalJson(item)).length <= 65536, 'A fixture case exceeds 64 KiB.');
    }
    splits[split] = { count: cases.length, ids: cases.map(item => item.id), digest: await hashArtifact(cases) };
  }
  requireValue(encoder.encode(canonicalJson(raw.fixtures)).length <= 262144, 'Private fixtures exceed 256 KiB.');
  return createArtifact(REPOSITORY_WORKLOAD_SCHEMA, { id: raw.id, version: raw.version, exportName: raw.fixtures.exportName, fixtureDigest: await hashArtifact(raw.fixtures), splits });
}

export async function verifyRepositoryWorkload(workload, fixtures) {
  keys(workload, ['schema', 'digest', 'id', 'version', 'exportName', 'fixtureDigest', 'splits'], 'workload manifest');
  await verifyArtifact(workload, REPOSITORY_WORKLOAD_SCHEMA); identifier(workload.id, 'Workload'); digest(workload.fixtureDigest, 'Private fixture');
  requireValue(Number.isSafeInteger(workload.version) && workload.version > 0, 'Workload version must be positive.');
  requireValue(typeof workload.exportName === 'string' && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(workload.exportName), 'Invalid workload export.');
  keys(workload.splits, ['development', 'holdout'], 'workload splits'); const allIds = new Set();
  for (const name of ['development', 'holdout']) { const split = workload.splits[name]; keys(split, ['count', 'ids', 'digest'], 'workload split'); digest(split.digest, 'Split'); requireValue(Number.isSafeInteger(split.count) && split.count > 0 && split.count <= REPOSITORY_LIMITS.maxCases && Array.isArray(split.ids) && split.ids.length === split.count, 'Workload split inventory is invalid.'); for (const id of split.ids) { identifier(id, 'Case'); requireValue(!allIds.has(id), 'Workload case IDs must be unique across splits.'); allIds.add(id); } }
  if (fixtures !== undefined) { const recreated = await createRepositoryWorkload({ id: workload.id, version: workload.version, fixtures }); requireValue(recreated.digest === workload.digest, 'Installed private fixtures differ from the pinned workload.'); }
  return true;
}

function globExpression(pattern) {
  requireValue(typeof pattern === 'string' && pattern.length > 0 && pattern.length <= 512 && !/[\[\]{}]/.test(pattern), 'Executable file scopes support only *, ** and ? glob syntax.');
  let expression = '^';
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index];
    if (char === '*' && pattern[index + 1] === '*') { index += 1; if (pattern[index + 1] === '/') { index += 1; expression += '(?:.*/)?'; } else expression += '.*'; }
    else if (char === '*') expression += '[^/]*';
    else if (char === '?') expression += '[^/]';
    else expression += /[\\^$+?.()|]/.test(char) ? `\\${char}` : char;
  }
  return new RegExp(expression + '$');
}
export function repositoryPathAllowed(file, plan) { path(file); return plan.allowedPaths.some(pattern => globExpression(pattern).test(file)) && !plan.protectedPaths.some(pattern => globExpression(pattern).test(file)); }
const sourceIdentity = source => ({ repositoryId: source.repositoryId, revision: source.revision, treeOid: source.treeOid, manifestDigest: source.manifestDigest, contentManifestDigest: source.contentManifestDigest, snapshotDigest: source.digest });
const sourceManifest = snapshot => snapshot.files.map(({ content, ...file }) => file);
const relativeEntrypoint = (root, entrypoint) => root === '.' ? entrypoint : `${root}/${entrypoint}`;
async function manifestTree(files) {
  requireValue(Array.isArray(files) && files.length > 0 && files.length <= REPOSITORY_LIMITS.maxFiles, 'Repository baseline manifest is invalid.');
  const root = new Map();
  for (const file of files) {
    keys(file, ['path', 'mode', 'blobOid', 'sha256', 'size'], 'manifest file'); path(file.path);
    requireValue(['100644', '100755'].includes(file.mode) && OID.test(file.blobOid) && HASH.test(file.sha256) && Number.isSafeInteger(file.size) && file.size >= 0 && file.size <= REPOSITORY_LIMITS.maxFileBytes, 'Repository file manifest is invalid.');
    const segments = file.path.split('/'); let directory = root;
    for (const segment of segments.slice(0, -1)) { if (!directory.has(segment)) directory.set(segment, new Map()); requireValue(directory.get(segment) instanceof Map, 'Manifest contains a file/directory collision.'); directory = directory.get(segment); }
    requireValue(!directory.has(segments.at(-1)), 'Manifest paths must be unique.'); directory.set(segments.at(-1), file);
  }
  async function tree(directory) {
    const entries = [...directory.entries()].sort(([a, av], [b, bv]) => compareBytes(a + (av instanceof Map ? '/' : ''), b + (bv instanceof Map ? '/' : ''))), chunks = [];
    for (const [name, entry] of entries) { const subdirectory = entry instanceof Map; chunks.push(encoder.encode(`${subdirectory ? '40000' : entry.mode} ${name}\0`), unhex(subdirectory ? await tree(entry) : entry.blobOid)); }
    return repositoryGitOid('tree', join(chunks));
  }
  return tree(root);
}

/** Accept profile/workload ONLY from an installed, authorized server adapter. */
export async function createRepositoryContract(definition, { source, profile, workload, requiredTests, version = 1, parentDigest = null, mutationDomainDigest = null } = {}) {
  requireValue(plain(definition), 'A repository definition is required.');
  const input = definition.optimization ? { ...definition, ...definition.optimization } : definition.optimizationContract ? { ...definition, ...definition.optimizationContract } : definition;
  await verifyRepositorySnapshot(source, { requireCommit: true }); await verifyRepositoryProfile(profile); await verifyRepositoryWorkload(workload);
  requireValue(Number.isSafeInteger(version) && version > 0 && (parentDigest === null || HASH.test(parentDigest)), 'Repository contract version or parent digest is invalid.');
  requireValue(mutationDomainDigest === null || HASH.test(mutationDomainDigest), 'Repository mutation domain digest is invalid.');
  let repository = normalizeRepositoryPlan(input.repository); requireValue(repository, 'A repository plan is required.');
  const planIssues = validateRepositoryPlan(repository); requireValue(planIssues.length === 0, planIssues.map(issue => issue.message).join(' '));
  repository.allowedPaths.forEach(globExpression); repository.protectedPaths.forEach(globExpression);
  const pins = { harnessDigest: profile.harnessDigest, environmentDigest: profile.environmentDigest, datasetDigest: workload.digest };
  for (const [key, expected] of Object.entries(pins)) requireValue(repository.evaluation[key] === null || repository.evaluation[key] === expected, `Repository ${key} differs from its installed evaluator or workload.`);
  repository = normalizeRepositoryPlan({ ...repository, evaluation: { ...repository.evaluation, ...pins } });
  requireValue(source.files.some(file => file.path === relativeEntrypoint(repository.root, profile.entrypoint)), 'The installed profile entrypoint is absent from the pinned source.');
  for (const command of repository.commands) requireValue(repository.root === '.' || command.cwd === repository.root || command.cwd.startsWith(`${repository.root}/`), 'Every command must run inside the pinned repository package root.');
  const existingLinks = normalizeSystemLinks(input.systemLinks);
  if (existingLinks.source) for (const key of ['repositoryId', 'revision', 'treeOid', 'manifestDigest']) requireValue(existingLinks.source[key] === undefined || existingLinks.source[key] === source[key], `Configured Source ${key} differs from the resolved snapshot.`);
  const systemLinks = systemLinksDigestInput({ ...existingLinks, source: { ...(existingLinks.source || {}), repositoryId: source.repositoryId, revision: source.revision, treeOid: source.treeOid, manifestDigest: source.manifestDigest } });
  requireValue(validateSystemLinks(systemLinks).length === 0, 'Repository system links are invalid.');
  if (recipeById(repository.recipeId)?.requiresPreview) requireValue(systemLinks.runway?.workspaceId && systemLinks.runway?.deploymentId, 'This recipe requires an exact isolated Runway deployment reference.');
  const search = normalizeSearchPolicy(input.search);
  const metricMap = new Map(profile.metrics.map(metric => [metric.metric, metric]));
  requireValue(Array.isArray(input.objectives) && input.objectives.length > 0 && input.objectives.length <= 16, 'Choose between 1 and 16 repository objectives.');
  const objectives = [];
  for (const [index, goal] of input.objectives.entries()) {
    requireValue(plain(goal), 'Every repository objective must be an object.'); identifier(goal.metric, 'Objective metric');
    const metric = metricMap.get(goal.metric); requireValue(metric, `No installed repository scorer measures ${goal.metric}.`);
    requireValue(goal.unit === undefined || goal.unit === metric.unit, `Objective ${goal.metric} has the wrong measurement unit.`);
    requireValue(['maximize', 'minimize'].includes(goal.direction) && (goal.target == null || finite(goal.target)), 'Objective direction or target is invalid.');
    objectives.push({ id: identifier(goal.id || goal.metric, 'Objective'), label: text(goal.label || goal.metric, 'Objective label', 160), metric: goal.metric, unit: metric.unit, direction: goal.direction, target: goal.target ?? null, rank: index + 1, priority: ['primary', 'secondary', 'tertiary', 'quaternary'][index] || `priority-${index + 1}`, measurement: { ...metric, scorerDigest: await hashArtifact({ profileDigest: profile.digest, ...metric }) } });
  }
  requireValue(new Set(objectives.map(goal => goal.metric)).size === objectives.length, 'Repository objective metric keys must be unique.');
  requireValue(Array.isArray(input.constraints) && input.constraints.length <= 32, 'Choose at most 32 repository constraints.');
  const constraints = [];
  for (const rule of input.constraints) {
    requireValue(plain(rule), 'Every repository constraint must be an object.'); identifier(rule.metric, 'Constraint metric');
    const boolean = profile.checks.includes(rule.metric), metric = metricMap.get(rule.metric);
    requireValue(['hard', 'soft'].includes(rule.severity) && ['==', '!=', '<', '>', '<=', '>='].includes(rule.operator), 'Repository constraint severity or comparison is invalid.');
    requireValue(boolean || metric || rule.severity === 'soft', `No installed repository predicate measures ${rule.metric}.`);
    requireValue(boolean ? typeof rule.value === 'boolean' && ['==', '!='].includes(rule.operator) : finite(rule.value), 'Repository constraint target type is invalid.');
    const unit = boolean ? '' : metric?.unit || rule.unit || '';
    requireValue(rule.unit === undefined || rule.unit === unit, `Constraint ${rule.metric} has the wrong unit.`);
    constraints.push({ id: identifier(rule.id || rule.metric, 'Constraint'), label: text(rule.label || rule.metric, 'Constraint label', 160), metric: rule.metric, operator: rule.operator, value: rule.value, unit, severity: rule.severity, measurement: boolean ? { kind: 'check', scorerDigest: await hashArtifact({ profileDigest: profile.digest, check: rule.metric }), missing: 'block' } : metric ? { ...metric, scorerDigest: await hashArtifact({ profileDigest: profile.digest, ...metric }) } : null });
  }
  requireValue(new Set(constraints.map(rule => rule.id)).size === constraints.length, 'Repository constraint identities must be unique.');
  const inventory = requiredTests ?? workload.splits.development.ids;
  requireValue(Array.isArray(inventory) && canonicalJson(inventory) === canonicalJson(workload.splits.development.ids), 'Required tests must exactly match the pinned development workload inventory.');
  const selectionStrategy = input.selectionStrategy || 'lexicographic'; requireValue(['single', 'lexicographic', 'pareto'].includes(selectionStrategy), 'Unknown repository selection policy.');
  return createArtifact(REPOSITORY_CONTRACT_SCHEMA, { version, parentDigest, mutationDomainDigest, source: sourceIdentity(source), baselineManifest: sourceManifest(source), repository, profile, workload, requiredTests: [...inventory], objectives, constraints, selectionStrategy, selectionPolicy: { id: selectionStrategy, version: 1, ties: 'exact-numeric', hardGuardrailsFirst: true }, systemLinks, systemLinksDigest: await hashArtifact(systemLinks), search, searchPolicyDigest: search ? await hashArtifact(search) : null, mutationScope: { kind: 'repository-files', candidateSchema: REPOSITORY_CANDIDATE_SCHEMA, allowedPaths: repository.allowedPaths, protectedPaths: repository.protectedPaths }, finalValidation: { split: 'holdout', independent: true, developmentMayNotSubstitute: true } });
}

export async function verifyRepositoryContract(contract) {
  keys(contract, ['schema', 'digest', 'version', 'parentDigest', 'mutationDomainDigest', 'source', 'baselineManifest', 'repository', 'profile', 'workload', 'requiredTests', 'objectives', 'constraints', 'selectionStrategy', 'selectionPolicy', 'systemLinks', 'systemLinksDigest', 'search', 'searchPolicyDigest', 'mutationScope', 'finalValidation'], 'repository contract');
  await verifyArtifact(contract, REPOSITORY_CONTRACT_SCHEMA); await verifyRepositoryProfile(contract.profile); await verifyRepositoryWorkload(contract.workload);
  keys(contract.source, ['repositoryId', 'revision', 'treeOid', 'manifestDigest', 'contentManifestDigest', 'snapshotDigest'], 'contract source');
  text(contract.source.repositoryId, 'Repository ID'); requireValue(OID.test(contract.source.revision) && OID.test(contract.source.treeOid), 'Repository contract needs full immutable Git identities.'); for (const key of ['manifestDigest', 'contentManifestDigest', 'snapshotDigest']) digest(contract.source[key], `Source ${key}`);
  requireValue(await manifestTree(contract.baselineManifest) === contract.source.treeOid && await hashArtifact({ schema: 'autoresearch.repository-content-manifest.v1', files: contract.baselineManifest }) === contract.source.contentManifestDigest, 'Repository baseline manifest differs from its pinned Source tree or content manifest.');
  requireValue(Number.isSafeInteger(contract.version) && contract.version > 0 && (contract.parentDigest === null || HASH.test(contract.parentDigest)), 'Invalid repository contract lineage.');
  requireValue(contract.mutationDomainDigest === null || HASH.test(contract.mutationDomainDigest), 'Repository mutation domain digest is invalid.');
  const plan = normalizeRepositoryPlan(contract.repository); requireValue(canonicalJson(plan) === canonicalJson(contract.repository) && validateRepositoryPlan(plan).length === 0, 'Repository plan must be valid and canonical.');
  requireValue(plan.evaluation.harnessDigest === contract.profile.harnessDigest && plan.evaluation.environmentDigest === contract.profile.environmentDigest && plan.evaluation.datasetDigest === contract.workload.digest, 'Repository scientific input pins changed.');
  requireValue(canonicalJson(contract.requiredTests) === canonicalJson(contract.workload.splits.development.ids), 'Required test inventory changed.');
  requireValue(contract.systemLinksDigest === await hashArtifact(systemLinksDigestInput(contract.systemLinks)), 'System link identity changed.');
  for (const key of ['repositoryId', 'revision', 'treeOid', 'manifestDigest']) requireValue(contract.systemLinks.source[key] === contract.source[key], 'Source pins and system links disagree.');
  const normalizedSearch = normalizeSearchPolicy(contract.search); requireValue(canonicalJson(normalizedSearch) === canonicalJson(contract.search) && contract.searchPolicyDigest === (normalizedSearch ? await hashArtifact(normalizedSearch) : null), 'Repository search policy identity changed.');
  requireValue(canonicalJson(contract.mutationScope) === canonicalJson({ kind: 'repository-files', candidateSchema: REPOSITORY_CANDIDATE_SCHEMA, allowedPaths: plan.allowedPaths, protectedPaths: plan.protectedPaths }), 'Repository mutation scope changed.');
  plan.allowedPaths.forEach(globExpression); plan.protectedPaths.forEach(globExpression);
  requireValue(['single', 'lexicographic', 'pareto'].includes(contract.selectionStrategy) && canonicalJson(contract.selectionPolicy) === canonicalJson({ id: contract.selectionStrategy, version: 1, ties: 'exact-numeric', hardGuardrailsFirst: true }), 'Repository selection semantics changed.');
  requireValue(canonicalJson(contract.finalValidation) === canonicalJson({ split: 'holdout', independent: true, developmentMayNotSubstitute: true }), 'Independent final validation is required.');
  requireValue(Array.isArray(contract.objectives) && contract.objectives.length > 0 && contract.objectives.length <= 16 && new Set(contract.objectives.map(goal => goal.metric)).size === contract.objectives.length, 'Repository objectives are invalid.');
  for (const [index, goal] of contract.objectives.entries()) {
    keys(goal, ['id', 'label', 'metric', 'unit', 'direction', 'target', 'rank', 'priority', 'measurement'], 'repository objective'); identifier(goal.id, 'Objective'); text(goal.label, 'Objective label', 160);
    const metric = contract.profile.metrics.find(item => item.metric === goal.metric); requireValue(metric && goal.unit === metric.unit && ['maximize', 'minimize'].includes(goal.direction) && (goal.target === null || finite(goal.target)) && goal.rank === index + 1 && goal.priority === (['primary', 'secondary', 'tertiary', 'quaternary'][index] || `priority-${index + 1}`), 'Repository objective binding is invalid.');
    requireValue(canonicalJson(goal.measurement) === canonicalJson({ ...metric, scorerDigest: await hashArtifact({ profileDigest: contract.profile.digest, ...metric }) }), 'Repository objective scorer changed.');
  }
  requireValue(Array.isArray(contract.constraints) && contract.constraints.length <= 32 && new Set(contract.constraints.map(rule => rule.id)).size === contract.constraints.length, 'Repository constraints are invalid.');
  for (const rule of contract.constraints) {
    keys(rule, ['id', 'label', 'metric', 'operator', 'value', 'unit', 'severity', 'measurement'], 'repository constraint'); identifier(rule.id, 'Constraint'); text(rule.label, 'Constraint label', 160); identifier(rule.metric, 'Constraint metric');
    const check = contract.profile.checks.includes(rule.metric), metric = contract.profile.metrics.find(item => item.metric === rule.metric);
    requireValue(['hard', 'soft'].includes(rule.severity) && ['==', '!=', '<', '>', '<=', '>='].includes(rule.operator) && (check || metric || rule.severity === 'soft'), 'Repository constraint binding is invalid.');
    requireValue(check ? typeof rule.value === 'boolean' && ['==', '!='].includes(rule.operator) && rule.unit === '' : finite(rule.value) && (!metric || rule.unit === metric.unit), 'Repository constraint target changed.');
    const binding = check ? { kind: 'check', scorerDigest: await hashArtifact({ profileDigest: contract.profile.digest, check: rule.metric }), missing: 'block' } : metric ? { ...metric, scorerDigest: await hashArtifact({ profileDigest: contract.profile.digest, ...metric }) } : null;
    requireValue(canonicalJson(rule.measurement) === canonicalJson(binding), 'Repository constraint scorer changed.');
  }
  return true;
}

function changedFiles(parentFiles, nextFiles) {
  const before = new Map(parentFiles.map(file => [file.path, file])), after = new Map(nextFiles.map(file => [file.path, file]));
  return [...new Set([...before.keys(), ...after.keys()])].sort(compareBytes).filter(name => before.get(name)?.blobOid !== after.get(name)?.blobOid || before.get(name)?.mode !== after.get(name)?.mode).map(name => ({ path: name, before: before.get(name) ? { mode: before.get(name).mode, blobOid: before.get(name).blobOid } : null, after: after.get(name) ? { mode: after.get(name).mode, blobOid: after.get(name).blobOid } : null }));
}

export async function createRepositoryCandidate({ contract, parent, snapshot, trialId = null, searchStep = null, hypothesis = 'Supplied repository candidate.' }) {
  await verifyRepositoryContract(contract); await verifyRepositorySnapshot(snapshot);
  requireValue(parent, 'A repository candidate must identify its exact parent snapshot or candidate.');
  const parentSnapshot = parent.schema === REPOSITORY_CANDIDATE_SCHEMA ? parent.snapshot : parent;
  if (parent.schema === REPOSITORY_CANDIDATE_SCHEMA) { await verifyRepositoryCandidate(parent, contract); }
  else { await verifyRepositorySnapshot(parentSnapshot, { requireCommit: true }); requireValue(parentSnapshot.digest === contract.source.snapshotDigest, 'The first repository parent must be the pinned Source snapshot.'); }
  requireValue(snapshot.repositoryId === contract.source.repositoryId, 'Candidate belongs to another repository.');
  const changes = changedFiles(parentSnapshot.files, snapshot.files);
  for (const change of changes) requireValue(repositoryPathAllowed(change.path, contract.repository), `Candidate changes protected or unallowed path ${change.path}.`);
  for (const change of changedFiles(contract.baselineManifest, snapshot.files)) requireValue(repositoryPathAllowed(change.path, contract.repository), `Candidate differs from its protected baseline at ${change.path}.`);
  requireValue(snapshot.files.some(file => file.path === relativeEntrypoint(contract.repository.root, contract.profile.entrypoint)), 'Candidate removed the installed profile entrypoint.');
  requireValue(trialId === null || ID.test(trialId), 'Candidate trial identity is invalid.'); text(hypothesis, 'Candidate hypothesis', 2000);
  requireValue(searchStep === null || plain(searchStep) && encoder.encode(canonicalJson(searchStep)).length <= 16384, 'Candidate search step must be bounded JSON.');
  if (searchStep?.method !== undefined) requireValue(searchStep.method === contract.search?.method, 'Candidate search method differs from its pinned policy.');
  if (searchStep !== null && contract.mutationDomainDigest !== null) requireValue(searchStep.domainDigest === contract.mutationDomainDigest, 'Candidate search step uses another mutation domain.');
  const parentIdentity = { digest: parent.digest, snapshotDigest: parentSnapshot.digest, treeOid: parentSnapshot.treeOid, files: sourceManifest(parentSnapshot) };
  return createArtifact(REPOSITORY_CANDIDATE_SCHEMA, { contractDigest: contract.digest, sourceDigest: contract.source.snapshotDigest, snapshot, parent: parentIdentity, parentDigest: parent.digest, changedPaths: changes.map(change => change.path), patch: changes, patchDigest: await hashArtifact(changes), trialId, hypothesis, searchStep: searchStep === null ? null : JSON.parse(canonicalJson(searchStep)), searchStepDigest: searchStep === null ? null : await hashArtifact(searchStep) });
}

export async function verifyRepositoryCandidate(candidate, contract, { parent = null } = {}) {
  keys(candidate, ['schema', 'digest', 'contractDigest', 'sourceDigest', 'snapshot', 'parent', 'parentDigest', 'changedPaths', 'patch', 'patchDigest', 'trialId', 'hypothesis', 'searchStep', 'searchStepDigest'], 'repository candidate');
  await verifyArtifact(candidate, REPOSITORY_CANDIDATE_SCHEMA); await verifyRepositoryContract(contract); await verifyRepositorySnapshot(candidate.snapshot);
  requireValue(candidate.contractDigest === contract.digest && candidate.sourceDigest === contract.source.snapshotDigest && candidate.snapshot.repositoryId === contract.source.repositoryId, 'Repository candidate belongs to another scientific contract or source.');
  keys(candidate.parent, ['digest', 'snapshotDigest', 'treeOid', 'files'], 'candidate parent'); digest(candidate.parent.digest, 'Parent candidate'); digest(candidate.parent.snapshotDigest, 'Parent snapshot'); requireValue(OID.test(candidate.parent.treeOid) && candidate.parentDigest === candidate.parent.digest, 'Candidate parent identity is invalid.');
  requireValue(Array.isArray(candidate.parent.files) && candidate.parent.files.length > 0 && candidate.parent.files.length <= REPOSITORY_LIMITS.maxFiles, 'Candidate parent manifest is invalid.');
  const paths = new Set(); for (const file of candidate.parent.files) { keys(file, ['path', 'mode', 'blobOid', 'sha256', 'size'], 'parent file'); path(file.path); requireValue(!paths.has(file.path) && ['100644', '100755'].includes(file.mode) && OID.test(file.blobOid) && HASH.test(file.sha256) && Number.isSafeInteger(file.size) && file.size >= 0, 'Candidate parent file manifest is invalid.'); paths.add(file.path); }
  if (parent) { const parentSnapshot = parent.schema === REPOSITORY_CANDIDATE_SCHEMA ? parent.snapshot : parent; await verifyRepositorySnapshot(parentSnapshot); requireValue(candidate.parent.digest === parent.digest && candidate.parent.snapshotDigest === parentSnapshot.digest && candidate.parent.treeOid === parentSnapshot.treeOid && canonicalJson(candidate.parent.files) === canonicalJson(sourceManifest(parentSnapshot)), 'Candidate parent differs from the admitted ancestry.'); }
  const patch = changedFiles(candidate.parent.files, candidate.snapshot.files);
  requireValue(canonicalJson(candidate.patch) === canonicalJson(patch) && candidate.patchDigest === await hashArtifact(patch) && canonicalJson(candidate.changedPaths) === canonicalJson(patch.map(item => item.path)), 'Candidate patch does not match its before/after manifests.');
  for (const change of patch) requireValue(repositoryPathAllowed(change.path, contract.repository), `Candidate changes protected or unallowed path ${change.path}.`);
  for (const change of changedFiles(contract.baselineManifest, candidate.snapshot.files)) requireValue(repositoryPathAllowed(change.path, contract.repository), `Candidate differs from its protected baseline at ${change.path}.`);
  requireValue(candidate.snapshot.files.some(file => file.path === relativeEntrypoint(contract.repository.root, contract.profile.entrypoint)), 'Candidate removed the installed profile entrypoint.');
  requireValue(candidate.trialId === null || ID.test(candidate.trialId), 'Candidate trial identity is invalid.'); text(candidate.hypothesis, 'Candidate hypothesis', 2000);
  requireValue(candidate.searchStep === null || plain(candidate.searchStep) && encoder.encode(canonicalJson(candidate.searchStep)).length <= 16384, 'Invalid candidate search step.');
  requireValue(candidate.searchStepDigest === (candidate.searchStep === null ? null : await hashArtifact(candidate.searchStep)), 'Candidate search step digest changed.');
  if (candidate.searchStep?.method !== undefined) requireValue(candidate.searchStep.method === contract.search?.method, 'Candidate search method differs from its pinned policy.');
  if (candidate.searchStep !== null && contract.mutationDomainDigest !== null) requireValue(candidate.searchStep.domainDigest === contract.mutationDomainDigest, 'Candidate search step uses another mutation domain.');
  return true;
}

const median = values => { const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2); return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2; };
export function aggregateRepositorySamples(values, aggregation) {
  requireValue(Array.isArray(values) && values.length > 0 && values.every(finite), 'A metric needs complete finite raw samples.');
  if (aggregation === 'mean') return values.reduce((sum, value) => sum + value, 0) / values.length;
  if (aggregation === 'median') return median(values);
  if (aggregation === 'sum') return values.reduce((sum, value) => sum + value, 0);
  if (aggregation === 'max') return Math.max(...values);
  if (aggregation === 'p95' || aggregation === 'p99') { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.ceil(sorted.length * (aggregation === 'p95' ? .95 : .99)) - 1]; }
  throw new ScientificContractError('Sample aggregation must be mean, median, sum, max, p95 or p99.');
}

export async function createRepositoryCommandReceipt(raw, contract) {
  keys(raw, ['schema', 'digest', 'id', 'argv', 'cwd', 'repeat', 'warmup', 'exitCode', 'stdoutDigest', 'stderrDigest', 'startedAt', 'finishedAt', 'durationMs', 'status', 'reason'], 'command receipt');
  requireValue(raw.schema === undefined || raw.schema === REPOSITORY_COMMAND_SCHEMA, 'Unsupported repository command schema.');
  const command = contract.repository.commands.find(item => item.id === raw.id); requireValue(command && canonicalJson(command.argv) === canonicalJson(raw.argv) && command.cwd === raw.cwd, 'Command receipt differs from its pinned argv or directory.');
  requireValue(typeof raw.warmup === 'boolean' && Number.isSafeInteger(raw.repeat) && raw.repeat >= 0 && raw.repeat < (raw.warmup ? contract.repository.evaluation.warmupRuns : contract.repository.evaluation.repetitions), 'Command receipt repetition is outside the pinned evaluation.');
  const status = raw.status ?? 'executed', reason = raw.reason ?? null;
  requireValue(['executed', 'skipped'].includes(status) && (status === 'executed' ? Number.isSafeInteger(raw.exitCode) : raw.exitCode === null && typeof reason === 'string' && reason.length > 0), 'Command exit or skipped execution reason is invalid.');
  requireValue(reason === null || typeof reason === 'string' && reason.length <= 1000 && !/[\u0000-\u001f\u007f]/.test(reason), 'Command reason must be bounded text.');
  for (const name of ['startedAt', 'finishedAt', 'durationMs']) requireValue(finite(raw[name]) && raw[name] >= 0, 'Command timing must be nonnegative and finite.');
  requireValue(raw.finishedAt >= raw.startedAt && Math.abs(raw.durationMs - (raw.finishedAt - raw.startedAt)) <= 5 && raw.durationMs <= contract.profile.limits.timeoutMs + 5, 'Command timing differs from its receipt or profile allowance.');
  digest(raw.stdoutDigest, 'Command stdout'); digest(raw.stderrDigest, 'Command stderr');
  const artifact = await createArtifact(REPOSITORY_COMMAND_SCHEMA, { id: raw.id, argv: [...raw.argv], cwd: raw.cwd, repeat: raw.repeat, warmup: raw.warmup, status, reason, exitCode: raw.exitCode, stdoutDigest: raw.stdoutDigest, stderrDigest: raw.stderrDigest, startedAt: raw.startedAt, finishedAt: raw.finishedAt, durationMs: raw.durationMs });
  requireValue(raw.digest === undefined || raw.digest === artifact.digest, 'Command receipt digest does not match its contents.');
  return artifact;
}

function normalizeInventory(raw, contract, split) {
  requireValue(Array.isArray(raw) && raw.length <= REPOSITORY_LIMITS.maxCases * 30, 'Repository inventory exceeds its bounded allowance.');
  const ids = new Set(contract.workload.splits[split].ids), seen = new Set(), inventory = [];
  for (const item of raw) {
    keys(item, ['id', 'repeat', 'status'], 'test inventory observation');
    requireValue(ids.has(item.id), 'Observed test is outside the pinned split inventory.');
    requireValue(Number.isSafeInteger(item.repeat) && item.repeat >= 0 && item.repeat < contract.repository.evaluation.repetitions, 'Inventory repetition is outside the pinned evaluation.');
    requireValue(['passed', 'failed', 'skipped', 'missing'].includes(item.status), 'Test result status is invalid.');
    const key = `${item.repeat}:${item.id}`; requireValue(!seen.has(key), 'A test result was reported more than once in one repetition.'); seen.add(key);
    inventory.push({ id: item.id, repeat: item.repeat, status: item.status });
  }
  inventory.sort((a, b) => a.repeat - b.repeat || compareBytes(a.id, b.id));
  return { inventory, complete: inventory.length === ids.size * contract.repository.evaluation.repetitions, allPassed: inventory.length === ids.size * contract.repository.evaluation.repetitions && inventory.every(item => item.status === 'passed') };
}

function normalizeObservation(raw, contract) {
  keys(raw, ['metric', 'unit', 'sampleUnit', 'repeat', 'warmup', 'samples', 'numerator', 'denominator', 'accounting'], 'repository observation');
  const binding = contract.profile.metrics.find(item => item.metric === raw.metric); requireValue(binding && raw.unit === binding.unit && raw.sampleUnit === binding.sampleUnit, 'Observation metric, unit or sample unit differs from its installed scorer.');
  requireValue(typeof raw.warmup === 'boolean' && Number.isSafeInteger(raw.repeat) && raw.repeat >= 0 && raw.repeat < (raw.warmup ? contract.repository.evaluation.warmupRuns : contract.repository.evaluation.repetitions), 'Observation repetition is outside its pinned evaluation.');
  const observation = { metric: raw.metric, unit: raw.unit, sampleUnit: raw.sampleUnit, repeat: raw.repeat, warmup: raw.warmup };
  if (binding.aggregation === 'ratio' || binding.aggregation === 'rate') {
    requireValue(raw.samples === undefined && finite(raw.numerator) && raw.numerator >= 0 && finite(raw.denominator) && raw.denominator > 0 && (binding.unit !== 'percent' || raw.numerator <= raw.denominator), 'Ratio and rate metrics need valid complete counters and a positive denominator.');
    observation.numerator = raw.numerator; observation.denominator = raw.denominator;
  } else {
    requireValue(raw.numerator === undefined && raw.denominator === undefined && Array.isArray(raw.samples) && raw.samples.length > 0 && raw.samples.length <= REPOSITORY_LIMITS.maxObservations, 'Sample metric requires bounded raw samples.');
    const seen = new Set(); observation.samples = raw.samples.map(sample => {
      keys(sample, ['id', 'value', 'status'], 'repository sample'); identifier(sample.id, 'Sample');
      requireValue(!seen.has(sample.id) && finite(sample.value) && sample.value >= 0 && ['ok', 'failed', 'timeout'].includes(sample.status), 'Samples must be unique, nonnegative, finite, and include their outcome.'); seen.add(sample.id);
      return { id: sample.id, value: sample.value, status: sample.status };
    });
  }
  if (raw.accounting !== undefined) {
    keys(raw.accounting, ['attempted', 'completed', 'failed', 'timedOut', 'durationMs'], 'request accounting');
    requireValue(['attempted', 'completed', 'failed', 'timedOut'].every(key => Number.isSafeInteger(raw.accounting[key]) && raw.accounting[key] >= 0) && raw.accounting.attempted > 0 && raw.accounting.completed + raw.accounting.failed + raw.accounting.timedOut === raw.accounting.attempted && finite(raw.accounting.durationMs) && raw.accounting.durationMs > 0, 'Request accounting is incomplete or inconsistent.');
    if (observation.samples) requireValue(observation.samples.length === raw.accounting.attempted && observation.samples.filter(sample => sample.status === 'ok').length === raw.accounting.completed && observation.samples.filter(sample => sample.status === 'failed').length === raw.accounting.failed && observation.samples.filter(sample => sample.status === 'timeout').length === raw.accounting.timedOut, 'Failed or timed-out requests may not be dropped from latency samples.');
    if (raw.metric === 'request_error_rate') requireValue(raw.numerator === raw.accounting.failed + raw.accounting.timedOut && raw.denominator === raw.accounting.attempted, 'Error-rate counters differ from attempted request accounting.');
    if (raw.metric === 'throughput_rps') requireValue(raw.numerator === raw.accounting.completed && raw.denominator === raw.accounting.durationMs / 1000, 'Throughput counters differ from completed requests and measured seconds.');
    observation.accounting = { ...raw.accounting };
  }
  requireValue(binding.sampleUnit !== 'request' || observation.accounting, 'Request metrics require attempted/completed/failed/timeout accounting.');
  return observation;
}

function compare(actual, operator, expected) { return operator === '==' ? actual === expected : operator === '!=' ? actual !== expected : operator === '<' ? actual < expected : operator === '>' ? actual > expected : operator === '<=' ? actual <= expected : actual >= expected; }
function normalizeUsage(raw) {
  keys(raw, ['chargedUsd', 'final', 'wallMs', 'receiptId', 'billingStatus'], 'repository usage');
  requireValue(raw.chargedUsd === null || finite(raw.chargedUsd) && raw.chargedUsd >= 0, 'Repository charge must be nonnegative or explicitly unknown.');
  requireValue(typeof raw.final === 'boolean' && finite(raw.wallMs) && raw.wallMs >= 0, 'Repository usage needs explicit finality and wall time.');
  const receiptId = raw.receiptId ?? null, billingStatus = raw.billingStatus ?? (raw.chargedUsd === null ? 'unreconciled' : 'reported');
  requireValue(receiptId === null || ID.test(receiptId), 'Usage receipt identity is invalid.'); requireValue(['unreconciled', 'reported', 'not-metered'].includes(billingStatus), 'Unknown usage billing status.');
  requireValue(!(raw.chargedUsd === null && raw.final), 'Unknown charges cannot be declared finally reconciled.');
  return { chargedUsd: raw.chargedUsd, final: raw.final, wallMs: raw.wallMs, receiptId, billingStatus };
}

/** Metrics are recomputed from host observations. Supplied aggregate scores are rejected. */
export async function createRepositoryEvidence(raw) {
  keys(raw, ['contract', 'candidate', 'assignmentId', 'split', 'commandReceipts', 'observations', 'checks', 'inventory', 'usage'], 'repository evidence input');
  const { contract, candidate } = raw; await verifyRepositoryContract(contract); await verifyRepositoryCandidate(candidate, contract);
  const split = raw.split ?? 'development'; requireValue(['development', 'holdout'].includes(split), 'Repository evidence must identify its development or independent holdout split.'); identifier(raw.assignmentId, 'Assignment');
  const reasons = [], repetitionCount = contract.repository.evaluation.repetitions;
  requireValue(Array.isArray(raw.commandReceipts) && raw.commandReceipts.length <= 320, 'Repository command receipts exceed their bounded allowance.');
  const commandReceipts = [], commandKeys = new Set();
  for (const item of raw.commandReceipts) { const receipt = await createRepositoryCommandReceipt(item, contract), key = `${receipt.warmup}:${receipt.repeat}:${receipt.id}`; requireValue(!commandKeys.has(key), 'A repository command was reported more than once.'); commandKeys.add(key); commandReceipts.push(receipt); }
  for (const [warmup, count] of [[true, contract.repository.evaluation.warmupRuns], [false, repetitionCount]]) for (let repeat = 0; repeat < count; repeat += 1) for (const command of contract.repository.commands) if (!commandKeys.has(`${warmup}:${repeat}:${command.id}`)) reasons.push(`Missing ${warmup ? 'warmup ' : ''}${command.id} command receipt for repetition ${repeat + 1}.`);
  commandReceipts.sort((a, b) => Number(b.warmup) - Number(a.warmup) || a.repeat - b.repeat || compareBytes(a.id, b.id));
  const observedInventory = normalizeInventory(raw.inventory, contract, split), inventory = observedInventory.inventory;
  if (!observedInventory.complete) reasons.push('Required test inventory is incomplete.');
  requireValue(Array.isArray(raw.observations) && raw.observations.length <= 2560, 'Repository observations exceed their bounded allowance.');
  const observations = [], seen = new Set(); let sampleCount = 0;
  for (const item of raw.observations) {
    const observation = normalizeObservation(item, contract), key = `${observation.warmup}:${observation.repeat}:${observation.metric}`;
    requireValue(!seen.has(key), 'A metric was observed more than once in one repetition.'); seen.add(key); sampleCount += observation.samples?.length || 1; requireValue(sampleCount <= REPOSITORY_LIMITS.maxObservations, 'Repository raw sample allowance exceeded.');
    if (!observation.warmup && ['test_failures', 'component_failures'].includes(observation.metric)) {
      const expected = new Map(inventory.filter(item => item.repeat === observation.repeat).map(item => [item.id, item.status === 'passed' ? 0 : 1]));
      requireValue(observation.samples?.length === contract.workload.splits[split].count && expected.size === contract.workload.splits[split].count && observation.samples.every(sample => expected.has(sample.id) && sample.value === expected.get(sample.id) && sample.status === (sample.value === 0 ? 'ok' : 'failed')), 'Failure measurements must account for every required test outcome.');
    }
    if (!observation.warmup && observation.metric === 'flake_rate') {
      requireValue(observedInventory.complete, 'Flake rate requires complete repeated inventory.');
      const varied = contract.workload.splits[split].ids.filter(id => new Set(inventory.filter(item => item.id === id).map(item => item.status)).size > 1).length;
      requireValue(observation.numerator === varied && observation.denominator === contract.workload.splits[split].count, 'Flake rate counters differ from the repeated test outcomes.');
    }
    observations.push(observation);
  }
  observations.sort((a, b) => Number(b.warmup) - Number(a.warmup) || a.repeat - b.repeat || compareBytes(a.metric, b.metric));
  const metrics = {}, perRepetition = {};
  const requiredMetrics = new Set([...contract.objectives.map(goal => goal.metric), ...contract.constraints.filter(rule => rule.measurement && rule.measurement.kind !== 'check').map(rule => rule.metric)]);
  for (const binding of contract.profile.metrics) {
    const rows = observations.filter(item => !item.warmup && item.metric === binding.metric);
    if (rows.length !== repetitionCount) { if (requiredMetrics.has(binding.metric)) reasons.push(`Missing fresh measurements for ${binding.metric}.`); continue; }
    const values = rows.sort((a, b) => a.repeat - b.repeat).map(row => ['ratio', 'rate'].includes(binding.aggregation) ? binding.scale * row.numerator / row.denominator : aggregateRepositorySamples(row.samples.map(sample => sample.value), binding.aggregation));
    requireValue(values.every(finite), 'Computed measurements overflowed a finite number.');
    const value = aggregateRepositorySamples(values, binding.repetitionAggregation); requireValue(finite(value), 'Computed aggregate is not finite.');
    metrics[binding.metric] = value; perRepetition[binding.metric] = values;
  }
  requireValue(plain(raw.checks), 'Repository checks must be an object.');
  for (const [key, value] of Object.entries(raw.checks)) requireValue(contract.profile.checks.includes(key) && typeof value === 'boolean', 'An uninstalled or non-boolean repository check was supplied.');
  const builds = commandReceipts.filter(item => item.id === 'build'), tests = commandReceipts.filter(item => item.id === 'test'), evaluations = commandReceipts.filter(item => item.id === 'evaluate'), buildExpected = repetitionCount + contract.repository.evaluation.warmupRuns;
  const testsExecuted = tests.length === buildExpected && tests.every(item => item.status === 'executed');
  const testsPassed = testsExecuted && observedInventory.allPassed && tests.every(item => item.exitCode === 0);
  const derived = { build_passed: builds.length === buildExpected && builds.every(item => item.status === 'executed' && item.exitCode === 0), required_tests_passed: testsPassed, test_inventory_preserved: observedInventory.complete, mutation_scope_preserved: true, response_equivalence: testsPassed };
  const checks = { ...raw.checks };
  for (const [key, value] of Object.entries(derived)) if (contract.profile.checks.includes(key)) { requireValue(checks[key] === undefined || checks[key] === value, `Check ${key} contradicts the independently validated evidence.`); checks[key] = value; }
  if (!derived.build_passed) reasons.push('The declared build did not complete successfully for every evaluation repetition.');
  if (!testsExecuted) reasons.push('Required test execution was skipped or lacks an execution receipt.');
  if (evaluations.length !== buildExpected || evaluations.some(item => item.status !== 'executed' || item.exitCode !== 0)) reasons.push('The independent evaluation command did not complete successfully.');
  const values = { ...metrics, ...checks }, constraintResults = contract.constraints.map(rule => {
    const measured = Object.hasOwn(values, rule.metric), passed = measured && compare(values[rule.metric], rule.operator, rule.value);
    if (rule.severity === 'hard' && !passed) reasons.push(`${measured ? 'Failed' : 'Missing'} hard constraint ${rule.id}.`);
    return { id: rule.id, metric: rule.metric, severity: rule.severity, measured, value: measured ? values[rule.metric] : null, passed };
  });
  const usage = normalizeUsage(raw.usage);
  return createArtifact(REPOSITORY_EVIDENCE_SCHEMA, { assignmentId: raw.assignmentId, contractDigest: contract.digest, candidateDigest: candidate.digest, sourceDigest: contract.source.snapshotDigest, treeOid: candidate.snapshot.treeOid, patchDigest: candidate.patchDigest, searchPolicyDigest: contract.searchPolicyDigest, searchStepDigest: candidate.searchStepDigest, mutationDomainDigest: contract.mutationDomainDigest, systemLinksDigest: contract.systemLinksDigest, environmentDigest: contract.profile.environmentDigest, harnessDigest: contract.profile.harnessDigest, workloadDigest: contract.workload.digest, splitDigest: contract.workload.splits[split].digest, split, commandReceipts, observations, inventory, metrics, perRepetition, checks, constraints: constraintResults, eligible: reasons.length === 0, reasons: [...new Set(reasons)], usage, statisticalInterpretation: { repeatedRuns: repetitionCount, sampleIndependenceClaim: false, confidenceInterval: null, percentileEstimator: 'nearest-rank', repetitionAggregation: 'per-metric-pinned' } });
}

export async function verifyRepositoryEvidence(evidence, { contract, candidate, assignmentId = null, split = null } = {}) {
  keys(evidence, ['schema', 'digest', 'assignmentId', 'contractDigest', 'candidateDigest', 'sourceDigest', 'treeOid', 'patchDigest', 'searchPolicyDigest', 'searchStepDigest', 'mutationDomainDigest', 'systemLinksDigest', 'environmentDigest', 'harnessDigest', 'workloadDigest', 'splitDigest', 'split', 'commandReceipts', 'observations', 'inventory', 'metrics', 'perRepetition', 'checks', 'constraints', 'eligible', 'reasons', 'usage', 'statisticalInterpretation'], 'repository evidence artifact');
  await verifyArtifact(evidence, REPOSITORY_EVIDENCE_SCHEMA);
  requireValue(assignmentId === null || evidence.assignmentId === assignmentId, 'Repository evidence belongs to another assignment.'); requireValue(split === null || evidence.split === split, 'Repository evidence belongs to another evaluation split.');
  const recreated = await createRepositoryEvidence({ contract, candidate, assignmentId: evidence.assignmentId, split: evidence.split, commandReceipts: evidence.commandReceipts, observations: evidence.observations, checks: evidence.checks, inventory: evidence.inventory, usage: evidence.usage });
  requireValue(recreated.digest === evidence.digest, 'Repository measurements, eligibility or evidence bindings differ from their raw artifacts.');
  return true;
}
