import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  SYSTEM_LINKS_SCHEMA, SYSTEM_LINK_ORIGINS, emptySystemLinks, normalizeSystemLinks,
  validateSystemLinks, hasSystemLinks, systemLinksDigestInput, systemLinkUrl, systemLinkLabel,
} from '../src/system-links.js';

const tests = [];
const test = (name, run) => tests.push({ name, run });
const clone = value => JSON.parse(JSON.stringify(value));
const git = 'a'.repeat(40);
const tree = 'b'.repeat(40);
const digest = `sha256:${'c'.repeat(64)}`;
const fixture = () => ({
  schema: SYSTEM_LINKS_SCHEMA,
  kanbanger: { workspaceId: 'imported:workspace-1', projectId: 'project-1', workspaceSlug: 'my-team', key: 'SEARCH', name: 'Improve retrieval' },
  source: { repositoryId: 'repo-1', repositoryName: 'owner/repository', revision: git, treeOid: tree, manifestDigest: digest },
  runway: { workspaceId: 'workspace-1', planId: 'plan-1', planRevision: digest, environment: 'staging' },
});
const identityHash = links => createHash('sha256').update(JSON.stringify(systemLinksDigestInput(links))).digest('hex');
const hasError = (value, field, code) => validateSystemLinks(value).some(error => error.field === `systemLinks.${field}` && (!code || error.code === code));

test('legacy omitted and empty context remain empty', () => {
  for (const input of [undefined, null, {}, { kanbanger: {}, source: { repositoryId: ' ' }, runway: null }]) {
    assert.deepEqual(normalizeSystemLinks(input), emptySystemLinks());
    assert.deepEqual(validateSystemLinks(input), []);
    assert.equal(hasSystemLinks(input), false);
    assert.deepEqual(systemLinksDigestInput(input), emptySystemLinks());
  }
  assert.notEqual(emptySystemLinks(), emptySystemLinks());
});

test('normalization detaches, canonicalizes and freezes every provider record', () => {
  const raw = fixture();
  raw.source.revision = ` ${git.toUpperCase()} `;
  raw.source.manifestDigest = digest.toUpperCase();
  raw.kanbanger.name = '  Improve retrieval  ';
  const pinned = normalizeSystemLinks(raw);
  assert.equal(pinned.source.revision, git);
  assert.equal(pinned.source.manifestDigest, digest);
  assert.equal(pinned.kanbanger.name, 'Improve retrieval');
  assert.ok(Object.isFrozen(pinned));
  assert.ok(Object.values(pinned).filter(value => value && typeof value === 'object').every(Object.isFrozen));
  raw.source.revision = 'd'.repeat(40);
  assert.equal(pinned.source.revision, git);
  assert.throws(() => { pinned.runway.environment = 'production'; }, TypeError);
  assert.deepEqual(normalizeSystemLinks(pinned), pinned);
});

test('partial drafts survive normalization and cannot produce a scientific identity', () => {
  const partial = { source: { repositoryId: 'repo-1' } };
  assert.equal(normalizeSystemLinks(partial).source.repositoryId, 'repo-1');
  assert.equal(hasSystemLinks(partial), true);
  assert.equal(hasError(partial, 'source.revision', 'required'), true);
  assert.throws(() => systemLinksDigestInput(partial), /full 40-character/);
  assert.equal(hasError({ source: { revision: git } }, 'source.repositoryId'), true);
  assert.equal(hasError({ kanbanger: { projectId: 'project-1' } }, 'kanbanger.workspaceId'), true);
  assert.equal(hasError({ kanbanger: { workspaceId: 'workspace-1' } }, 'kanbanger.projectId'), true);
});

test('opaque provider IDs preserve imported IDs but reject ambiguous path segments', () => {
  assert.deepEqual(validateSystemLinks(fixture()), []);
  for (const value of ['owner/repository', 'with space', 'a\\b', '.', '..', 'a\nvalue']) {
    assert.equal(validateSystemLinks({ source: { repositoryId: value, revision: git } }).length > 0, true, value);
  }
  assert.equal(hasError({ source: { repositoryId: 17, revision: git } }, 'source.repositoryId', 'type'), true);
  assert.throws(() => normalizeSystemLinks({ source: { repositoryId: 'a'.repeat(257), revision: git } }), /at most 256/);
});

