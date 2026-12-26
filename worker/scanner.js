import puppeteer from '@cloudflare/puppeteer';
import { parseRequest, readResponse, unsent, baseDomain, kindOf } from '../signal-audit/parse.js';
import { pageInfo, pageTimes, serverTools, connectedPixels, containers, consentHeld, cookieBanner, findProduct, clickAdd, checkoutUrl, cartCount, pickOptions, contactPoints, clickContact } from './inpage.js';
import { watchBodies, watchDataLayer, watchMetaCalls } from './hooks.js';
import { meter } from './meter.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const COOKIES = /^(_ga($|_)|_gcl_|_fbp$|_fbc$|_ttp$|_tt_enable_cookie$|ttcsid|_pin_unauth$|_scid$|_uetsid$|_uetvid$|FPID$|FPLC$|FPAU$|_gid$)/;
const SERVER_COOKIES = /^(FPID|FPLC|FPAU)$|stape/i;
const BY_SERVER = /^_(ga|fbp|fbc)$/; // normally set by script, so one that comes with an answer from the site's own domain points to a server
const LIKE_COLLECT = /^\/(g\/collect|mp\/collect|metrics|data|collect|tr)\/?$/;
export class UserError extends Error {}
export class LaunchError extends Error {} // no browser was opened, so nothing was used up

// The page's own DevTools connection. Frames and workers report to it as they start.
const clientOf = async (page) => (typeof page._client === 'function' ? page._client() : page.createCDPSession());
const NAMES = [['page', /^(page_?view|virtual_?page_?view)$/i], ['product', /(view_?item|view_?content|product_?(detail|view)|detail_?view)s?$/i], ['cart', /add_?to_?cart$/i], ['checkout', /(begin|initiate|start)_?checkout$/i], ['purchase', /^(dl_)?(purchase|transaction)$/i]];
const pushKind = (name, ua) => (/^(product|cart|checkout)$/.test(ua) ? ua : (NAMES.find(([, re]) => re.test(name)) || ['other'])[0]);

