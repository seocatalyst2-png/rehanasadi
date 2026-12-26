// Turns one network request into tracking events. No personal data or cookie values are kept.
export const PLATFORMS = {
  meta: { name: 'Meta', logo: 'meta-icon.svg' },
  gads: { name: 'Google Ads', logo: 'google-ads.svg' },
  tiktok: { name: 'TikTok', logo: 'tiktok-icon.svg' },
  ga4: { name: 'Google Analytics', logo: 'google-analytics.svg' },
  pinterest: { name: 'Pinterest', logo: 'pinterest.svg' },
  snapchat: { name: 'Snapchat', logo: 'snapchat.svg' },
  bing: { name: 'Microsoft Ads', logo: 'microsoftbing.svg' },
  linkedin: { name: 'LinkedIn', logo: 'linkedin.svg' },
};

const KINDS = [
  ['page', /^(page_?view|page_?load|pagevisit|init)$/i],
  ['product', /^(view_?content|view_?item)$/i],
  ['cart', /^(add_?to_?cart|add_?cart)$/i],
  ['checkout', /^(initiate_?checkout|begin_?checkout|start_?checkout)$/i],
  ['purchase', /^(purchase|complete_?payment|place_?an_?order|checkout)$/i],
];
export const kindOf = (ev) => (KINDS.find(([, re]) => re.test(ev || '')) || ['other'])[0];

