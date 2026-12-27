// npm test: checks the parser and the scoring without opening a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRequest, readGcd, readResponse, unsent, vendorOf } from '../signal-audit/parse.js';
import { audit, gtmReport, lightView, serverSide } from '../signal-audit/audit.js';
import { readGtm, readMetaConfig } from '../signal-audit/gtm.js';
import { enrich, lookUp, COMMON } from '../worker/enrich.js';
import { sum } from '../worker/meter.js';

const one = (u, b) => parseRequest(u, b).hits[0];
test('Meta: multipart body', () => {
  const b = ['id', '9', 'ev', 'AddToCart', 'cd[content_ids]', '["A"]', 'eid', 'x', 'udff[em]', 'secret'].reduce((o, v, i, a) => (i % 2 ? o : o + `--B\r\nContent-Disposition: form-data; name="${v}"\r\n\r\n${a[i + 1]}\r\n`), '') + '--B--\r\n';
  const h = one('https://www.facebook.com/tr/', b);
  assert.equal(h.ev, 'AddToCart'); assert.equal(h.id, '9'); assert.ok(h.items && h.eid && h.match); assert.equal(h.d.automatic_matching, 'em'); assert.equal(h.d.manual_matching, undefined); assert.ok(!JSON.stringify(h).includes('secret'));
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
const gtmFile = (tags, rules, macros = []) => `// c\nvar data = {"resource": ${JSON.stringify({ version: '7', macros, tags, predicates: [], rules })},"runtime":[],"permissions":{"__cvt_1_2":{"inject_script":{"urls":["https:\\/\\/analytics.tiktok.com\\/i18n"]}}}};\nvar x="}";`;
test('GTM: paused and untriggered tags are never counted as active', () => {
  const g = readGtm(gtmFile([{ function: '__googtag', vtp_tagId: ['macro', 0] }, { function: '__paused', vtp_originalTagType: 'gaawe' }, { function: '__html', vtp_html: '<script>fbq("track","Lead")</script>' }, { function: '__cvt_1_2' }, { function: '__cl' }], [[['if', 0], ['add', 0, 3]]], [{ function: '__c', vtp_value: 'G-ABC1234' }]));
  assert.deepEqual(g.tags.map((t) => [t.p, t.id, t.state]), [['ga4', 'G-ABC1234', 'live'], ['ga4', '', 'paused'], ['meta', '', 'idle'], ['tiktok', '', 'live']]);
  const [c] = gtmReport(store({ gtm: [{ id: 'GTM-1', ...g }], hits: [hit('ga4', 'page', 'page_view', { id: 'G-ABC1234' }), hit('meta', 'page', 'PageView')] }));
  assert.deepEqual([c.live, c.paused, c.idle], [2, 1, 1]); assert.deepEqual(c.rows.map((r) => r.status), ['Installed and fired', 'No trigger here, sent from elsewhere', 'Installed, not seen firing']);
  assert.equal(readGtm('nonsense'), null);
});
test('Meta matching comes from the pixel settings file', () => {
  const f = 'config.set("123", "automaticMatching", {"selectedMatchKeys":["em","ph"]});instance.optIn("123", "AutomaticMatching", true);';
  assert.deepEqual(readMetaConfig(f, '123'), { on: true, keys: ['em', 'ph'], botFilter: false, gateways: [] }); assert.equal(readMetaConfig(f, '999'), null); assert.equal(readMetaConfig('config.set("123", "x", {})', '123').on, false);
  const card = (m) => audit(store({ hits: [hit('meta', 'page', 'PageView', { called: true })], metaMatch: m })).cards.find((c) => /matching/.test(c.title)).label;
  assert.match(card([{ id: '123', on: true, keys: ['em'] }]), /is on/); assert.match(card([{ id: '123', on: false, keys: [] }]), /is off/); assert.equal(card([]), 'Not tested');
});
test('gtag.config is a sign of life, not a page view row', () => { const h = one('https://googleads.g.doubleclick.net/pagead/viewthroughconversion/5/?en=gtag.config'); assert.equal(h.k, 'load'); assert.equal(audit(store({ hits: [{ ...h, step: 'home', t: 1 }] })).grid.find((g) => g.p === 'gads').cells[0], 'seen'); });
test('no Tag Manager on the site means no Tag Manager advice', () => {
  const s = (loads) => audit(store({ type: 'lead', platform: '', steps: { home: 'ok', contact: 'ok', phone: 'none', email: 'ok', whatsapp: 'none', form: 'untested' }, loads, hits: [hit('ga4', 'page', 'page_view'), hit('ga4', 'page', 'page_view', { step: 'contact' })] })).issues.find((i) => /email link/.test(i.title));
  const a = s([{ p: 'ga4', id: 'G-1' }]), b = s([{ p: 'gtm', id: 'GTM-1' }]);
  assert.match(a.code, /gtag\('event', 'email_click'\)/); assert.doesNotMatch(a.todo.join(), /In Google Tag Manager/); assert.match(b.todo[0], /In Google Tag Manager \(GTM-1\)/); assert.equal(b.code, '');
});
test('sub-scores follow the issues of their own area', () => {
  const r = audit(store({ hits: ['page', 'product', 'cart', 'checkout'].flatMap((k) => [hit('ga4', k, k), hit('meta', k, k, { eid: false })]), cookies: [{ name: '_ga', server: false, days: 400 }] })), sub = Object.fromEntries(r.subs.map((x) => [x.key, x.score]));
  assert.deepEqual(sub, { ads: 94, analytics: 100, privacy: null, tech: 94 }); assert.equal(r.cookies[0].label, 'Cut to 7 days');
});
test('comparing uses only the pages opened on both sites', () => {
  const r = audit(lightView(store({ hits: [hit('ga4', 'page', 'page_view'), hit('ga4', 'product', 'view_item'), hit('meta', 'page', 'PageView')] })));
  assert.deepEqual(r.steps.map((x) => x[1]), ['home', 'product']); assert.ok(r.issues.some((i) => /product views/.test(i.title))); assert.ok(!r.issues.some((i) => /add-to-carts/.test(i.title)));
});
test('DNS: a tagging host is confirmed only when tracking used it', async () => {
  const dns = { 'sgtm.a.com': [{ name: 'sgtm.a.com', type: 5, data: 'x.stape.io.' }, { type: 1, data: '1.1.1.1' }], 'help.a.com': [{ name: 'help.a.com', type: 5, data: 'a.zendesk.com.' }] };
  const get = async (u) => { const h = new URL(u); return new Response(h.hostname === 'cloudflare-dns.com' ? JSON.stringify({ Answer: dns[h.searchParams.get('name')] || [] }) : 'nothing'); };
  const s = await enrich(store({ servers: [{ type: 'ga4', host: 'sgtm.a.com' }], subs: ['help.a.com', 'data.a.com'], loads: [{ p: 'gtm', id: 'GTM-1' }] }), get);
  assert.deepEqual(s.dns.map((d) => [d.host, d.who]), [['sgtm.a.com', 'Stape']]); assert.equal(audit(s).routes[0].status, 'Confirmed'); assert.deepEqual(s.gtm, []); assert.ok(!('subs' in s));
});

// ---- v4 ----
test('Meta /tr: image, form post and gateway requests, with manual and automatic fields kept apart', () => {
  const get = one('https://www.facebook.com/tr/?id=1654768898112506&ev=PageView&eid=e9&ud[em]=aaaa1111&ud[external_id]=bbbb2222&udff[ph]=cccc3333');
  assert.equal(get.ev, 'PageView'); assert.ok(!get.called && !get.own); assert.equal(get.d.event_id, 'e9'); assert.equal(get.d.manual_matching, 'em, external_id'); assert.equal(get.d.automatic_matching, 'ph');
  assert.doesNotMatch(JSON.stringify(get), /aaaa1111|bbbb2222|cccc3333/);
  const post = one('https://www.facebook.com/tr/', 'id=1&ev=ViewContent&ud%5Bfn%5D=x&ud%5Bzp%5D=y&cd%5Bvalue%5D=5'); assert.equal(post.d.manual_matching, 'fn, zp'); assert.equal(post.d.value, 5);
  const gate = parseRequest('https://capi.shop.com/tr/?id=1654768898112506&ev=AddToCart'); assert.equal(gate.hits[0].own, true); assert.deepEqual(gate.server, { type: 'meta', host: 'capi.shop.com' });
  assert.equal(parseRequest('https://shop.com/tr/?id=turkish').hits.length, 0);
});
test('Meta: "triggered" is only for events that never left the browser', () => {
  const call = (ev, step, x = {}) => ({ p: 'meta', id: '1', ev, k: 'page', called: true, step, d: {}, ...x }), real = (ev, step, x = {}) => ({ p: 'meta', id: '1', ev, k: 'page', step, d: {}, ...x });
  assert.deepEqual(unsent([real('PageView', 'home')], [call('PageView', 'home'), call('ViewContent', 'product')]).map((c) => c.ev), ['ViewContent']);
  assert.equal(unsent([real('PageView', 'home')], [call('PageView', 'product')]).length, 1);
  assert.equal(unsent([real('PageView', 'home', { id: '2' })], [call('PageView', 'home')]).length, 1);
  assert.equal(unsent([real('AddToCart', 'checkout', { d: { event_id: 'e' } })], [call('AddToCart', 'cart', { d: { event_id: 'e' } })]).length, 0);
  const a = (botFilter) => audit(store({ hits: [hit('meta', 'page', 'PageView', { called: true })], metaMatch: [{ id: '123', on: true, keys: ['em'], botFilter, gateways: [] }] })).issues.find((i) => /Meta receives/.test(i.title)).why;
  assert.match(a(true), /pixel 123 have Meta's bot filter/); assert.doesNotMatch(a(false), /bot filter/);
  assert.ok(!audit(store({ hits: [hit('meta', 'page', 'PageView')] })).issues.some((i) => /Meta receives|never left/.test(i.title)));
});
test('Meta settings file: bot filter and gateway servers', () => {
  const f = 'config.set("123", "openbridge", {"endpoints":[{"targetDomain":"","endpoint":"https:\\/\\/capig.shop.com\\/"}]});instance.optIn("123","OpenBridge",true);instance.optIn("123", "BotBlocking", true);';
  const m = readMetaConfig(f, '123'); assert.equal(m.botFilter, true); assert.deepEqual(m.gateways, ['capig.shop.com']);
});
test('advanced matching: automatic and manual are listed apart, with what is missing', () => {
  const rows = (x) => audit(store({ loads: [{ p: 'meta', id: '123' }], ...x })).matchRows;
  const [auto, man] = rows({ metaMatch: [{ id: '123', on: true, keys: ['em', 'ph'] }], metaInit: [{ id: '123', fields: ['external_id'] }], hits: [hit('meta', 'page', 'PageView', { d: { manual_matching: 'em, country' } })] });
  assert.deepEqual([auto.status, auto.have], ['On', ['email', 'phone']]); assert.ok(auto.lack.includes('city'));
  assert.deepEqual([man.status, man.have], ['Detected', ['customer ID', 'email', 'country']]); assert.ok(man.lack.includes('phone') && !man.lack.includes('email'));
  assert.equal(rows({ metaMatch: [{ id: '123', on: false, keys: [] }] })[1].status, 'None passed'); assert.deepEqual(audit(store()).matchRows, []);
});
test('server-side requests: sGTM on any path, Stape, Zaraz, Snowplow, Elevar', () => {
  const type = (u, b) => parseRequest(u, b).server?.type;
  assert.equal(type('https://sgtm.shop.com/g/collect?v=2&tid=G-ABC1234&en=page_view'), 'ga4');
  for (const p of ['metrics', 'data']) { const r = parseRequest(`https://www.shop.com/${p}?v=2&tid=G-ABC1234`, 'en=view_item&pr1=idA1'); assert.equal(r.server.type, 'ga4'); assert.equal(r.hits[0].own, true); assert.equal(r.hits[0].k, 'product'); }
  assert.equal(type('https://www.shop.com/metrics', '{"cpu":1}'), undefined);
  assert.equal(type('https://region1.google-analytics.com/g/collect?v=2&tid=G-ABC1234&en=page_view'), undefined);
  assert.equal(type('https://eu.stape.io/x.js'), 'stape'); assert.equal(type('https://shop.com/cdn-cgi/zaraz/s.js?z=1'), 'zaraz'); assert.equal(type('https://sp.shop.com/com.snowplowanalytics.snowplow/tp2', '{}'), 'snowplow');
  assert.equal(type('https://sgtm.shop.com/mp/collect?measurement_id=G-1'), 'mp'); assert.equal(type('https://shopify-gtm-suite.getelevar.com/shops/a/events.js'), 'elevar'); assert.equal(type('https://sgtm.shop.com/gtm.js?id=GTM-AB12'), 'gtm');
});
test('server-side answers: Stape headers and renamed Tag Manager files', () => {
  const gtm = 'var data = {\n"resource": {\n  "version":"12",\n}};window.google_tag_manager=1';
  assert.deepEqual(readResponse('https://load.shop.com/abcdwxyz.js?st=AB12', {}, gtm), { type: 'gtm', host: 'load.shop.com' });
  assert.equal(readResponse('https://sst.shop.com/x', { 'x-stape-cache': 'HIT' }).type, 'stape'); assert.equal(readResponse('https://shop.com/app.js', { server: 'cloudflare' }, 'let a=1'), null);
});
test('server-side verdict: proof, installed tool, DNS only, nothing', () => {
  const v = (x) => serverSide(store(x));
  assert.equal(v({ servers: [{ type: 'cookie', host: 'FPID' }] }).level, 'strong'); assert.equal(v({ servers: [{ type: 'zaraz', host: 'a.com' }] }).level, 'tool'); assert.equal(v({ servers: [{ type: 'capig', host: 'capig.a.com' }] }).level, 'strong');
  assert.equal(v({ dns: [{ host: 'sst.a.com', cname: ['x.stape.net'], who: 'Stape', tagging: true, used: false }] }).level, 'dns'); assert.equal(v({ dns: [{ host: 'data.a.com', cname: ['ghs.googlehosted.com'], who: 'Google Cloud', tagging: true, used: false }] }).level, 'none');
  assert.match(v({ probes: 13 }).text, /13 common subdomain names/);
});
const doh = (dns) => async (u) => { const h = new URL(u); return new Response(h.hostname === 'cloudflare-dns.com' ? JSON.stringify({ Answer: (typeof dns === 'function' ? dns : (n) => dns[n])(h.searchParams.get('name')) || [] }) : 'nothing'); };
test('DNS: aliases are followed in order, whatever order they arrive in', async () => {
  const r = await lookUp('sgtm.a.com', doh({ 'sgtm.a.com': [{ name: 'b.stape.net.', type: 5, data: 'c.example.net.' }, { name: 'c.example.net', type: 1, data: '1.1.1.1' }, { name: 'sgtm.a.com', type: 5, data: 'b.stape.net.' }] }));
  assert.deepEqual(r.cname, ['b.stape.net', 'c.example.net']); assert.equal(r.who, 'Stape');
});
test('DNS: common names are tried, and a domain that answers to everything proves nothing', async () => {
  const s = await enrich(store({ subs: [] }), doh({ 'sst.a.com': [{ name: 'sst.a.com', type: 5, data: 'x.stape.net' }, { type: 1, data: '1.1.1.1' }], 'm.a.com': [{ type: 1, data: '2.2.2.2' }], 'metrics.a.com': [{ type: 1, data: '3.3.3.3' }] }));
  assert.equal(s.probes, COMMON.length); assert.deepEqual(s.dns.map((d) => [d.host, d.who, d.used]), [['sst.a.com', 'Stape', false], ['metrics.a.com', '', false]]); assert.deepEqual(audit(s).routes.map((r) => r.status), ['Points to a tagging service', 'Name only']);
  assert.deepEqual((await enrich(store({ subs: [] }), doh(() => [{ type: 1, data: '9.9.9.9' }]))).dns, []);
});
test('tag weight: only tracking counts, each request once', () => {
  const q = (url, bytes, ms, from = 1, script = true) => ({ url, bytes, ms, from, script });
  const t = sum([q('https://www.googletagmanager.com/gtm.js?id=GTM-1', 102400, 300), q('https://www.googletagmanager.com/gtm.js?id=GTM-1', 102400, 300), q('https://connect.facebook.net/en_US/fbevents.js', 51200, 900), q('https://a.com/app.js', 999999, 10), q('https://www.google-analytics.com/g/collect', 0, 50, 2, false), q('https://sgtm.a.com/x.js', 10240, 80)], 'a.com', ['sgtm.a.com']);
  assert.deepEqual([t.requests, t.scripts, t.kb], [4, 3, 160]); assert.equal(t.top[0].who, 'Google Tag Manager'); assert.equal(t.slowest.who, 'Meta'); assert.equal(t.top[0].file, 'www.googletagmanager.com/gtm.js (GTM-1)');
  assert.equal(vendorOf('https://www.google.com/recaptcha/api.js'), ''); assert.equal(vendorOf('https://fonts.googleapis.com/css'), '');
  const s = audit(store({ speed: { dcl: 800, load: 5000, ...t, scripts: 25 } })).speed; assert.equal(s.label, 'Heavy'); assert.equal(s.rows.find((r) => r.k === 'load').tone, 'bad'); assert.equal(audit(store()).speed, null);
});
test('exposure is built from what was seen, and never touches the score', () => {
  const hits = ['page', 'product', 'cart', 'checkout'].map((k) => hit('ga4', k, { page: 'page_view', product: 'view_item', cart: 'add_to_cart', checkout: 'begin_checkout' }[k])), js = [{ name: '_ga', server: false, days: 400 }];
  const high = audit(store({ hits, cookies: js, consent: [] })), low = audit(store({ hits: hits.map((h) => ({ ...h, own: true })), servers: [{ type: 'ga4', host: 'sgtm.a.com' }], cookies: [{ name: 'FPID', server: true, days: 400 }], consent: ['ad_storage', 'analytics_storage', 'ad_user_data', 'ad_personalization'].map((k) => ({ cmd: 'default', values: { [k]: 'denied' } })) }));
  assert.equal(high.exposure.level, 'High'); assert.equal(low.exposure.level, 'Low'); assert.match(low.exposure.factors[0].text, /4 of 4/); assert.equal(audit(store({ cookies: js })).exposure, null);
  assert.equal(audit(store({ hits, speed: { scripts: 99, kb: 9999, load: 99999, requests: 999, top: [], slowest: null } })).score, audit(store({ hits })).score);
});
test('purchase sits apart: no column, no penalty, its own checklist', () => {
  const r = audit(store({ loads: [{ p: 'gtm', id: 'GTM-1' }], gtm: [{ id: 'GTM-1', version: '1', tags: [{ p: 'ga4', type: 'x', id: '', ev: 'purchase', state: 'live', n: 1 }] }], hits: ['page', 'product', 'cart', 'checkout'].flatMap((k) => [hit('ga4', k, k), hit('meta', k, k)]) }));
  assert.ok(!r.steps.some((x) => x[1] === 'purchase')); assert.equal(r.testable, 4); assert.equal(r.score, 100); assert.ok(!r.issues.some((i) => /purchase/i.test(i.title)));
  assert.match(r.purchase.todo[0], /GTM-1/); assert.deepEqual(r.purchase.tags, ['Google Analytics']); assert.equal(audit(store({ type: 'lead', steps: { home: 'ok' } })).purchase, null);
});
test('Meta that was only triggered is never called covered or sent', () => {
  const four = (p, x) => ['page', 'product', 'cart', 'checkout'].map((k) => hit(p, k, k, { eid: true, ...x })), work = (hits) => audit(store({ hits })).summary.working.join(' ');
  const asked = work([...four('meta', { called: true }), ...four('ga4')]);
  assert.match(asked, /Google Analytics covers every step we tested/); assert.doesNotMatch(asked, /Meta[^.]*covers?\b/); assert.match(asked, /triggers Meta at every step we tested, but delivery isn't confirmed/); assert.match(asked, /Meta shop event is given an event ID/);
  assert.match(work(four('meta')), /Meta covers every step we tested/);
  assert.match(work([...four('meta', { called: true }).slice(1), ...four('meta').slice(0, 1)]), /some of those events weren't confirmed/);
});
test('exposure counts only events that left the browser', () => {
  const four = (p, x) => ['page', 'product', 'cart', 'checkout'].map((k) => hit(p, k, k, x)), x = audit(store({ hits: [...four('meta', { called: true }), ...four('ga4')] })).exposure;
  assert.match(x.factors[0].text, /All 4 recorded events were addressed to Google Analytics\./); assert.match(x.factors[0].text, /4 Meta events were only triggered, so they aren't counted/);
  assert.equal(audit(store({ hits: four('meta', { called: true }) })).exposure, null);
});
test('tag weight: a script asked for again counts once, another tag ID does not', () => {
  const q = (url, bytes, from) => ({ url, bytes, ms: 100, from, script: true }), g = 'https://www.googletagmanager.com/gtag/js?id=';
  const t = sum([q(g + 'G-1', 102400, 1), q(g + 'G-1&cx=c&gtm=45', 102400, 2), q(g + 'G-1&l=dataLayer#x', 0, 3), q(g + 'AW-2', 51200, 4)], 'a.com');
  assert.deepEqual([t.requests, t.scripts, t.kb], [4, 2, 150]); assert.deepEqual(t.top.map((r) => r.file), ['www.googletagmanager.com/gtag/js (G-1)', 'www.googletagmanager.com/gtag/js (AW-2)']);
});
test('tag weight: a vendor\'s own website is not weighed as its tracking', () => {
  const q = (url, from) => ({ url, bytes: 10240, ms: 100, from, script: true });
  const list = [q('https://stape.io/_next/static/chunks/main.js', 1), q('https://cdn.stape.io/app.js', 2), q('https://sgtm.stape.io/x.js', 3), q('https://sgtm.stape.io/_next/static/a.js', 4), q('https://connect.facebook.net/en_US/fbevents.js', 5)];
  assert.deepEqual(sum(list, 'stape.io', ['sgtm.stape.io', 'www.stape.io']).top.map((r) => r.who), ['Your tagging server', 'Meta']);
  assert.equal(sum([q('https://eu.stape.io/x.js', 1)], 'shop.com').top[0].who, 'Stape'); assert.equal(sum([q('https://shop.com/cdn-cgi/zaraz/s.js', 1)], 'shop.com').top[0].who, 'Cloudflare Zaraz');
});
test('GA4 behind a tagging server is unverified, not missing', () => {
  const tags = (state) => [{ id: 'GTM-1', version: '1', tags: [{ p: 'ga4', type: 'x', id: 'G-9', ev: '', state, n: 1 }] }];
  const run = (x) => audit(store({ type: 'lead', steps: { home: 'ok' }, loads: [{ p: 'gtm', id: 'GTM-1' }], hits: [hit('meta', 'page', 'PageView')], gtm: tags('live'), cookies: [{ name: 'FPID', server: true, days: 400 }], ...x }));
  const r = run(), i = r.issues.find((x) => x.p === 'ga4'); assert.match(i.title, /likely sent through your server/); assert.equal(i.cost, 0); assert.ok(!r.issues.some((x) => /No Google Analytics 4/.test(x.title)));
  assert.equal(r.grid.find((g) => g.p === 'ga4').cells[0], 'unverified'); assert.deepEqual(r.grid.find((g) => g.p === 'ga4').ids, ['G-9']);
  assert.match(run({ cookies: [{ name: '_ga', server: false, days: 400 }], servers: [{ type: 'gtm', host: 'sgtm.a.com' }] }).issues.find((x) => /through your server/.test(x.title))?.title || '', /likely/);
  for (const x of [{ gtm: tags('paused') }, { cookies: [] }, { cookies: [{ name: '_ga', server: false, days: 400 }] }, { cookies: [{ name: '_ga', server: false, days: 400 }], servers: [{ type: 'capig', host: 'capig.a.com' }] }]) assert.equal(run(x).issues.find((y) => /No Google Analytics 4/.test(y.title))?.cost, 10);
});
test('one answer to who set a cookie, in every part of the report', () => {
  const r = (server) => audit(store({ hits: [hit('ga4', 'page', 'page_view')], servers: [{ type: 'cookie', host: 'stape_consent' }], cookies: [{ name: 'stape_consent', server, days: 365 }] }));
  const js = r(false), http = r(true);
  assert.equal(js.cookies[0].by, 'JavaScript'); assert.equal(js.server.level, 'none'); assert.doesNotMatch(js.cards.find((c) => c.title === 'Server-side tracking').text, /stape_consent/);
  assert.equal(http.cookies[0].by, 'HTTP server'); assert.equal(http.server.level, 'strong'); assert.deepEqual(http.server.strong.map((x) => x.host), ['stape_consent']);
});