export async function scan(binding, startUrl, opts, onStep, signal, debug = false) {
  const start = new URL(startUrl), t0 = Date.now(), used = () => Date.now() - t0;
  const s = { site: start.hostname.replace(/^www\./, ''), url: start.href, startedAt: Date.now(), platform: '', type: 'store', steps: { home: 'untested', product: 'untested', cart: 'untested', checkout: 'untested', purchase: 'untested' }, notes: {}, hits: [], pushes: [], consent: [], loads: [], servers: [], subs: [], endpoints: [], metaInit: [], cookies: [], banner: { seen: false, accepted: false }, blocked: 0, blockedPlatforms: [], remote: true };
  if (debug) s.debug = [];
  let step = 'home', next = null, answered = false, last = Date.now(), net = Date.now(), added = false;
  const calls = []; // what the site asked Meta's tag to send
  const sent = []; // events already taken from the network, so a copy read inside the page isn't counted twice
  const alive = () => { if (signal.aborted) throw new UserError('The audit took too long and was stopped. Please try again.'); };
  let browser; try { browser = await puppeteer.launch(binding); } catch (e) { throw new LaunchError(e?.message || 'launch failed'); }
  const stop = () => browser.close().catch(() => {});
  signal.addEventListener('abort', stop, { once: true });
  try {
    alive();
    const page = await browser.newPage(), httpCookies = new Set();
    page.setDefaultTimeout(15000); await page.setViewport({ width: 1280, height: 860 });
    const agent = await browser.userAgent(); s.headless = /Headless/.test(agent);
    await page.setUserAgent(agent + ' SignalAudit/1.0');
    let opened = 0; const server = (x) => { if (x && !s.servers.some((y) => y.host === x.host && y.type === x.type)) s.servers.push(x); };
    page.on('dialog', (d) => d.dismiss().catch(() => {}));
    const base0 = baseDomain(start.hostname), own = (h) => baseDomain(h) === base0;
    const record = (url, body, at = step, early = !answered, inPage = false) => {
      const r = parseRequest(url, body);
      if (r.server && !['stape', 'elevar'].includes(r.server.type) && !own(r.server.host)) r.server = null; // only the site's own domain counts
      if (!r.hits.length && !r.loads.length && !r.server) return;
      if (r.hits.length) {
        const key = url + JSON.stringify(r.hits), i = inPage ? sent.indexOf(key) : -1;
        if (i >= 0) { sent.splice(i, 1); return; }
        if (!inPage) sent.push(key);
      }
      last = Date.now();
      const news = r.hits.filter((h) => h.k !== 'load' || !s.hits.some((x) => x.k === 'load' && x.p === h.p && x.id === h.id && x.step === at));
      if (s.hits.length < 1000) s.hits.push(...news.map((h) => ({ ...h, step: at, t: Date.now(), early })));
      for (const l of r.loads) if (!s.loads.some((x) => x.p === l.p && x.id === l.id)) s.loads.push(l);
      if (r.server && !s.servers.some((x) => x.host === r.server.host && x.type === r.server.type)) s.servers.push(r.server);
    };
    // What the watchers inside pages and workers tell us. The page could call this too, so nothing in it is trusted.
    const heard = (raw) => {
      if (typeof raw !== 'string' || raw.length > 250000) return;
      let m; try { m = JSON.parse(raw); } catch { return; }
      if (!m || typeof m !== 'object') return;
      if (typeof m.url === 'string' && typeof m.body === 'string') { const at = step, early = !answered; setTimeout(() => record(m.url, m.body, at, early, true), 400); }
      else if (typeof m.meta === 'string') {
        const x = (v) => (v === null || v === undefined || v === '' ? undefined : String(v).slice(0, 120)), val = x(m.value) !== undefined && !isNaN(+m.value) ? +m.value : undefined;
        const d = Object.fromEntries(Object.entries({ event_id: x(m.eid), content_ids: x(m.content_ids), content_type: x(m.content_type), value: val, currency: x(m.currency) }).filter(([, v]) => v !== undefined));
        if (calls.length < 200) calls.push({ p: 'meta', id: String(m.id || '').slice(0, 40), ev: m.meta.slice(0, 60), k: kindOf(m.meta), items: !!d.content_ids, value: val !== undefined, currency: !!d.currency, eid: !!d.event_id, match: false, called: true, d, step, t: Date.now(), early: !answered }); last = Date.now();
      }
      else if (typeof m.metaInit === 'string') { if (Array.isArray(m.fields) && s.metaInit.length < 20) s.metaInit.push({ id: m.metaInit.slice(0, 40), fields: m.fields.filter((k) => /^\w{2,12}$/.test(k)).slice(0, 12) }); }
      else if (m.consent && s.consent.length < 20) { const v = {}; for (const k of ['ad_storage', 'analytics_storage', 'ad_user_data', 'ad_personalization']) if (/^(granted|denied)$/.test(m.values?.[k])) v[k] = m.values[k]; s.consent.push({ cmd: m.consent === 'default' ? 'default' : 'update', region: !!m.region, values: v, step }); }
      else if (typeof m.push === 'string' && s.pushes.length < 300) s.pushes.push({ name: m.push.slice(0, 60), via: m.via === 'gtag' ? 'gtag' : 'push', k: pushKind(m.push, m.ua), items: +m.items || 0, id: String(m.id || '').slice(0, 60), value: typeof m.value === 'number' ? m.value : null, currency: String(m.currency || '').slice(0, 8), step });
    };
    await page.exposeFunction('__signalAudit', heard);
    await page.evaluateOnNewDocument(watchBodies); await page.evaluateOnNewDocument(watchDataLayer); await page.evaluateOnNewDocument(watchMetaCalls);
    // Web workers run pixels too (Shopify's do). Put the body watcher in before their code starts.
    const watchWorkers = (session) => session.on('sessionattached', (c) => {
      watchWorkers(c); weigh.listen(c);
      const quiet = () => {}; // frames have their own watcher already; this only takes effect where none is present
      c.send('Runtime.addBinding', { name: '__signalAuditWorker' }).catch(quiet);
      c.send('Runtime.evaluate', { expression: `if (typeof WorkerGlobalScope !== 'undefined') { globalThis.__signalAudit = globalThis.__signalAuditWorker; (${watchBodies})(); true; }`, returnByValue: true }).then((r) => {
        if (r?.result?.value !== true) return;
        // A worker's requests can miss the page's own list. They are read here too, and a copy we already have is dropped.
        c.on('Network.requestWillBeSent', (e) => { const at = step, early = !answered; setTimeout(() => record(e.request.url, e.request.postData || '', at, early, true), 400); });
        c.send('Network.enable').catch(quiet);
      }).catch(quiet);
      c.on('Runtime.bindingCalled', (e) => { if (e.name === '__signalAuditWorker') heard(e.payload); });
    });
    const client = await clientOf(page), weigh = meter();
    watchWorkers(client); weigh.listen(client);
    page.on('request', (rq) => {
      net = Date.now(); if (rq.redirectChain().length) return;
      const body = rq.postData() || '';
      if (/cartLinesAdd|cartCreate/.test(body)) rq.cartAdd = true;
      if (/^(script|xhr|fetch|ping|other)$/.test(rq.resourceType()) && s.subs.length < 20) { try { const h = new URL(rq.url()).hostname; if (h !== start.hostname && baseDomain(h) === base0 && !/^(www|cdn\d*|static|assets?|images?|img|media|shop|store|checkout|account|m)\./.test(h) && h !== base0 && !s.subs.includes(h)) s.subs.push(h); } catch {} }
      if (debug && s.debug.length < 1500 && !/^(data|blob):|\.(png|jpe?g|webp|svg|woff2?|css|gif)(\?|$)/.test(rq.url())) { const u = new URL(rq.url()); s.debug.push({ step, m: rq.method(), u: u.hostname + u.pathname, q: [...u.searchParams.keys()].join(',').slice(0, 300), ev: u.searchParams.get('ev') || u.searchParams.get('en') || '', post: rq.hasPostData?.() || !!body, body: body.replace(/[\w.+-]+@[\w.-]+/g, '').slice(0, 1500) }); }
      const collects = LIKE_COLLECT.test(new URL(rq.url(), start).pathname);
      if (collects && own(new URL(rq.url()).hostname) && rq.resourceType() !== 'document' && s.endpoints.length < 10) { const u = new URL(rq.url()), e = u.hostname + u.pathname; if (!s.endpoints.includes(e)) s.endpoints.push(e); }
      // Large or streamed bodies are left out of the event itself, so ask the browser for them.
      if (!body && rq.hasPostData?.() && /\/(tr|g\/collect|collect|metrics|data)\/?$/.test(new URL(rq.url()).pathname) && rq.fetchPostData) { const at = step, early = !answered; rq.fetchPostData().catch(() => '').then((b) => record(rq.url(), b || '', at, early)); return; }
      const cfg = /^https:\/\/connect\.facebook\.net\/signals\/config\/\d+\?(?:.*&)?v=([\d.]+)/.exec(rq.url()); if (cfg) s.metaVersion = cfg[1]; // its settings differ by version
      record(rq.url(), body);
    });
    // An event belongs to the page that sent it, so the step changes when the new page takes over, not when we ask for it.
    page.on('framenavigated', (f) => { if (next && f === page.mainFrame()) { step = next; next = null; } });
    page.on('response', (rs) => { try { if (baseDomain(new URL(rs.url()).hostname) !== base0) return; const u = new URL(rs.url()); if (rs.status() < 400 && (rs.request().cartAdd || (/\/cart\/add|add[-_]?to[-_]?cart|\/cart\/add-item|checkout\/cart\/add/i.test(u.pathname + u.search) && !/\.(js|css|svg|png|webp)$/i.test(u.pathname.replace(/\/cart\/add\.js$/, ''))))) added = true; for (const l of (rs.headers()['set-cookie'] || '').split('\n')) if (l) httpCookies.add(l.split('=')[0].trim());
      const kind = rs.request().resourceType(), aside = u.hostname !== start.hostname && s.subs.includes(u.hostname);
      if (kind !== 'document') server(readResponse(rs.url(), rs.headers()));
      // Only scripts that could be a renamed Tag Manager file are opened: those on a side domain, and a few on the site itself.
      if (kind === 'script' && rs.status() < 400 && opened < 12 && (aside || /[?&](id|st|l)=/.test(u.search) || /^\/[\w-]{1,24}(\/[\w-]{1,24})?\.js$/.test(u.pathname))) { opened++; rs.text().then((t) => server(readResponse(rs.url(), {}, t))).catch(() => {}); }
    } catch {} });

    // Every platform we know is here has sent this kind of event, so there is no need to keep waiting.
    const complete = (k) => {
      const all = new Set([...s.hits, ...s.loads].map((x) => x.p).filter((p) => /^(meta|gads|tiktok|ga4)$/.test(p)));
      return all.size > 0 && [...all].every((p) => [...s.hits, ...calls].some((h) => h.p === p && h.step === step && (h.k === k || (k === 'page' && h.k === 'load'))));
    };
    // Google Analytics holds events for up to 5 seconds before it sends them, so a shorter wait would call them missing.
    const settle = async (min, max, k) => { const t = Date.now(); last = t; while (Date.now() - t < max) { alive(); await sleep(250); const n = Date.now(); if (k && n - t > 2500 && n - last > 1000 && complete(k)) return; if (n - t > min && n - last > 2000 && (n - net > 500 || n - t > min + 2500)) return; } };
    const run = async (f, a) => { alive(); try { return await page.evaluate(f, a); } catch (e) { alive(); console.log('page step failed', e?.message); return null; } };
    const loaded = (ms) => page.waitForFunction(() => document.readyState === 'complete', { timeout: ms }).catch(() => {});
    const go = async (u, name) => { alive(); let r; next = name; try { r = await page.goto(u, { waitUntil: 'domcontentloaded', timeout: 18000 }); } catch { alive(); step = name; next = null; return null; } step = name; next = null; await loaded(5000); return r; };

    onStep('home');
    const first = await go(start.href, 'home');
    if (!first) throw new UserError("We couldn't open that address. Check the spelling and try again.");
    await settle(5600, 8500, 'page');
    const info = await run(pageInfo);
    if (!info) throw new UserError("We couldn't read that page. Please try again.");
    if (info.wall || [401, 403, 429, 503].includes(first.status())) throw new UserError('This site blocks automated visits or needs a password, so we could not audit it from here.');
    if (first.status() >= 400) throw new UserError(`The site answered with error ${first.status()}. Check the address and try again.`);
    s.platform = info.platform;
    const home = new URL(page.url()); s.site = home.hostname.replace(/^www\./, ''); s.url = home.origin + home.pathname; s.steps.home = 'ok';
    s.banner.seen = !!(await run(cookieBanner, false));
    if (s.banner.seen && opts.accept) { answered = true; s.banner.accepted = !!(await run(cookieBanner, true)); await settle(2500, 5000); }
    s.speed = { ...((await run(pageTimes)) || {}), ...weigh.total(start.hostname, s.servers.filter((x) => own(x.host) && x.type !== 'cookie').map((x) => x.host)) };
    for (const t of (await run(serverTools)) || []) server({ type: t, host: s.site });
    s.consentHeld = !!(await run(consentHeld));
    for (const l of (await run(connectedPixels)) || []) if (!s.loads.some((x) => x.p === l.p && x.id === l.id)) s.loads.push({ p: l.p, id: l.id });
    for (const id of (await run(containers)) || []) if (!s.loads.some((x) => x.p === 'gtm' && x.id === id)) s.loads.push({ p: 'gtm', id });
    if (!s.banner.seen) { for (const h of s.hits) h.early = false; answered = true; }

    s.type = opts.type === 'store' || opts.type === 'lead' ? opts.type : opts.product || info.store ? 'store' : 'lead'; s.auto = opts.type !== 'store' && opts.type !== 'lead';
    onStep('type:' + s.type);
    if (s.type === 'lead') await lead(); else await store();

    async function lead() {
      s.steps = { home: 'ok', contact: 'untested', phone: 'none', email: 'none', whatsapp: 'none', form: 'untested' };
      const kinds = ['phone', 'email', 'whatsapp']; let forms = 0;
      const clicks = async (p) => { if (opts.light) return; for (const k of kinds) if (p?.[k] && s.steps[k] === 'none') { step = k; if (await run(clickContact, k)) { s.steps[k] = 'ok'; const t = Date.now(); while (Date.now() - t < 6000 && !s.hits.some((h) => h.step === k && h.k !== 'page' && h.k !== 'load')) { alive(); await sleep(250); } await sleep(300); } } };
      const p = await run(contactPoints); forms = (p?.forms || 0) + (p?.frames || 0);
      if (opts.light) { s.light = true; for (const k of kinds) if (p?.[k]) { s.steps[k] = "untested"; s.notes[k] = "We don't click links on a site you compare with."; } }
      else { onStep("clicks"); await clicks(p); }
      if (p?.contact) {
        onStep('contact'); const r = await go(p.contact, 'contact');
        if (r && r.status() < 400) { await settle(6000, 8500, 'page'); s.steps.contact = 'ok'; s.contactUrl = page.url(); const c = await run(contactPoints); forms += (c?.forms || 0) + (c?.frames || 0); await clicks(c); }
        else s.notes.contact = 'The contact page did not open.';
      } else { s.steps.contact = 'none'; s.notes.contact = 'We found no contact, quote or booking page linked from the homepage.'; }
      s.forms = forms;
      s.notes.form = forms ? 'We found a form but never submit one. Send a test entry and check that the lead event arrives.' : 'We found no contact form on the pages we opened.';
      if (!forms) s.steps.form = 'none';
    }

    async function store() {
      onStep('product');
      let purl = null;
      if (opts.product) { const p = new URL(opts.product, home); if (baseDomain(p.hostname) !== baseDomain(home.hostname)) throw new UserError('The product address must be on the same store.'); purl = p.href; }
      else purl = await run(findProduct);
      if (!purl) { s.notes.product = 'We found no product link. Add a product address and scan again.'; return; }
      const pr = await go(purl, 'product');
      if (!pr || pr.status() >= 400) { s.notes.product = 'The product page did not open.'; return; }
      await settle(6200, 9000, 'product'); s.steps.product = 'ok';
      if (opts.light) { s.light = true; s.notes.cart = s.notes.checkout = 'We only open public pages of a site you compare with.'; return; }

      onStep('cart');
      const before = await run(cartCount), known = typeof before === 'number';
      const inCart = async () => {
        const n = known ? await run(cartCount) : null;
        if (typeof n === 'number') return n > before && `${n} item${n === 1 ? '' : 's'} in the cart`;
        if (added) return 'the store accepted the add-to-cart request';
        if (/\/(cart|basket)\/?$/.test(new URL(page.url()).pathname)) return 'the store opened its cart';
        return s.hits.some((h) => h.step === 'cart' && h.k === 'cart') || s.pushes.some((h) => h.step === 'cart' && h.k === 'cart') ? 'an add-to-cart event was sent' : false;
      };
      const add = async () => { if (!(await run(clickAdd))) return false; const t = Date.now(); for (;;) { await sleep(700); alive(); const p = await inCart(); if (p) return p; if (Date.now() - t > 5000) return null; } };
      step = 'cart'; let proof = await add();
      if (!proof && (await run(pickOptions)) !== null) { await sleep(800); const again = await add(); proof = again || (proof === null ? null : again); }
      if (!proof) {
        s.notes.cart = proof === null ? 'We pressed the add-to-cart button, but the cart stayed empty. Add a product address with no size to choose, then scan again.' : "We couldn't find a working add-to-cart button.";
        s.notes.checkout = 'Nothing was in the cart, so checkout could not be tested.'; return;
      }
      s.cartProof = proof; await loaded(5000); await settle(6000, 8500, 'cart'); s.steps.cart = 'ok';
      if (!opts.checkout) { s.notes.checkout = 'Checkout was turned off for this scan.'; return; }
      if (used() > 72000) { s.notes.checkout = 'The store loaded slowly, so time ran out before checkout.'; return; }
      onStep('checkout'); const cu = (await run(checkoutUrl)) || new URL('/checkout', home).href;
      const cr = await go(cu, 'checkout'); await settle(6500, Math.max(6500, Math.min(10000, 94000 - used())), 'checkout');
      const at = new URL(page.url());
      if (cr && cr.status() < 400 && (/checkout/i.test(at.pathname) || /^checkout\./.test(at.hostname))) s.steps.checkout = 'ok';
      else s.notes.checkout = 'The store did not open checkout for our scanner, so it was not tested.';
    }

    onStep('report'); await sleep(500);
    // A real request always wins. What the site asked for is only listed where no request for it left the browser.
    if (s.loads.some((l) => l.p === 'meta') || s.hits.some((h) => h.p === 'meta')) s.hits.push(...unsent(s.hits, calls).map((c) => ({ ...c, early: c.early && s.banner.seen })));
    if (debug) s.calls = calls;
    const base = baseDomain(home.hostname);
    for (const c of await page.browserContext().cookies()) {
      const d = c.domain.replace(/^\./, ''); if (d !== base && !d.endsWith('.' + base)) continue;
      if (!COOKIES.test(c.name) && !SERVER_COOKIES.test(c.name)) continue;
      if (SERVER_COOKIES.test(c.name) && !s.servers.some((x) => x.type === 'cookie')) s.servers.push({ type: 'cookie', host: c.name });
      if (BY_SERVER.test(c.name) && (c.httpOnly || httpCookies.has(c.name))) server({ type: 'cookie', host: c.name });
      if (s.cookies.some((x) => x.name === c.name)) continue;
      s.cookies.push({ name: c.name, server: c.httpOnly || httpCookies.has(c.name), days: c.expires > 0 ? Math.round((c.expires - Date.now() / 1000) / 86400) : 0 });
    }
    return s;
  } catch (e) { alive(); throw e; } finally { signal.removeEventListener('abort', stop); await stop(); }
}
