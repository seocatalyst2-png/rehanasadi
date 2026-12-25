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

const hit = (p, id, ev, x = {}) => ({ p, id: id || '', ev: ev || '', k: kindOf(ev), ...x });
const has = (v) => v !== undefined && v !== null && String(v).trim() !== '' && String(v) !== '[]';
const json = (s) => { try { return JSON.parse(s); } catch { return null; } };
const enc = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

/** Returns { hits: [], loads: [], server: null | {type, host} } */
export function parseRequest(url, body = '') {
  const out = { hits: [], loads: [], server: null };
  let u; try { u = new URL(url); } catch { return out; }
  const h = u.hostname, path = u.pathname, q = u.searchParams;

  if (/(^|\.)facebook\.com$/.test(h) && /^\/tr\/?$/.test(path)) {
    const b = new URLSearchParams(json(body) ? '' : body);
    const g = (k) => q.get(k) ?? b.get(k);
    const any = (re) => [...q.keys(), ...b.keys()].some((k) => re.test(k));
    if (g('ev')) out.hits.push(hit('meta', g('id'), g('ev'), {
      items: has(g('cd[content_ids]')) || has(g('cd[contents]')), value: has(g('cd[value]')), currency: has(g('cd[currency]')),
      eid: has(g('eid')), match: any(/^(ud|udff)\[/),
    }));
    return out;
  }
  if (h === 'connect.facebook.net') {
    const m = path.match(/\/signals\/config\/(\d+)/);
    if (m) out.loads.push({ p: 'meta', id: m[1] });
    return out;
  }

  const ads = path.match(/^\/pagead\/(viewthroughconversion|conversion)\/(\d+)/);
  if (ads && /(^|\.)(doubleclick\.net|googleadservices\.com|google\.[a-z.]+)$/.test(h)) {
    const data = Object.fromEntries((q.get('data') || '').split(';').map((s) => s.split('=')).filter((a) => a[0]).map(([k, v]) => [k, enc(v || '')]));
    const label = q.get('label');
    const conv = !!label || (ads[1] === 'conversion' && !(q.get('en') || data.event));
    out.hits.push(hit('gads', 'AW-' + ads[2], conv ? 'conversion' : (q.get('en') || data.event || 'page_view'), {
      label: label || '', value: has(q.get('value')) && q.get('value') !== '0', currency: has(q.get('currency_code')), gcs: q.get('gcs') || '',
    }));
    return out;
  }

  if (/\/g\/collect$/.test(path) && /^G-/.test(q.get('tid') || '')) {
    if (/doubleclick\.net$/.test(h)) return out; // audience copy of an event already counted
    const lines = body && /(^|&|\n)en=/.test(body) ? body.split(/\r?\n/).filter(Boolean) : [''];
    for (const l of lines) {
      const b = new URLSearchParams(l), g = (k) => b.get(k) ?? q.get(k);
      if (g('en')) out.hits.push(hit('ga4', q.get('tid'), g('en'), {
        items: has(g('pr1')), value: has(g('epn.value')) || has(g('ep.value')), currency: has(g('cu')) || has(g('ep.currency')), gcs: q.get('gcs') || '',
      }));
    }
    if (!/(^|\.)(google-analytics\.com|analytics\.google\.com|google\.com)$/.test(h)) out.server = { type: 'ga4', host: h };
    return out;
  }

  if (/(^|\.)tiktok\.com$/.test(h)) {
    if (/\/pixel\/events\.js$/.test(path)) out.loads.push({ p: 'tiktok', id: q.get('sdkid') || '' });
    else if (/\/api\/v2\/pixel(\/track)?\/?$/.test(path)) {
      const j = json(body);
      for (const e of j ? (Array.isArray(j.batch) ? j.batch : [j]) : []) {
        const r = e.properties || {}, c = Array.isArray(r.contents) ? r.contents[0] || {} : {};
        if (e.event) out.hits.push(hit('tiktok', e.context?.pixel?.code || e.context?.pixel?.codes || '', e.event, {
          items: has(r.content_id) || has(c.content_id), value: has(r.value) || has(c.price), currency: has(r.currency), eid: has(e.event_id),
        }));
      }
    }
    return out;
  }

  if (h === 'ct.pinterest.com' && /^\/(v3|user)/.test(path) && q.get('event')) {
    const e = q.get('event');
    out.hits.push(hit('pinterest', q.get('tid'), /^pagevisit$/i.test(e) && /product/i.test(q.get('ed') || '') ? 'view_item' : e));
  } else if (h === 'tr.snapchat.com' && /^\/p\/?$/.test(path)) {
    const j = json(body), b = new URLSearchParams(j ? '' : body);
    const ev = q.get('ev') || b.get('ev') || j?.ev || j?.event;
    if (ev) out.hits.push(hit('snapchat', q.get('pid') || b.get('pid') || j?.pid, ev));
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
  return out;
}

export function baseDomain(host) {
  const a = host.replace(/^www\./, '').split('.');
  if (a.length <= 2) return a.join('.');
  const cc = a.at(-1).length === 2 && /^(co|com|org|net|gov|edu|ac)$/.test(a.at(-2));
  return a.slice(cc ? -3 : -2).join('.');
}
