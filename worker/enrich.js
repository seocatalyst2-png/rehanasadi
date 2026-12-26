// Looks up public facts after the browser has closed: the GTM container file, Meta's pixel settings, and DNS records.
import { readGtm, readMetaConfig } from '../signal-audit/gtm.js';
import { baseDomain } from '../signal-audit/parse.js';

const PROVIDERS = [['Stape', /(^|\.)stape\.(io|net|ai|cloud|info)$/], ['Addingwell', /addingwell/], ['TAGGRS', /taggrs/], ['Tracklution', /tracklution/], ['Elevar', /getelevar|elevar/], ['JENTIS', /jentis/], ['Google Cloud', /ghs\.googlehosted\.com$|\.run\.app$|\.appspot\.com$|googleusercontent\.com$/], ['Adobe', /omtrdc\.net$|adobedc\.net$/], ['Amazon Web Services', /amazonaws\.com$|cloudfront\.net$|awsglobalaccelerator\.com$/], ['Microsoft Azure', /azure(edge|websites|fd)?\.net$|trafficmanager\.net$/], ['Cloudflare', /cloudflare\.net$|workers\.dev$/], ['Fastly', /fastly/]];
const TAGGING = /^(Stape|Addingwell|TAGGRS|Tracklution|Elevar|JENTIS|Google Cloud|Adobe)$/;
const LOOKS = /^(s?s?gtm|gtm\d*|metrics?|collect(or)?|data|track(ing|er)?|analytics|tags?|tagging|ss|sst|server(side)?|stape|events?|capig?|pixel|insights?|measure)(-?\d+)?\./;

// Names people usually give a tagging server. Asked once each, in public DNS only: nothing is sent to the site.
export const COMMON = ['sgtm', 'gtm', 'ss', 'sst', 'metrics', 'tracking', 'analytics', 'data', 'collect', 'tags', 'stape', 't', 'm'];
const CLEAR = /^(sgtm|gtm|sst?|stape|tracking|analytics|metrics|collect|tags)\./; // t, m and data are often something else, such as a mobile site

const limit = async (r, max) => { const t = await r.text(); return t.length > max ? '' : t; };
const read = async (url, get, init) => { const r = await get(url, { ...init, signal: AbortSignal.timeout(5000) }); return r.ok ? limit(r, 3e6) : ''; };

/** Follows a host's aliases and says who runs the server behind it. */
export async function lookUp(host, get = fetch) {
  const j = JSON.parse((await read(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=A`, get, { headers: { accept: 'application/dns-json' } })) || 'null');
  if (!j) return null;
  // DNS may list the aliases in any order, so follow them from the name we asked for.
  const next = new Map((j.Answer || []).filter((a) => a.type === 5).map((a) => [String(a.name || '').replace(/\.$/, '').toLowerCase(), String(a.data).replace(/\.$/, '').toLowerCase()]));
  const chain = []; for (let at = host.toLowerCase(); next.has(at) && chain.length < 8 && !chain.includes(next.get(at)); at = next.get(at)) chain.push(next.get(at));
  const who = (PROVIDERS.find(([, re]) => chain.some((c) => re.test(c))) || [''])[0];
  return { host, cname: chain, who, tagging: TAGGING.test(who), outside: chain.some((c) => baseDomain(c) !== baseDomain(host)), ok: (j.Answer || []).some((a) => a.type === 1 || a.type === 5), ip: (j.Answer || []).filter((a) => a.type === 1).map((a) => a.data).sort().join() };
}

export async function enrich(s, get = fetch) {
  const quiet = (p) => p.catch((e) => { console.log('lookup failed', e?.message); return null; });
  const gtm = s.loads.filter((l) => l.p === 'gtm' && /^GTM-[A-Z0-9]+$/.test(l.id)).slice(0, 3), pixels = [...new Set([...s.loads, ...s.hits].filter((x) => x.p === 'meta' && /^\d{8,20}$/.test(x.id)).map((x) => x.id))].slice(0, 3);
  const own = (h) => baseDomain(h) === baseDomain(s.site), used = s.servers.filter((x) => /^(gtm|ga4|meta|mp|snowplow|stape)$/.test(x.type) && own(x.host)).map((x) => x.host);
  const hosts = [...new Set([...used, ...(s.subs || []).filter((h) => LOOKS.test(h)), ...(s.subs || [])])].slice(0, 6);
  const base = baseDomain(s.site), probes = COMMON.map((n) => `${n}.${base}`).filter((h) => !hosts.includes(h) && h !== s.site);
  const [a, b, c, wild, d] = await Promise.all([
    Promise.all(gtm.map((l) => quiet(read(`https://www.googletagmanager.com/gtm.js?id=${l.id}`, get).then((t) => { const r = t && readGtm(t); return r ? { id: l.id, ...r } : null; })))),
    Promise.all(pixels.map((id) => quiet(read(`https://connect.facebook.net/signals/config/${id}?v=${/^[\d.]{3,12}$/.test(s.metaVersion || '') ? s.metaVersion : '2.9.451'}&r=stable`, get).then((t) => { const r = readMetaConfig(t, id); return r ? { id, ...r } : null; })))),
    Promise.all(hosts.map((h) => quiet(lookUp(h, get)))),
    quiet(lookUp(`signal-audit-${crypto.randomUUID().slice(0, 8)}.${base}`, get)), // some domains answer to any name, which proves nothing
    Promise.all(probes.map((h) => quiet(lookUp(h, get)))),
  ]);
  s.gtm = a.filter(Boolean); s.metaMatch = b.filter(Boolean);
  // Ordinary subdomains (images, help pages) are left out. Only ones that carry tracking, look like it, or point to a tagging service stay.
  s.dns = c.filter((d) => d?.ok && (used.includes(d.host) || LOOKS.test(d.host) || d.tagging)).map((d) => ({ ...d, used: used.includes(d.host) }));
  const same = (x) => wild?.ok && x.cname.join() === wild.cname.join() && (x.cname.length || x.ip === wild.ip);
  s.dns.push(...d.filter((x) => x?.ok && !same(x) && (x.tagging || CLEAR.test(x.host))).map((x) => ({ ...x, used: false, probed: true })));
  for (const x of s.dns) delete x.ip;
  s.probes = d.some(Boolean) ? probes.length : 0;
  // A gateway in the pixel's own settings means every event also goes to that server.
  for (const m of s.metaMatch) for (const host of m.gateways) if (!s.servers.some((x) => x.type === 'capig' && x.host === host)) s.servers.push({ type: 'capig', host });
  delete s.subs;
  return s;
}
