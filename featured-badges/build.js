// Writes the badge strip into every page. wrangler runs this before each deploy (wrangler.jsonc, "build").
// A mistake in badges.js stops the deploy, and the site that is live stays as it is.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { badges } from './badges.js';
import { apply, strip } from './render.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const SKIP = new Set(['node_modules', 'worker', 'test', 'signal-audit', 'featured-badges']);

const pages = (folder) => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
  if (entry.name.startsWith('.') || SKIP.has(entry.name)) return [];
  const path = join(folder, entry.name);
  if (entry.isDirectory()) return pages(path);
  return entry.name.endsWith('.html') ? [path] : [];
});

const html = strip(badges);
for (const badge of badges) {
  if (badge.enabled === true && badge.imgSrc.startsWith('/') && !existsSync(join(root, badge.imgSrc.split('?')[0]))) {
    throw new Error(`Featured badge "${badge.name}": the file ${badge.imgSrc} is not in the site`);
  }
}

// Work out every page first, so that an error leaves all of them untouched.
const changed = [];
for (const path of pages(root)) {
  const before = readFileSync(path, 'utf8');
  let after;
  try { after = apply(before, html); } catch (error) { throw new Error(`${path}: ${error.message}`); }
  if (after !== before) changed.push([path, after]);
}
for (const [path, after] of changed) writeFileSync(path, after);

const on = badges.filter((badge) => badge.enabled === true).map((badge) => badge.name);
console.log(`Featured badges: ${on.length ? on.join(', ') : 'none enabled'}. Pages changed: ${changed.length}.`);
