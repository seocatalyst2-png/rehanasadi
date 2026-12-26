// Reads a published Google Tag Manager container file: which tags are installed, which are paused, and which have no trigger.
const TYPES = {
  googtag: ['', 'Google tag'], gaawe: ['ga4', 'GA4 event'], gaawc: ['ga4', 'GA4 setup'], awct: ['gads', 'Google Ads conversion'], sp: ['gads', 'Google Ads remarketing'], awud: ['gads', 'Google Ads user data'],
  baut: ['bing', 'Microsoft Ads'], bzi: ['linkedin', 'LinkedIn Insight'], pntr: ['pinterest', 'Pinterest'], flc: ['', 'Floodlight counter'], fls: ['', 'Floodlight sales'], ua: ['', 'Universal Analytics (retired)'], hjtc: ['', 'Hotjar'], qpx: ['', 'Quora'], twitter_website_tag: ['', 'X (Twitter)'], html: ['', 'Custom HTML'], img: ['', 'Custom image'],
};
// Parts of GTM that support triggers or cookies. They track nothing by themselves.
const HELPERS = /^(tg|cl|lcl|fsl|hl|evl|sdl|ytl|tl|jel|gclidw|ctguid|asprv|dlm|zone|rem|mf)$/;
const CODE = [['meta', /\bfbq\s*\(|connect\.facebook\.net|facebook\.com\/tr/], ['tiktok', /\bttq\b|analytics\.tiktok\.com/], ['pinterest', /\bpintrk\b|s\.pinimg\.com|ct\.pinterest\.com/], ['snapchat', /\bsnaptr\b|sc-static\.net/], ['bing', /\buetq\b|bat\.bing\.com/], ['linkedin', /_linkedin_partner_id|\blintrk\b|snap\.licdn\.com/], ['ga4', /['"]G-[A-Z0-9]{6,}/], ['gads', /['"]AW-\d{6,}/]];
const vendorOf = (text) => (CODE.find(([, re]) => re.test(text)) || [''])[0];

/** Cuts one JSON value out of a script, starting at its opening brace. */
function jsonAt(src, key) {
  const k = src.indexOf(key); if (k < 0) return null;
  const from = src.indexOf('{', k + key.length); if (from < 0) return null;
  let deep = 0, text = false;
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (text) { if (c === '\\') i++; else if (c === '"') text = false; } else if (c === '"') text = true; else if (c === '{') deep++; else if (c === '}' && !--deep) { try { return JSON.parse(src.slice(from, i + 1)); } catch { return null; } }
  }
  return null;
}

/** Returns { version, tags: [{ p, type, id, ev, state, consent, n }] }, or null if the file can't be read. */
export function readGtm(src) {
  const res = jsonAt(src, '"resource":'); if (!Array.isArray(res?.tags)) return null;
  const perms = jsonAt(src, '"permissions":') || {}, macros = res.macros || [];
  // A setting is either plain text or a pointer to a variable. Only fixed (constant) variables can be read from outside.
  const text = (v) => { if (Array.isArray(v) && v[0] === 'macro') { const m = macros[v[1]]; v = m?.function === '__c' ? m.vtp_value : ''; } return typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, 60) : ''; };
  const fires = new Set((res.rules || []).flatMap((r) => r.filter((x) => x[0] === 'add').flatMap((x) => x.slice(1))));
  // Setup and clean-up tags run because another tag calls them, so they need no trigger of their own.
  for (const t of res.tags) for (const k of ['setup_tags', 'teardown_tags']) for (const x of Array.isArray(t[k]) ? t[k] : []) if (Array.isArray(x)) fires.add(x[1]);
  const out = new Map();
  res.tags.forEach((t, i) => {
    const fn = String(t.function || '').replace(/^__/, ''), paused = fn === 'paused', kind = paused ? String(t.vtp_originalTagType || '') : fn;
    if (HELPERS.test(kind)) return;
    let [p, type] = TYPES[kind] || ['', kind.startsWith('cvt_') ? 'Custom template' : 'Other tag'];
    if (kind.startsWith('cvt_')) p = vendorOf(JSON.stringify(perms['__' + kind] || ''));
    if (kind === 'html' || kind === 'img') p = vendorOf(JSON.stringify(t.vtp_html || t.vtp_url || '').replace(/\\+["']/g, '"'));
    let id = '', ev = ''; const code = kind === 'html' ? JSON.stringify(t.vtp_html || '').replace(/\\+["']/g, '"') : '';
    if (kind === 'googtag') { id = text(t.vtp_tagId); p = /^(G|GT)-/.test(id) ? 'ga4' : /^AW-/.test(id) ? 'gads' : ''; }
    else if (p === 'ga4') { id = text(t.vtp_measurementIdOverride) || text(t.vtp_measurementId); ev = text(t.vtp_eventName); }
    else if (p === 'gads' && t.vtp_conversionId) { id = 'AW-' + text(t.vtp_conversionId).replace(/^AW-/, ''); if (id === 'AW-') id = ''; }
    else if (kind === 'html') id = (code.match({ meta: /fbq\("init",\s*"(\d{8,20})/, tiktok: /ttq\.load\("([A-Z0-9]{12,24})/, ga4: /(G-[A-Z0-9]{6,})/, gads: /(AW-\d{6,})/ }[p] || /$^/) || [])[1] || '';
    else id = text(t.vtp_id) || text(t.vtp_partnerId) || text(t.vtp_pixelId) || text(t.vtp_tagId);
    if (kind === 'html' && p === 'meta') ev = (code.match(/fbq\("track(?:Custom)?",\s*"([\w ]{2,40})/) || [])[1] || '';
    const state = paused ? 'paused' : fires.has(i) ? 'live' : 'idle', consent = Array.isArray(t.consent) && t.consent.length > 1;
    const key = [p, type, id, ev, state, consent].join('|'), old = out.get(key);
    if (old) old.n++; else out.set(key, { p, type, id, ev, state, consent, n: 1 });
  });
  return { version: String(res.version || ''), tags: [...out.values()].slice(0, 150) };
}

/** Meta's own settings file for a pixel says whether automatic advanced matching is on, and for which fields. */
export function readMetaConfig(src, id) {
  if (!/^\d+$/.test(id) || !src.includes(`"${id}"`)) return null;
  const on = new RegExp(`optIn\\("${id}",\\s*"AutomaticMatching",\\s*true\\)`).test(src);
  const keys = (new RegExp(`config\\.set\\("${id}",\\s*"automaticMatching",\\s*\\{"selectedMatchKeys":\\[([^\\]]*)\\]`).exec(src)?.[1].match(/\w+/g) || []).slice(0, 15);
  // The pixel's own list of servers that get a copy of each event (Conversions API Gateway), and Meta's bot filter.
  const gate = new RegExp(`config\\.set\\("${id}",\\s*"openbridge",\\s*(\\{.{0,2000}?\\})\\s*\\);`, 'i').exec(src)?.[1] || '';
  const gateways = [...new Set([...gate.replace(/\\\//g, '/').matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)].map((m) => m[1].toLowerCase()))].slice(0, 3);
  return { on: on && keys.length > 0, keys: on ? keys : [], botFilter: new RegExp(`optIn\\("${id}",\\s*"BotBlocking",\\s*true\\)`).test(src), gateways };
}
