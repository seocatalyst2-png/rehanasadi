// ---- functions that run inside every page and worker while the scan is on. They only watch. ----

/** Reports request bodies the browser doesn't show us (sent as Blobs), which some pixels use. */
export function watchBodies() {
  const g = globalThis, tell = (u, t) => { try { g.__signalAudit?.(JSON.stringify({ body: t, url: u })); } catch {} };
  const full = (u) => new URL(u?.url || u, g.location.href).href;
  const read = (u, data) => { try { const b = data instanceof Blob ? data : data instanceof ArrayBuffer || ArrayBuffer.isView(data) ? new Blob([data]) : null; if (b && b.size && b.size < 200000) { const url = full(u); b.text().then((t) => tell(url, t)).catch(() => {}); } } catch {} };
  const get = g.fetch;
  if (get) g.fetch = function (input, init) { read(input, init?.body); return get.apply(this, arguments); };
  if (g.Navigator?.prototype.sendBeacon) { const send = Navigator.prototype.sendBeacon; Navigator.prototype.sendBeacon = function (url, data) { read(url, data); return send.apply(this, arguments); }; }
  if (g.XMLHttpRequest) {
    const open = XMLHttpRequest.prototype.open, send = XMLHttpRequest.prototype.send, urls = new WeakMap();
    XMLHttpRequest.prototype.open = function (m, u) { urls.set(this, u); return open.apply(this, arguments); };
    XMLHttpRequest.prototype.send = function (d) { read(urls.get(this), d); return send.apply(this, arguments); };
  }
}

/**
 * Pixels with Meta's bot filter drop events when the browser says it is headless, as ours does. We don't get around that.
 * So we also note what the website asked the tag to send. It is only used for events that never left the browser.
 */
export function watchMetaCalls() {
  let now, seen; const ids = new Set(), plain = (v) => (v && typeof v === 'object' ? v : {});
  const note = (a) => {
    const [cmd] = a, single = /^trackSingle/.test(cmd), shop = cmd === 'trackShopify';
    if (cmd === 'init' || (cmd === 'set' && a[1] === 'userData')) {
      if (cmd === 'init') ids.add(String(a[1])); // which matching fields the site filled in, by name only. The values stay in the page.
      window.__signalAudit?.(JSON.stringify({ metaInit: cmd === 'init' ? String(a[1]).slice(0, 40) : [...ids][0] || 'set', fields: Object.entries(plain(a[2])).filter(([k, v]) => v && /^(em|ph|fn|ln|ge|db|ct|st|zp|country|external_id)$/.test(k)).map(([k]) => k) })); return;
    }
    if (!/^track(Single|Custom|SingleCustom|Shopify)?$/.test(cmd)) return;
    const i = single || shop ? 2 : 1, p = plain(a[i + 1]), o = plain(a[i + 2]);
    for (const id of single || shop ? [a[1]] : ids.size ? ids : ['']) window.__signalAudit?.(JSON.stringify({ meta: String(a[i]).slice(0, 60), id: String(id).slice(0, 40), eid: String(o.eventID || o.event_id || '').slice(0, 80), content_ids: p.content_ids ? JSON.stringify(p.content_ids).slice(0, 120) : p.contents ? JSON.stringify(p.contents).slice(0, 120) : '', content_type: String(p.content_type || '').slice(0, 30), value: p.value ?? null, currency: String(p.currency || '').slice(0, 8) }));
  };
  const wrap = (f) => (typeof f !== 'function' ? f : new Proxy(f, { apply(t, self, a) { try { note(a); } catch {} return Reflect.apply(t, self, a); } }));
  try { Object.defineProperty(window, 'fbq', { configurable: true, enumerable: true, get: () => seen, set(v) { if (v === seen) return; now = v; seen = wrap(now); } }); } catch {}
}

/** Reports what the website itself puts in the dataLayer, without changing it. */
export function watchDataLayer() {
  if (window.top !== window) return;
  const seen = new WeakSet(); let n = 0;
  const has = (v) => v !== undefined && v !== null && v !== '';
  const look = () => {
    let names = ['dataLayer'];
    try { for (const s of document.querySelectorAll('script[src*="gtm.js"]')) { const l = new URL(s.src).searchParams.get('l'); if (l) names.push(l); } } catch {}
    for (const name of new Set(names)) for (const e of Array.isArray(window[name]) ? window[name] : []) {
      try {
        if (!e || typeof e !== 'object' || seen.has(e)) continue; seen.add(e);
        if (n >= 150) return;
        let out = null;
        if (e[0] === 'consent' && e[2]) { out = { consent: e[1], region: !!e[2].region, values: {} }; for (const k of ['ad_storage', 'analytics_storage', 'ad_user_data', 'ad_personalization']) if (typeof e[2][k] === 'string') out.values[k] = e[2][k]; }
        else {
          const gtag = e[0] === 'event', ev = gtag ? e[1] : e.event, p = (gtag ? e[2] : e.ecommerce || e.eventModel || e) || {};
          const ua = p.add ? 'cart' : p.detail ? 'product' : p.checkout ? 'checkout' : '', old = p.add || p.detail || p.checkout;
          if ((typeof ev !== 'string' || /^gtm\./.test(ev)) && !ua) continue;
          const items = p.items || p.ecommerce?.items || old?.products, first = Array.isArray(items) ? items[0] || {} : {};
          out = { push: String(ev || 'ecommerce').slice(0, 60), via: gtag ? 'gtag' : 'push', ua, items: Array.isArray(items) ? items.length : 0, id: String(first.item_id || first.id || '').slice(0, 60), value: has(p.value) && !isNaN(+p.value) ? +p.value : null, currency: String(p.currency || p.currencyCode || '').slice(0, 8) };
        }
        n++; window.__signalAudit?.(JSON.stringify(out));
      } catch {}
    }
  };
  setInterval(look, 200); addEventListener('pagehide', look, true); addEventListener('beforeunload', look, true);
}
