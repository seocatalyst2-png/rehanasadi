// npm test: checks the parser and the scoring without opening a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRequest, readGcd } from '../signal-audit/parse.js';
import { audit } from '../signal-audit/audit.js';

const one = (u, b) => parseRequest(u, b).hits[0];
test('Meta: multipart body', () => {
  const b = ['id', '9', 'ev', 'AddToCart', 'cd[content_ids]', '["A"]', 'eid', 'x', 'udff[em]', 'secret'].reduce((o, v, i, a) => (i % 2 ? o : o + `--B\r\nContent-Disposition: form-data; name="${v}"\r\n\r\n${a[i + 1]}\r\n`), '') + '--B--\r\n';
  const h = one('https://www.facebook.com/tr/', b);
  assert.equal(h.ev, 'AddToCart'); assert.equal(h.id, '9'); assert.ok(h.items && h.eid && h.match); assert.equal(h.d.matching, 'em'); assert.ok(!JSON.stringify(h).includes('secret'));
});
test('Google Ads: ccm/collect, and a label never hides the event name', () => {
  assert.deepEqual([one('https://pagead2.googlesyndication.com/ccm/collect?tid=AW-1&en=page_view')].map((h) => [h.p, h.id, h.k]), [['gads', 'AW-1', 'page']]);
  const h = one('https://googleads.g.doubleclick.net/pagead/viewthroughconversion/5/?label=abc&en=view_item'); assert.equal(h.k, 'product'); assert.equal(h.label, 'abc');
  assert.equal(one('https://www.googleadservices.com/pagead/conversion/5/?label=abc').ev, 'conversion');
  assert.equal(parseRequest('https://www.google.com/ccm/collect?tid=G-1&en=page_view').hits.length, 0);
});
test('TikTok Shopify pixel and Snapchat batches', () => {
  assert.equal(one('https://analytics.tiktok.com/api/v2/shopify_pixel', '{"event":"AddToCart","context":{"pixel":{"code":"T"}},"properties":{"content_id":"1"}}').k, 'cart');
  assert.deepEqual(parseRequest('https://tr.snapchat.com/p', '{"pid":"S","req":[{"t":{"ev":"PAGE_VIEW"}},{"t":{"ev":"ADD_CART"}}]}').hits.map((h) => [h.id, h.k]), [['S', 'page'], ['S', 'cart']]);
});
test('gcd letters', () => { const g = readGcd('13p3t3l3r1'); assert.equal(g.ad_storage.now, 'denied'); assert.equal(g.analytics_storage.now, 'granted'); assert.equal(g.ad_user_data.set, false); assert.equal(g.ad_personalization.byDefault, 'denied'); });

const store = (x = {}) => ({ site: 'a.com', startedAt: 1, platform: 'Shopify', type: 'store', steps: { home: 'ok', product: 'ok', cart: 'ok', checkout: 'ok', purchase: 'untested' }, notes: {}, hits: [], loads: [], servers: [], cookies: [], pushes: [], consent: [], banner: { seen: false }, blockedPlatforms: [], ...x });
const hit = (p, k, ev, x = {}) => ({ p, id: 'I', ev, k, step: { page: 'home' }[k] || k, t: Math.random() * 1e9, items: true, value: true, currency: true, eid: true, ...x });
test('a loaded tag with no events is unverified, not broken', () => {
  const r = audit(store({ loads: [{ p: 'meta', id: '9' }], hits: ['page', 'product', 'cart', 'checkout'].map((k) => hit('ga4', k, k)) }));
  assert.ok(r.grid.find((g) => g.p === 'meta').cells.slice(0, 4).every((c) => c === 'unverified')); assert.equal(r.score, 100); assert.equal(r.problems, 0);
  assert.equal(audit(store({ loads: [{ p: 'meta', id: '9' }] })).score, null);
});
test('denied Google pings before the cookie choice are not flagged', () => {
  const flagged = (gcs) => audit(store({ banner: { seen: true, accepted: true }, hits: [hit('ga4', 'page', 'page_view', { early: true, gcs })] })).issues.some((i) => /cookie choice/.test(i.title));
  assert.equal(flagged('G100'), false); assert.equal(flagged('G111'), true); assert.equal(flagged(''), true);
});
test('says whether the website or the tag is at fault', () => {
  const x = { hits: [hit('ga4', 'page', 'page_view')], steps: { home: 'ok', product: 'ok', cart: 'untested', checkout: 'untested' } };
  assert.match(audit(store({ ...x, pushes: [{ name: 'view_item', k: 'product', step: 'product' }] })).issues.find((i) => /product views/.test(i.title)).why, /did its part/);
  assert.match(audit(store(x)).compare[0].verdict, /Start with the website/);
});
test('lead sites lose nothing for having no shop steps or ad tags', () => {
  const r = audit(store({ type: 'lead', platform: '', steps: { home: 'ok', contact: 'ok', phone: 'ok', email: 'none', whatsapp: 'none', form: 'untested' }, hits: [hit('ga4', 'page', 'page_view'), hit('ga4', 'page', 'page_view', { step: 'contact' }), hit('ga4', 'other', 'phone_click', { step: 'phone' })] }));
  assert.equal(r.score, 100); assert.equal(audit(store({ type: 'lead', steps: { home: 'ok' } })).score, null);
});
test('reports saved by the first version still open', () => { const s = store({ hits: [hit('ga4', 'page', 'page_view')], consentDefault: { ad_storage: 'denied' } }); delete s.pushes; delete s.consent; delete s.type; assert.ok(audit(s)); });
test('tags held back for cookie consent are never called missing', () => {
  const s = store({ consentHeld: true, banner: { seen: false, accepted: false }, hits: [hit('gads', 'page', 'page_view')], loads: [{ p: 'meta', id: '1' }] }), a = audit(s);
  assert.equal(a.score, null); assert.ok(!a.issues.some((i) => i.sev !== 'check' && i.sev !== 'minor'), JSON.stringify(a.issues.map((i) => i.title))); assert.ok(a.issues.some((i) => /waiting for cookie consent/.test(i.title)));
  assert.ok(!audit({ ...s, hits: [], loads: [] }).issues.some((i) => i.sev === 'critical'));
  assert.equal(typeof audit({ ...s, banner: { seen: true, accepted: true } }).score, 'number');
});
