// Looks up public facts after the browser has closed: the GTM container file, Meta's pixel settings, and DNS records.
import { readGtm, readMetaConfig } from '../signal-audit/gtm.js';
import { baseDomain } from '../signal-audit/parse.js';

const PROVIDERS = [['Stape', /(^|\.)stape\.(io|net|ai|cloud|info)$/], ['Addingwell', /addingwell/], ['TAGGRS', /taggrs/], ['Tracklution', /tracklution/], ['Elevar', /getelevar|elevar/], ['JENTIS', /jentis/], ['Google Cloud', /ghs\.googlehosted\.com$|\.run\.app$|\.appspot\.com$|googleusercontent\.com$/], ['Adobe', /omtrdc\.net$|adobedc\.net$/], ['Amazon Web Services', /amazonaws\.com$|cloudfront\.net$|awsglobalaccelerator\.com$/], ['Microsoft Azure', /azure(edge|websites|fd)?\.net$|trafficmanager\.net$/], ['Cloudflare', /cloudflare\.net$|workers\.dev$/], ['Fastly', /fastly/]];
const TAGGING = /^(Stape|Addingwell|TAGGRS|Tracklution|Elevar|JENTIS|Google Cloud|Adobe)$/;
const LOOKS = /^(s?s?gtm|gtm\d*|metrics?|collect(or)?|data|track(ing|er)?|analytics|tags?|tagging|ss|sst|server(side)?|stape|events?|capig?|pixel|insights?|measure)(-?\d+)?\./;

const limit = async (r, max) => { const t = await r.text(); return t.length > max ? '' : t; };
const read = async (url, get, init) => { const r = await get(url, { ...init, signal: AbortSignal.timeout(5000) }); return r.ok ? limit(r, 3e6) : ''; };

/** Follows a host's aliases and says who runs the server behind it. */
export async function lookUp(host, get = fetch) {
  const j = JSON.parse((await read(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=A`, get, { headers: { accept: 'application/dns-json' } })) || 'null');
  if (!j) return null;
  const chain = (j.Answer || []).filter((a) => a.type === 5).map((a) => String(a.data).replace(/\.$/, '').toLowerCase()).slice(0, 6);
  const who = (PROVIDERS.find(([, re]) => chain.some((c) => re.test(c))) || [''])[0];
  return { host, cname: chain, who, tagging: TAGGING.test(who), outside: chain.some((c) => baseDomain(c) !== baseDomain(host)), ok: (j.Answer || []).length > 0 };
}

export async function enrich(s, get = fetch) {
  const quiet = (p) => p.catch((e) => { console.log('lookup failed', e?.message); return null; });
  const gtm = s.loads.filter((l) => l.p === 'gtm' && /^GTM-[A-Z0-9]+$/.test(l.id)).slice(0, 3), pixels = [...new Set([...s.loads, ...s.hits].filter((x) => x.p === 'meta' && /^\d{8,20}$/.test(x.id)).map((x) => x.id))].slice(0, 3);
  const own = (h) => baseDomain(h) === baseDomain(s.site), used = s.servers.filter((x) => x.type !== 'cookie' && own(x.host)).map((x) => x.host);
  const hosts = [...new Set([...used, ...(s.subs || []).filter((h) => LOOKS.test(h)), ...(s.subs || [])])].slice(0, 6);
  const [a, b, c] = await Promise.all([
    Promise.all(gtm.map((l) => quiet(read(`https://www.googletagmanager.com/gtm.js?id=${l.id}`, get).then((t) => { const r = t && readGtm(t); return r ? { id: l.id, ...r } : null; })))),
    Promise.all(pixels.map((id) => quiet(read(`https://connect.facebook.net/signals/config/${id}?v=2.9.200&r=stable`, get).then((t) => { const r = readMetaConfig(t, id); return r ? { id, ...r } : null; })))),
    Promise.all(hosts.map((h) => quiet(lookUp(h, get)))),
  ]);
  s.gtm = a.filter(Boolean); s.metaMatch = b.filter(Boolean);
  // Ordinary subdomains (images, help pages) are left out. Only ones that carry tracking, look like it, or point to a tagging service stay.
  s.dns = c.filter((d) => d?.ok && (used.includes(d.host) || LOOKS.test(d.host) || d.tagging)).map((d) => ({ ...d, used: used.includes(d.host) }));
  delete s.subs;
  return s;
}
