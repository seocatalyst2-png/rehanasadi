// Weighs the tracking scripts and requests of the homepage, from the browser's own network log.
import { baseDomain, vendorOf } from '../signal-audit/parse.js';

const clean = (url) => { const u = new URL(url); const id = /(^|\.)googletagmanager\.com$/.test(u.hostname) && /^[A-Z]{1,3}-[A-Z0-9]+$/.exec(u.searchParams.get('id') || ''); return (u.hostname + u.pathname).slice(0, 90) + (id ? ` (${id[0]})` : ''); };
// One script file: its address and the account it was built for. Cache-busting and session parameters don't make it another file.
const fileKey = (url) => { const u = new URL(url); return (u.hostname + u.pathname).replace(/\/+$/, '') + '|' + ['id', 'sdkid', 'company_id', 'pixel_id'].map((k) => u.searchParams.get(k) || '').join('|'); };
const BUILD = /\/(_next|_nuxt|_astro)\//; // the site's own app code, whatever server it comes from

export function meter() {
  const all = new Map(); let n = 0, on = true;
  const listen = (client) => {
    const me = ++n, key = (id) => me + '|' + id;
    client.on('Network.requestWillBeSent', (e) => { if (on && all.size < 3000 && !all.has(key(e.requestId))) all.set(key(e.requestId), { url: e.request.url, script: e.type === 'Script', from: e.timestamp, bytes: 0, ms: null }); });
    client.on('Network.loadingFinished', (e) => { const r = all.get(key(e.requestId)); if (r && on) { r.bytes = e.encodedDataLength || 0; r.ms = Math.max(0, Math.round((e.timestamp - r.from) * 1000)); } });
  };
  /** Adds everything up and stops listening, so only the homepage counts. */
  const total = (site, servers = []) => { on = false; return sum([...all.values()], site, servers); };
  return { listen, total };
}

export function sum(list, site, servers = []) {
  // The same request can be reported by a frame and by its page. Same address and start time means it is one request.
  const seen = new Set(), rows = [], plain = (h) => h.replace(/^www\./, ''), base = baseDomain(site);
  // On the audited site's own domain a vendor's name proves nothing (think of an audit of stape.io). Only a tagging server or Zaraz counts there.
  const whose = (url, host) => {
    if (baseDomain(host) !== base) return vendorOf(url);
    if (/^\/cdn-cgi\/zaraz\//.test(new URL(url).pathname)) return vendorOf(url);
    return servers.includes(host) && plain(host) !== plain(site) && !BUILD.test(url) ? 'Your tagging server' : '';
  };
  for (const r of list) {
    const id = r.url + '|' + Math.round(r.from * 1000); if (seen.has(id)) continue; seen.add(id);
    let host; try { host = new URL(r.url).hostname; } catch { continue; }
    const who = whose(r.url, host); if (who) rows.push({ ...r, who });
  }
  // A script that is asked for again is listed and weighed once, as its largest download.
  const files = new Map();
  for (const r of rows) if (r.script && r.ms !== null) { const k = fileKey(r.url), o = files.get(k); if (!o || r.bytes > o.bytes) files.set(k, r); }
  const js = [...files.values()], kb = (b) => Math.round(b / 102.4) / 10;
  return {
    requests: rows.length, scripts: js.length, kb: kb(js.reduce((a, r) => a + r.bytes, 0)), vendors: [...new Set(rows.map((r) => r.who))],
    top: [...js].sort((a, b) => b.bytes - a.bytes).slice(0, 5).map((r) => ({ who: r.who, file: clean(r.url), kb: kb(r.bytes), ms: r.ms })),
    slowest: [...js].sort((a, b) => b.ms - a.ms).slice(0, 1).map((r) => ({ who: r.who, file: clean(r.url), ms: r.ms }))[0] || null,
  };
}