test('source commits, Git trees and manifest digests have distinct formats', () => {
  for (const revision of ['main', 'abc123', 'a'.repeat(64), `sha256:${'a'.repeat(64)}`, 'g'.repeat(40)]) {
    assert.equal(hasError({ source: { repositoryId: 'repo-1', revision } }, 'source.revision', 'git-oid'), true, revision);
  }
  assert.equal(hasError({ source: { repositoryId: 'repo-1', revision: git, treeOid: digest } }, 'source.treeOid'), true);
  for (const manifestDigest of [tree, 'c'.repeat(64), `sha256:${tree}`]) {
    assert.equal(hasError({ source: { repositoryId: 'repo-1', revision: git, manifestDigest } }, 'source.manifestDigest'), true);
  }
});

test('Runway references require a workspace and complete plan pin or deployment', () => {
  assert.deepEqual(validateSystemLinks({ runway: { workspaceId: 'workspace-1', deploymentId: 'deployment-1' } }), []);
  assert.deepEqual(validateSystemLinks({ runway: fixture().runway }), []);
  assert.equal(hasError({ runway: { deploymentId: 'deployment-1' } }, 'runway.workspaceId'), true);
  assert.equal(hasError({ runway: { workspaceId: 'workspace-1' } }, 'runway.planId'), true);
  assert.equal(hasError({ runway: { workspaceId: 'workspace-1', planId: 'plan-1', deploymentId: 'deployment-1' } }, 'runway.planRevision'), true);
  assert.equal(hasError({ runway: { workspaceId: 'workspace-1', planRevision: digest } }, 'runway.planId'), true);
  assert.equal(hasError({ runway: { workspaceId: 'workspace-1', planId: 'plan-1', planRevision: 2 } }, 'runway.planRevision', 'type'), true);
  assert.equal(hasError({ runway: { workspaceId: 'workspace-1', planId: 'plan-1', planRevision: git } }, 'runway.planRevision', 'digest'), true);
});

test('invalid structure and unrecognized schemas cannot silently become empty links', () => {
  for (const value of [[], 'repository', 5, { schema: 'autoresearch.system-links.v2' }, { source: [] }, { source: new Date() }]) {
    assert.ok(validateSystemLinks(value).length);
    assert.throws(() => normalizeSystemLinks(value), { name: 'SystemLinksValidationError' });
  }
});

test('credentials, fake verification and unknown fields never survive a pin', () => {
  for (const field of ['apiKey', 'authorization', 'token', 'verified', 'live', 'connected']) {
    const raw = fixture(); raw.source[field] = 'sensitive-value';
    const errors = validateSystemLinks(raw);
    assert.ok(errors.some(error => error.code === 'unsupported-field'));
    assert.equal(JSON.stringify(errors).includes('sensitive-value'), false);
    assert.throws(() => normalizeSystemLinks(raw));
    assert.throws(() => systemLinksDigestInput(raw));
  }
  assert.throws(() => normalizeSystemLinks(JSON.parse('{"__proto__":{"polluted":true}}')));
  assert.throws(() => normalizeSystemLinks({ source: { repositoryId: { token: 'secret' } } }));
});

