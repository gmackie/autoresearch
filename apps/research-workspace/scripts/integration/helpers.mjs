import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
export { buildBackendModules } from '../build-backend.mjs';

const root = new URL('../../', import.meta.url);
export const projectPath = path => fileURLToPath(new URL(path, root));
export const tempDirectory = prefix => mkdtemp(join(tmpdir(), prefix));

// Preserve the original locally verified date. Override explicitly when the
// installed workerd supports the deployed date; never silently downgrade it.
export const compatibilityDate = process.env.RESEARCH_TEST_COMPATIBILITY_DATE || '2026-11-25';
if (!/^\d{4}-\d{2}-\d{2}$/.test(compatibilityDate)) {
  throw new Error('RESEARCH_TEST_COMPATIBILITY_DATE must be YYYY-MM-DD.');
}

export async function waitUntil(check, message, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  do {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  } while (Date.now() < deadline);
  throw new Error(message);
}
