import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { apply, strip } from '../featured-badges/render.js';

const badge = {
  name: 'Example', href: 'https://example.com/p?a=1&b=2', imgSrc: 'https://example.com/b.svg',
  alt: 'Featured on Example', width: 250, height: 54, enabled: true,
};
const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

test('no strip while every badge is off', () => {
  assert.equal(strip([{ ...badge, enabled: false }]), '');
});

test('values go in exactly as written, and nofollow is refused', () => {
  assert.match(strip([badge]), /<a href="https:\/\/example\.com\/p\?a=1&b=2" target="_blank" rel="noopener"><img /);
  assert.match(strip([{ ...badge, rel: 'dofollow' }]), / rel="dofollow">/);
  assert.throws(() => strip([{ ...badge, rel: 'noopener nofollow' }]), /nofollow/);
});

test('an unfinished badge is refused', () => {
  assert.throws(() => strip([{ ...badge, href: '' }]), /Example.*href/);
  assert.throws(() => strip([{ ...badge, width: 0 }]), /width/);
});

for (const name of ['index.html', 'tracking-audit-tool.html']) {
  test(`${name}: added once inside the footer, and removed without a trace`, () => {
    const clean = apply(read(name), '');
    const once = apply(clean, strip([badge]));
    assert.equal(apply(once, strip([badge])), once);
    assert.equal(apply(once, ''), clean);
    const footer = once.slice(once.indexOf('<footer class="site-footer"'), once.indexOf('</footer>'));
    assert.equal(footer.split('class="featured-badges"').length, 2);
  });
}