test('identity is insensitive to labels and URL metadata but binds each provider pin', () => {
  const raw = fixture();
  const renamed = clone(raw);
  renamed.kanbanger.name = 'A new name';
  renamed.kanbanger.key = 'NEW';
  renamed.kanbanger.workspaceSlug = 'renamed-workspace';
  renamed.source.repositoryName = 'owner/new-name';
  renamed.source.url = `${SYSTEM_LINK_ORIGINS.source}/?view=runtime&tab=repositories&id=repo-1`;
  renamed.runway.url = `${SYSTEM_LINK_ORIGINS.runway}/`;
  assert.equal(identityHash(renamed), identityHash(raw));
  for (const [provider, field, value] of [
    ['kanbanger', 'workspaceId', 'another-workspace'], ['kanbanger', 'projectId', 'another-project'],
    ['source', 'repositoryId', 'another-repository'], ['source', 'revision', 'd'.repeat(40)],
    ['source', 'treeOid', 'e'.repeat(40)], ['source', 'manifestDigest', `sha256:${'f'.repeat(64)}`],
    ['runway', 'workspaceId', 'another-workspace'], ['runway', 'planId', 'another-plan'],
    ['runway', 'planRevision', `sha256:${'0'.repeat(64)}`], ['runway', 'environment', 'production'],
    ['runway', 'deploymentId', 'another-deployment'],
  ]) {
    const changed = clone(raw); changed[provider][field] = value;
    assert.notEqual(identityHash(changed), identityHash(raw), `${provider}.${field}`);
  }
  const identity = systemLinksDigestInput(raw);
  assert.deepEqual(normalizeSystemLinks(identity), identity);
  assert.equal(hasSystemLinks(identity), true);
  assert.equal(Object.isFrozen(identity.source), true);
});

test('URLs cannot cross origins, carry credentials, or smuggle query tokens', () => {
  for (const url of [
    'javascript:alert(1)', 'http://tasks.gmac.io/', 'https://tasks.gmac.io.evil.example/',
    'https://tasks.gmac.io@evil.example/', 'https://user:secret@tasks.gmac.io/',
    'https://tasks.gmac.io:444/', 'https://tasks.gmac.io/?token=secret',
    'https://tasks.gmac.io/#token=secret', 'https://tasks.gmac.io/?redirect=https://evil.example',
  ]) {
    const record = { workspaceId: 'workspace-1', projectId: 'project-1', url };
    assert.equal(hasError({ kanbanger: record }, 'kanbanger.url', 'url'), true, url);
    assert.equal(systemLinkUrl('kanbanger', record), null);
  }
  for (const url of [
    `${SYSTEM_LINK_ORIGINS.source}/?view=runtime&tab=repositories&id=repo-2`,
    `${SYSTEM_LINK_ORIGINS.source}/?view=runtime&tab=repositories&id=repo-1&id=repo-2`,
    `${SYSTEM_LINK_ORIGINS.source}/?access_token=secret`,
    `${SYSTEM_LINK_ORIGINS.source}/?view=admin`,
  ]) assert.equal(hasError({ source: { repositoryId: 'repo-1', revision: git, url } }, 'source.url'), true);
  assert.equal(hasError({ kanbanger: { ...fixture().kanbanger, url: `${SYSTEM_LINK_ORIGINS.kanbanger}/dashboard/my-team/projects/other-project` } }, 'kanbanger.url'), true);
});

test('display links derive from observed origins and encode opaque repository IDs', () => {
  const raw = fixture();
  assert.equal(systemLinkUrl('kanbanger', raw.kanbanger), 'https://tasks.gmac.io/dashboard/my-team/projects/project-1');
  assert.equal(systemLinkUrl('kanbanger', { workspaceId: 'workspace-1', projectId: 'project-1' }), 'https://tasks.gmac.io/');
  const sourceUrl = new URL(systemLinkUrl('source', { repositoryId: 'repo:one?query#fragment', revision: git }));
  assert.equal(sourceUrl.origin, SYSTEM_LINK_ORIGINS.source);
  assert.equal(sourceUrl.searchParams.get('id'), 'repo:one?query#fragment');
  assert.equal(sourceUrl.hash, '');
  assert.equal(systemLinkUrl('runway', raw.runway), `${SYSTEM_LINK_ORIGINS.runway}/`);
  assert.equal(systemLinkUrl('source', { repositoryId: 'repo-1' }), null);
  assert.equal(systemLinkUrl('unknown', {}), null);
  assert.equal(systemLinkLabel('kanbanger', raw.kanbanger), 'Improve retrieval');
  assert.equal(systemLinkLabel('source', raw.source), 'owner/repository');
  assert.equal(systemLinkLabel('runway', raw.runway), 'staging');
  assert.equal(systemLinkLabel('source', { token: 'secret' }), 'Source repository');
});

for (const { name, run } of tests) {
  await run();
  console.log(`ok - ${name}`);
}
console.log(`System links: ${tests.length} checks passed.`);
