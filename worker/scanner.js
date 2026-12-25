import puppeteer from '@cloudflare/puppeteer';
import { parseRequest, baseDomain } from '../signal-audit/parse.js';
import { pageInfo, cookieBanner, findProduct, clickAdd, checkoutUrl } from './inpage.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const COOKIES = /^(_ga($|_)|_gcl_|_fbp$|_fbc$|_ttp$|_tt_enable_cookie$|ttcsid|_pin_unauth$|_scid$|_uetsid$|_uetvid$|FPID$|FPLC$|FPAU$|_gid$)/;
const SERVER_COOKIES = /^(FPID|FPLC|FPAU)$|stape/i;
export class UserError extends Error {}

export async function scan(binding, startUrl, opts, onStep, signal) {
  const start = new URL(startUrl), t0 = Date.now(), used = () => Date.now() - t0;
  const s = { site: start.hostname.replace(/^www\./, ''), url: start.href, startedAt: Date.now(), platform: '', steps: { home: 'untested', product: 'untested', cart: 'untested', checkout: 'untested', purchase: 'untested' }, notes: {}, hits: [], loads: [], servers: [], cookies: [], banner: { seen: false, accepted: false }, consentDefault: null, blocked: 0, blockedPlatforms: [], remote: true };
  let step = 'home', answered = false, last = Date.now();
  const alive = () => { if (signal.aborted) throw new UserError('The audit took too long and was stopped. Please try again.'); };
  const browser = await puppeteer.launch(binding), stop = () => browser.close().catch(() => {});
  signal.addEventListener('abort', stop, { once: true });
  try {
    alive();
    const page = await browser.newPage(), httpCookies = new Set();
    page.setDefaultTimeout(15000); await page.setViewport({ width: 1280, height: 860 });
    await page.setUserAgent((await browser.userAgent()) + ' SignalAudit/1.0');
    page.on('dialog', (d) => d.dismiss().catch(() => {}));
    const record = (url, body, at = step, early = !answered) => {
      const r = parseRequest(url, body);
      if (!r.hits.length && !r.loads.length && !r.server) return;
      last = Date.now();
      if (s.hits.length < 1000) s.hits.push(...r.hits.map((h) => ({ ...h, step: at, t: Date.now(), early })));
      for (const l of r.loads) if (!s.loads.some((x) => x.p === l.p && x.id === l.id)) s.loads.push(l);
      if (r.server && !s.servers.some((x) => x.host === r.server.host && x.type === r.server.type)) s.servers.push(r.server);
    };
    // The browser doesn't report a body sent as a file-like object, which some pixels use, so read it in the page.
    await page.exposeFunction('__signalAuditBody', (url, body) => { if (typeof url === 'string' && typeof body === 'string' && body.length < 200000 && !parseRequest(url).hits.length) record(url, body); });
    await page.evaluateOnNewDocument(() => {
      const report = (u, t) => window.__signalAuditBody?.(u, t), full = (u) => new URL(u?.url || u, location.href).href;
      const send = Navigator.prototype.sendBeacon, get = window.fetch;
      Navigator.prototype.sendBeacon = function (url, data) {
        try {
          const b = data instanceof Blob ? data : data instanceof ArrayBuffer || ArrayBuffer.isView(data) ? new Blob([data]) : null, u = full(url);
          if (b && b.size) b.text().then((t) => report(u, t)).catch(() => {});
          else if (data instanceof FormData) report(u, new URLSearchParams([...data].map(([k, v]) => [k, String(v)])).toString());
        } catch {}
        return send.apply(this, arguments);
      };
      window.fetch = function (input, init) {
        try { if (init?.body instanceof Blob) { const u = full(input); init.body.text().then((t) => report(u, t)).catch(() => {}); } } catch {}
        return get.apply(this, arguments);
      };
    });
    page.on('request', (rq) => { if (!rq.redirectChain().length) record(rq.url(), rq.postData() || ''); });
    const base0 = baseDomain(start.hostname);
    page.on('response', (rs) => { try { if (baseDomain(new URL(rs.url()).hostname) !== base0) return; for (const l of (rs.headers()['set-cookie'] || '').split('\n')) if (l) httpCookies.add(l.split('=')[0].trim()); } catch {} });

    const settle = async (min, max) => { const t = Date.now(); last = t; while (Date.now() - t < max) { alive(); await sleep(250); if (Date.now() - t > min && Date.now() - last > 1500) return; } };
    const run = async (f, a) => { alive(); try { return await page.evaluate(f, a); } catch (e) { alive(); console.log('page step failed', e?.message); return null; } };
    const loaded = (ms) => page.waitForFunction(() => document.readyState === 'complete', { timeout: ms }).catch(() => {});
    const go = async (u) => { alive(); let r; try { r = await page.goto(u, { waitUntil: 'domcontentloaded', timeout: 18000 }); } catch { alive(); return null; } await loaded(5000); return r; };

    onStep('home');
    const first = await go(start.href);
    if (!first) throw new UserError("We couldn't open that address. Check the spelling and try again.");
    await settle(3000, 7000);
    const info = await run(pageInfo);
    if (!info) throw new UserError("We couldn't read that page. Please try again.");
    if (info.wall || [401, 403, 429, 503].includes(first.status())) throw new UserError('This site blocks automated visits or needs a password, so we could not audit it from here.');
    if (first.status() >= 400) throw new UserError(`The site answered with error ${first.status()}. Check the address and try again.`);
    s.platform = info.platform; s.consentDefault = info.consentDefault;
    const home = new URL(page.url()); s.site = home.hostname.replace(/^www\./, ''); s.url = home.origin + home.pathname; s.steps.home = 'ok';
    s.banner.seen = !!(await run(cookieBanner, false));
    if (s.banner.seen && opts.accept) { answered = true; s.banner.accepted = !!(await run(cookieBanner, true)); await settle(2000, 4000); }
    if (!s.banner.seen) { for (const h of s.hits) h.early = false; answered = true; }

    onStep('product');
    let purl = null;
    if (opts.product) { const p = new URL(opts.product, home); if (baseDomain(p.hostname) !== baseDomain(home.hostname)) throw new UserError('The product address must be on the same store.'); purl = p.href; }
    else purl = await run(findProduct);
    if (!purl) s.notes.product = 'We found no product link. Add a product address and scan again.';
    else {
      step = 'product'; const pr = await go(purl);
      if (!pr || pr.status() >= 400) s.notes.product = 'The product page did not open.';
      else {
        await settle(3000, 7000); s.steps.product = 'ok';
        onStep('cart'); step = 'cart';
        if (await run(clickAdd)) {
          await sleep(500); await loaded(5000); await settle(3000, 6000); s.steps.cart = 'ok';
          if (!opts.checkout) s.notes.checkout = 'Checkout was turned off for this scan.';
          else if (used() > 52000) s.notes.checkout = 'The store loaded slowly, so time ran out before checkout.';
          else {
            onStep('checkout'); const cu = (await run(checkoutUrl)) || new URL('/checkout', home).href;
            step = 'checkout'; const cr = await go(cu); await settle(3500, Math.max(3500, Math.min(8000, 72000 - used())));
            const at = new URL(page.url());
            if (cr && cr.status() < 400 && (/checkout/i.test(at.pathname) || /^checkout\./.test(at.hostname))) s.steps.checkout = 'ok';
            else s.notes.checkout = 'The store did not open checkout for our scanner, so it was not tested.';
          }
        } else s.notes.cart = "We couldn't find a working add-to-cart button.";
      }
    }
    onStep('report');
    const base = baseDomain(home.hostname);
    for (const c of await page.browserContext().cookies()) {
      const d = c.domain.replace(/^\./, ''); if (d !== base && !d.endsWith('.' + base)) continue;
      if (!COOKIES.test(c.name) && !SERVER_COOKIES.test(c.name)) continue;
      if (SERVER_COOKIES.test(c.name) && !s.servers.some((x) => x.type === 'cookie')) s.servers.push({ type: 'cookie', host: c.name });
      if (s.cookies.some((x) => x.name === c.name)) continue;
      s.cookies.push({ name: c.name, server: c.httpOnly || httpCookies.has(c.name), days: c.expires > 0 ? Math.round((c.expires - Date.now() / 1000) / 86400) : 0 });
    }
    return s;
  } catch (e) { alive(); throw e; } finally { signal.removeEventListener('abort', stop); await stop(); }
}