// Who a tracking request belongs to. Used to weigh the tags a page loads, so it only lists tracking, never fonts, chat or the site's own code.
const VENDORS = [
  ['Google Tag Manager', /(^|\.)googletagmanager\.com$/], ['Google Analytics', /(^|\.)(google-analytics\.com|analytics\.google\.com)$/], ['Google Ads', /(^|\.)(doubleclick\.net|googleadservices\.com|googlesyndication\.com)$/],
  ['Meta', /(^|\.)(facebook\.net|facebook\.com)$/], ['TikTok', /^analytics(-[a-z]+)?\.tiktok\.com$/], ['Pinterest', /^(ct\.pinterest\.com|s\.pinimg\.com)$/], ['Snapchat', /(^|\.)(sc-static\.net|tr6?\.snapchat\.com)$/],
  ['Microsoft', /(^|\.)(bat\.bing\.(com|net)|clarity\.ms)$/], ['LinkedIn', /(^|\.)(ads\.linkedin\.com|licdn\.com)$/], ['X', /(^|\.)(ads-twitter\.com|analytics\.twitter\.com)$/], ['Reddit', /(^|\.)(redditstatic\.com|alb\.reddit\.com)$/],
  ['Hotjar', /(^|\.)hotjar\.(com|io)$/], ['Criteo', /(^|\.)criteo\.(com|net)$/], ['Klaviyo', /(^|\.)klaviyo\.com$/], ['Segment', /(^|\.)segment\.(com|io)$/], ['Mixpanel', /(^|\.)(mixpanel\.com|mxpnl\.com)$/], ['Amplitude', /(^|\.)amplitude\.com$/],
  ['Taboola', /(^|\.)taboola\.com$/], ['Outbrain', /(^|\.)outbrain\.com$/], ['FullStory', /(^|\.)fullstory\.com$/], ['Elevar', /(^|\.)getelevar\.com$/], ['Stape', /(^|\.)stape\.(io|net|ai)$/], ['Triple Whale', /(^|\.)triplewhale\.com$/], ['Northbeam', /(^|\.)northbeam\.io$/],
];
/** The tracking company behind a request, or an empty string. */
export function vendorOf(url) {
  let u; try { u = new URL(url); } catch { return ''; }
  if (/(^|\.)google\.[a-z.]+$/.test(u.hostname)) return /^\/(ccm|pagead|rmkt|g)\//.test(u.pathname) ? 'Google Ads' : '';
  if (/^\/cdn-cgi\/zaraz\//.test(u.pathname)) return 'Cloudflare Zaraz';
  return (VENDORS.find(([, re]) => re.test(u.hostname)) || [''])[0];
}

const hit = (p, id, ev, x = {}) => ({ p, id: id || '', ev: ev || '', k: kindOf(ev), ...x });
const has = (v) => v !== undefined && v !== null && String(v).trim() !== '' && String(v) !== '[]';
const json = (s) => { try { return JSON.parse(s); } catch { return null; } };
const enc = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

const num = (v) => (has(v) && !isNaN(+v) ? +v : undefined);
const short = (v) => (has(v) ? String(typeof v === 'object' ? JSON.stringify(v) : v).slice(0, 120) : undefined);
const clean = (o) => { const x = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')); return Object.keys(x).length ? { d: x } : {}; };
const count = (v) => { const j = typeof v === 'string' ? json(v) : v; return Array.isArray(j) ? j.length : has(v) ? 1 : undefined; };

/** Form fields of a request body, whether it was sent urlencoded or as multipart/form-data. */
export function formFields(body = '') {
  const m = body.match(/^\s*--([^\r\n]+)\r?\n/);
  if (!m || !/content-disposition:\s*form-data/i.test(body)) return new URLSearchParams(json(body) ? '' : body);
  const out = new URLSearchParams();
  for (const part of body.split('--' + m[1])) {
    const x = part.match(/^\r?\n([\s\S]*?)\r?\n\r?\n([\s\S]*?)\r?\n?$/), n = x && x[1].match(/\bname="([^"]*)"/);
    if (n && !/\bfilename=/.test(x[1])) out.append(n[1], x[2]);
  }
  return out;
}

/** Google's consent letters: which of the four signals were set, and to what. */
export function readGcd(gcd) {
  const m = /^1\d([a-z])\d([a-z])\d([a-z])\d([a-z])/.exec(gcd || ''); if (!m) return null;
  const one = (c) => ({ set: c !== 'l', byDefault: 'pqr'.includes(c) ? 'denied' : 'tuv'.includes(c) ? 'granted' : null, now: 'mpqu'.includes(c) ? 'denied' : 'nrtv'.includes(c) ? 'granted' : null });
  return { ad_storage: one(m[1]), analytics_storage: one(m[2]), ad_user_data: one(m[3]), ad_personalization: one(m[4]) };
}

/** Returns { hits: [], loads: [], server: null | {type, host} } */
export function parseRequest(url, body = '') {
  const out = { hits: [], loads: [], server: null };
  let u; try { u = new URL(url); } catch { return out; }
  const h = u.hostname, path = u.pathname, q = u.searchParams;

  // Meta's own address, or a gateway on the site's own domain that takes the same request.
  const atMeta = /(^|\.)facebook\.com$/.test(h);
  if (/^\/tr\/?$/.test(path)) {
    const b = formFields(body);
    const g = (k) => q.get(k) ?? b.get(k);
    if (!atMeta && !(/^\d{8,20}$/.test(g('id') || '') && g('ev'))) return out;
    if (!atMeta) out.server = { type: 'meta', host: h };
    // ud[...] holds what the website passed itself, udff[...] what Meta's tag read from a form. Names only: the values are personal data and are never kept.
    const keys = (re) => short([...new Set([...q.keys(), ...b.keys()].map((k) => (re.exec(k) || [])[1]).filter(Boolean))].join(', '));
    const any = (re) => [...q.keys(), ...b.keys()].some((k) => re.test(k));
    if (g('ev')) out.hits.push(hit('meta', g('id'), g('ev'), {
      items: has(g('cd[content_ids]')) || has(g('cd[contents]')), value: has(g('cd[value]')), currency: has(g('cd[currency]')),
      eid: has(g('eid')), ...(atMeta ? {} : { own: true }), match: any(/^(ud|udff)\[/),
      ...clean({ event_id: short(g('eid')), content_ids: short(g('cd[content_ids]') ?? g('cd[contents]')), content_type: short(g('cd[content_type]')), value: num(g('cd[value]')), currency: short(g('cd[currency]')),
        manual_matching: keys(/^ud\[(\w+)\]/), automatic_matching: keys(/^udff\[(\w+)\]/) }),
    }));
    return out;
  }
  if (h === 'connect.facebook.net') {
    const m = path.match(/\/signals\/config\/(\d+)/);
    if (m) out.loads.push({ p: 'meta', id: m[1] });
    return out;
  }

  const google = /(^|\.)(doubleclick\.net|googleadservices\.com|googlesyndication\.com|google\.[a-z.]+)$/.test(h);
  const ads = google && path.match(/^\/(?:pagead\/(viewthroughconversion|conversion)|rmkt\/(collect))\/(\d+)/);
  const ccm = google && /^\/ccm\/collect\/?$/.test(path) && /^AW-/.test(q.get('tid') || '');
  if (ads || ccm) {
    const data = Object.fromEntries((q.get('data') || '').split(';').map((s) => s.split('=')).filter((a) => a[0]).map(([k, v]) => [k, enc(v || '')]));
    const label = q.get('label') || '', name = q.get('en') || data.event;
    // A label can ride along on any event, so the event's own name always wins.
    // gtag.config only says that the tag started, so it is kept as a sign of life and never shown as an event.
    const config = name === 'gtag.config', ev = name || (label || (ads && ads[1] === 'conversion') ? 'conversion' : 'page_view');
    const ids = data.ecomm_prodid || data.id || q.get('item') || '';
    out.hits.push(hit('gads', ccm ? q.get('tid') : 'AW-' + ads[3], ev, {
      ...(config ? { k: 'load' } : {}), label, via: ccm ? 'ccm' : ads[1] || ads[2], items: has(ids), value: has(q.get('value')) && q.get('value') !== '0', currency: has(q.get('currency_code')), gcs: q.get('gcs') || '', gcd: q.get('gcd') || '',
      ...clean({ label: short(label), item_ids: short(ids), value: num(q.get('value')), currency: short(q.get('currency_code')), gcs: short(q.get('gcs')), gcd: short(q.get('gcd')) }),
    }));
    return out;
  }

  // A server container can take Analytics events on any path, so the request is known by what it carries: version 2 and a G- ID.
  const googleGa = /(^|\.)(google-analytics\.com|analytics\.google\.com|google\.com)$/.test(h);
  if (/^G-/.test(q.get('tid') || '') && (/\/g\/collect$/.test(path) || (!google && !googleGa && q.get('v') === '2' && (q.has('en') || /(^|&|\n)en=/.test(body))))) {
    if (/doubleclick\.net$/.test(h)) return out; // audience copy of an event already counted
    const lines = body && /(^|&|\n)en=/.test(body) ? body.split(/\r?\n/).filter(Boolean) : [''];
    for (const l of lines) {
      const b = new URLSearchParams(l), g = (k) => b.get(k) ?? q.get(k);
      if (g('en')) out.hits.push(hit('ga4', q.get('tid'), g('en'), {
        ...(googleGa ? {} : { own: true }),
        items: has(g('pr1')), value: has(g('epn.value')) || has(g('ep.value')), currency: has(g('cu')) || has(g('ep.currency')), gcs: q.get('gcs') || '', gcd: q.get('gcd') || '',
        ...clean({ items: new Set([...b.keys(), ...q.keys()].filter((k) => /^pr\d+$/.test(k))).size || undefined, first_item: short(((g('pr1') || '').match(/(?:^|~)id([^~]*)/) || [])[1]), value: num(g('epn.value') ?? g('ep.value')), currency: short(g('cu') ?? g('ep.currency')), transaction_id: short(g('ep.transaction_id')), gcs: short(q.get('gcs')), gcd: short(q.get('gcd')) }),
      }));
    }
    if (!googleGa) out.server = { type: 'ga4', host: h };
    return out;
  }

  if (/(^|\.)tiktok\.com$/.test(h)) {
    if (/\/pixel\/events\.js$/.test(path)) out.loads.push({ p: 'tiktok', id: q.get('sdkid') || '' });
    else if (/\/api\/v\d\/(shopify_)?pixel(\/track)?\/?$/.test(path)) {
      const j = json(body);
      for (const e of j ? (Array.isArray(j) ? j : Array.isArray(j.batch) ? j.batch : Array.isArray(j.data) ? j.data : [j]) : []) {
        const r = e.properties || e.event_properties || {}, c = Array.isArray(r.contents) ? r.contents[0] || {} : {}, px = e.context?.pixel || j.context?.pixel || {};
        const ev = e.event || e.event_name, eid = e.event_id || r.event_id;
        if (ev) out.hits.push(hit('tiktok', px.code || px.codes || e.pixel_code || j.pixel_code || '', ev, {
          items: has(r.content_id) || has(c.content_id) || has(r.content_ids), value: has(r.value) || has(r.price) || has(c.price), currency: has(r.currency), eid: has(eid),
          ...clean({ event_id: short(eid), content_ids: short(r.content_id ?? r.content_ids ?? c.content_id), items: count(r.contents), value: num(r.value ?? r.price ?? c.price), currency: short(r.currency) }),
        }));
      }
    }
    return out;
  }

  if (h === 'ct.pinterest.com' && /^\/(v3|user)/.test(path) && q.get('event')) {
    const e = q.get('event');
    out.hits.push(hit('pinterest', q.get('tid'), /^pagevisit$/i.test(e) && /product/i.test(q.get('ed') || '') ? 'view_item' : e));
  } else if (h === 'tr.snapchat.com' && !/^\/(config|cm)\b/.test(path)) {
    const j = json(body), b = j ? new URLSearchParams() : formFields(body);
    const list = j ? (Array.isArray(j.req) ? j.req.map((r) => ({ ...j, ...r, ...(r?.t || {}) })) : [j]) : [Object.fromEntries([...q, ...b])];
    for (const e of list) {
      const ev = e.ev || e.event || e.event_name, pid = e.pid || e.pixel_id || q.get('pid') || j?.pid;
      if (typeof ev === 'string' && ev) out.hits.push(hit('snapchat', pid, ev, clean({ content_ids: short(e.e_iids ?? e.item_ids), value: num(e.e_pr ?? e.price), currency: short(e.e_cur ?? e.currency) })));
    }
  } else if (h === 'bat.bing.com' && /^\/action/.test(path)) {
    out.hits.push(hit('bing', q.get('ti'), q.get('evt') === 'custom' ? q.get('ea') : q.get('evt')));
  } else if (h === 'px.ads.linkedin.com' && /^\/collect/.test(path)) {
    out.hits.push(hit('linkedin', q.get('pid'), 'page_view'));
  } else if (/\/gtm\.js$/.test(path) && /^GTM-/.test(q.get('id') || '')) {
    out.loads.push({ p: 'gtm', id: q.get('id') });
    if (!/googletagmanager\.com$/.test(h)) out.server = { type: 'gtm', host: h };
  } else if (/\/gtag\/js$/.test(path) && q.get('id')) {
    const id = q.get('id');
    if (/^AW-/.test(id)) out.loads.push({ p: 'gads', id });
    if (/^G-/.test(id)) out.loads.push({ p: 'ga4', id });
  }
  if (/(^|\.)stape\.(io|net|ai)$/.test(h)) out.server = { type: 'stape', host: h };
  else if (/(^|\.)getelevar\.com$/.test(h)) out.server = { type: 'elevar', host: h };
  else if (/^\/cdn-cgi\/zaraz\//.test(path)) out.server = { type: 'zaraz', host: h };
  else if (/^\/com\.snowplowanalytics\.(snowplow|iglu)\//.test(path)) out.server = { type: 'snowplow', host: h };
  else if (/\/mp\/collect$/.test(path) && !googleGa) out.server = { type: 'mp', host: h };
  return out;
}

/** Signs of a tagging server in an answer from the site's own domain. */
export function readResponse(url, headers = {}, source = '') {
  let u; try { u = new URL(url); } catch { return null; }
  const at = (type) => ({ type, host: u.hostname });
  if (Object.entries(headers).some(([k, v]) => /^x-stape/i.test(k) || (/^(server|via|x-powered-by)$/i.test(k) && /\bstape\b/i.test(v)))) return at('stape');
  // Custom loaders rename gtm.js, so the file is known by its content: Google's container data, served from the site's own domain.
  if (/\bgoogle_tag_manager\b/.test(source) && /"resource":\s*\{\s*"version"/.test(source)) return at('gtm');
  return null;
}

/** What the site asked Meta's tag to send, minus everything that really left the browser. */
export function unsent(hits, calls) {
  const real = hits.filter((h) => h.p === 'meta' && !h.called);
  return calls.filter((c) => !real.some((h) => h.ev === c.ev && (!c.id || h.id === c.id) && ((c.d?.event_id && c.d.event_id === h.d?.event_id) || h.step === c.step)));
}

export function baseDomain(host) {
  const a = host.replace(/^www\./, '').split('.');
  if (a.length <= 2) return a.join('.');
  const cc = a.at(-1).length === 2 && /^(co|com|org|net|gov|edu|ac)$/.test(a.at(-2));
  return a.slice(cc ? -3 : -2).join('.');
}
