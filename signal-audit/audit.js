// Turns a finished scan into a score, a list of issues and the report's tables. Pure functions, no browser access.
import { PLATFORMS, readGcd } from './parse.js';
export const COST = { critical: 25, warning: 10, minor: 3, check: 0 };
const STORE = [['page', 'home', 'Home'], ['product', 'product', 'Product'], ['cart', 'cart', 'Add to cart'], ['checkout', 'checkout', 'Checkout']]; // purchase is never tested, so it has its own section and no part in the score
const LIGHT = { store: ['home', 'product'], lead: ['home', 'contact'] }; // what we open on a site someone compares with
const LEAD = [['page', 'home', 'Home'], ['page', 'contact', 'Contact page'], ['click', 'phone', 'Phone click'], ['click', 'email', 'Email click'], ['click', 'whatsapp', 'WhatsApp click'], ['form', 'form', 'Form sent']];
const NAMES = {
  meta: { page: 'PageView', product: 'ViewContent', cart: 'AddToCart', checkout: 'InitiateCheckout' },
  tiktok: { page: 'Pageview', product: 'ViewContent', cart: 'AddToCart', checkout: 'InitiateCheckout' },
  gads: { page: 'page_view', product: 'view_item', cart: 'add_to_cart', checkout: 'begin_checkout' },
  ga4: { page: 'page_view', product: 'view_item', cart: 'add_to_cart', checkout: 'begin_checkout' },
};
const PLAIN = { page: 'page views', product: 'product views', cart: 'add-to-carts', checkout: 'checkouts' };
const MAIN = ['meta', 'gads', 'tiktok', 'ga4'];
const NOISE = /^(scroll|user_engagement|session_start|first_visit|gtag\.config)$/i;
const list = (a) => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);
const uniq = (a) => [...new Set(a)];
const name = (p) => PLATFORMS[p].name;

// ---- where to fix things, for the platform the site runs on ----
const APPS = {
  Shopify: { meta: 'Facebook & Instagram', tiktok: 'TikTok', gads: 'Google & YouTube', ga4: 'Google & YouTube' },
  WooCommerce: { meta: 'Meta for WooCommerce', tiktok: 'TikTok for WooCommerce', gads: 'Google for WooCommerce', ga4: 'Google Analytics for WooCommerce' },
};
const HELPER = { meta: 'Meta Pixel Helper', tiktok: 'TikTok Pixel Helper', gads: 'Google Tag Assistant', ga4: 'Google Tag Assistant' };
function fixes(s, p, evs, ids, pushed) {
  const id = ids.length ? ` (${ids.join(', ')})` : '', ev = list(evs), app = APPS[s.platform]?.[p], pageOnly = evs.every((e) => e === NAMES[p].page), gtm = s.loads.filter((l) => l.p === 'gtm').map((l) => l.id), out = [];
  if (pageOnly) {
    out.push(`Load the ${name(p)} tag${id} on every page, including the ones we opened.`, `Check that nothing on those pages stops it before it sends ${ev}.`);
  } else if (pushed.length && !gtm.length && s.platform !== 'Shopify') {
    out.push(`No Google Tag Manager runs here, so nothing listens to ${list(pushed)}. Send ${ev} to ${name(p)}${id} from the site code, right where that push happens.`);
  } else if (pushed.length && gtm.length) {
    out.push(`In Google Tag Manager (${gtm.join(', ')}), add a Custom Event trigger for ${list(pushed)}.`, `Attach it to the ${name(p)} tag${id} that sends ${ev}, and read the product details from the ecommerce object.`);
  } else if (s.platform === 'Shopify') {
    out.push(`In Shopify, open Settings > Customer events and check that the ${app} pixel${id} is connected.`, `If you use a custom pixel or theme code instead, make it send ${ev} at this step.`);
  } else if (s.platform === 'WooCommerce') {
    out.push(gtm.length ? `In the GTM4WP plugin, turn on WooCommerce ecommerce tracking so the site pushes this step to the dataLayer. Then send ${ev} from ${gtm.join(', ')}.` : `In the ${app} plugin, check that the connected ID is right${id} and that ${ev} is switched on.`);
  } else {
    out.push(!gtm.length ? `No Google Tag Manager runs here, so send ${ev} to ${name(p)}${id} straight from the site code at this step, with product details, value and currency.` : `Have the website push ${list(evs.map((e) => Object.entries(NAMES[p]).find(([, v]) => v === e)).filter(Boolean).map(([k]) => NAMES.ga4[k]))} to the dataLayer at this step, with items, value and currency.`, ...(gtm.length ? [`Send ${ev} to ${name(p)}${id} from that push in ${gtm.join(', ')}.`] : []));
  }
  out.push(`Repeat the step with ${HELPER[p]} open to confirm it.`);
  return out;
}

/** Code for sites whose Google tag is in the page itself, so there is no Tag Manager to set up. */
function gtagCode(evs) {
  return evs.map((ev) => `gtag('event', '${ev}', {\n  currency: 'USD',\n  value: 25.00,\n  items: [{ item_id: 'SKU_123', item_name: 'Product name', price: 25.00, quantity: 1 }]\n});`).join('\n\n');
}
function clickCode(kinds) {
  const sel = { phone: 'a[href^="tel:"]', email: 'a[href^="mailto:"]', whatsapp: 'a[href*="wa.me"], a[href*="whatsapp.com"]' };
  return `document.addEventListener('click', function (e) {\n${kinds.map((k) => `  if (e.target.closest('${sel[k]}')) gtag('event', '${k}_click');`).join('\n')}\n}, true);`;
}

// ---- Google Tag Manager: installed is not the same as fired ----
export function gtmReport(s, cellsOf) {
  return (s.gtm || []).map((c) => {
    const rows = [];
    for (const p of uniq(c.tags.map((t) => t.p).filter((p) => PLATFORMS[p]))) {
      const tags = c.tags.filter((t) => t.p === p), n = (st) => tags.filter((t) => t.state === st).reduce((a, t) => a + t.n, 0), ids = uniq(tags.filter((t) => t.state === 'live').map((t) => t.id).filter(Boolean));
      const hits = s.hits.filter((h) => h.p === p && h.k !== 'load' && !h.blocked), mine = ids.length ? hits.filter((h) => ids.includes(h.id) || !h.id) : hits, sent = mine.some((h) => !h.called), live = n('live');
      const [status, tone] = live ? (sent ? ['Installed and fired', 'good'] : mine.length ? ['Installed and triggered', 'good'] : hits.length ? ['Installed, but only other IDs fired', 'warn'] : ['Installed, not seen firing', 'warn']) : n('paused') ? (hits.length ? ['Paused here, sent from elsewhere', ''] : ['Paused, not running', 'off']) : hits.length ? ['No trigger here, sent from elsewhere', ''] : ['No trigger, can\'t fire', 'off'];
      rows.push({ p, live, paused: n('paused'), idle: n('idle'), ids, evs: uniq(tags.filter((t) => t.state === 'live').map((t) => t.ev).filter(Boolean)), fired: uniq(mine.map((h) => h.ev)), consent: tags.some((t) => t.state === 'live' && t.consent), status, tone });
    }
    const rest = c.tags.filter((t) => !PLATFORMS[t.p]), types = {};
    for (const t of rest) { const x = (types[t.type] ||= { type: t.type, live: 0, paused: 0, idle: 0 }); x[t.state] += t.n; }
    const sum = (st) => c.tags.filter((t) => t.state === st).reduce((a, t) => a + t.n, 0);
    return { id: c.id, version: c.version, live: sum('live'), paused: sum('paused'), idle: sum('idle'), rows, other: Object.values(types) };
  });
}

// ---- cookies ----
const COOKIE_OWNER = [['ga4', /^(_ga|_gid|FPID|FPLC)/, 'Google Analytics'], ['gads', /^(_gcl_|FPAU)/, 'Google Ads'], ['meta', /^_fb[pc]$/, 'Meta'], ['tiktok', /^(_ttp|_tt_|ttcsid)/, 'TikTok'], ['pinterest', /^_pin_/, 'Pinterest'], ['snapchat', /^_sc/, 'Snapchat'], ['bing', /^_uet/, 'Microsoft Ads']];
export function cookieRows(s) {
  return s.cookies.map((c) => {
    const o = COOKIE_OWNER.find(([, re]) => re.test(c.name)), risk = !c.server && c.days > 7;
    return { name: c.name, p: o?.[0] || '', owner: o?.[2] || 'Tagging server', by: c.server ? 'HTTP server' : 'JavaScript', days: c.days, risk, label: risk ? 'Cut to 7 days' : c.days ? 'Low risk' : 'Ends with the visit' };
  }).sort((a, b) => b.risk - a.risk || a.owner.localeCompare(b.owner));
}

/** Keeps only the steps we also run on a site someone compares with, so both sites are judged on the same pages. */
export function lightView(s) {
  const keep = LIGHT[s.type === 'lead' ? 'lead' : 'store'], on = (x) => keep.includes(x.step);
  return { ...s, light: true, hits: s.hits.filter(on), pushes: (s.pushes || []).filter(on), steps: Object.fromEntries(Object.entries(s.steps).map(([k, v]) => [k, keep.includes(k) || v === 'none' ? v : 'untested'])) };
}

// ---- Google Consent Mode ----
export function consentMode(s) {
  const google = s.hits.filter((h) => h.p === 'gads' || h.p === 'ga4'), sig = google.map((h) => readGcd(h.gcd)).filter(Boolean);
  const defaults = (s.consent || []).filter((c) => c.cmd === 'default'), old = s.consentDefault ? [{ values: s.consentDefault }] : [];
  const all = [...defaults, ...old], vals = Object.assign({}, ...all.filter((d) => d.region).map((d) => d.values), ...all.filter((d) => !d.region).map((d) => d.values));
  const set = all.length > 0 || sig.some((x) => Object.values(x).some((v) => v.set));
  if (!google.length && !all.length) return { status: 'none', label: 'No Google tags seen', tone: '', text: 'We saw no Google events, so there was no consent signal to read.' };
  if (!set) return { status: 'off', label: 'Not configured', tone: 'bad', text: 'No consent default was set, and Google\'s events carried no consent signal.' };
  const v2 = ['ad_user_data', 'ad_personalization'].every((k) => vals[k] || sig.some((x) => x[k].set));
  const deniedPing = google.some(isDenied), denied = Object.values(vals).includes('denied') || sig.some((x) => Object.values(x).some((v) => v.byDefault === 'denied'));
  const shown = Object.entries(vals).map((x) => x.join(' ')).join(', ');
  const kind = deniedPing ? 'Advanced' : s.banner?.seen && denied && !google.some((h) => h.early) ? 'Basic' : denied ? 'Default denied' : 'Default granted';
  const text = { Advanced: 'Google tags load before the choice and send cookieless pings while consent is denied.', Basic: 'Google tags waited for the cookie choice before sending anything.', 'Default denied': 'Consent starts as denied.', 'Default granted': 'Consent starts as granted for our scanner. Regions such as the EU and UK may have a different default.' }[kind];
  return { status: v2 ? 'v2' : 'v1', label: `${kind}${v2 ? ', v2' : ', v2 signals missing'}`, tone: v2 ? 'good' : 'bad', text: text + (v2 ? '' : ' The two newer signals, ad_user_data and ad_personalization, were not set.') + (shown ? ` Defaults: ${shown}.` : '') };
}
// gcs is G1 followed by ads and analytics storage. 0 means denied, so the request sets and reads no cookies.
function isDenied(h) { const m = /^G1([01])([01])/.exec(h.gcs || ''); return !!m && (h.p === 'gads' ? m[1] : m[2]) === '0'; }

// ---- signs of server-side tracking ----
const SIGN = { cookie: 'Cookie set by your server', stape: 'Stape', gtm: 'Google Tag Manager from your own domain', ga4: 'Analytics events to your own domain', meta: 'Meta events to your own domain', mp: 'Analytics server endpoint', snowplow: 'Snowplow collector', capig: 'Conversions API Gateway in the Meta pixel settings', zaraz: 'Cloudflare Zaraz', elevar: 'Elevar' };
export const signName = (t) => SIGN[t] || 'Own-domain Analytics';
/** Whether a cookie came from a server is decided in one place, the cookie list, so no two parts of the report can disagree. Reports without that list keep their own sign. */
function serverSigns(s) {
  const rows = s.cookies || [], byServer = rows.filter((c) => c.server).map((c) => c.name);
  return [...s.servers.filter((x) => x.type !== 'cookie' || !rows.some((c) => c.name === x.host)), ...byServer.map((host) => ({ type: 'cookie', host }))];
}
/** strong: event traffic or a server cookie was seen. tool: the tool is installed, but its server events can't be seen from a browser. dns: only a DNS record points to it. */
export function serverSide(s) {
  const signs = serverSigns(s), strong = signs.filter((x) => /^(cookie|stape|gtm|ga4|meta|mp|snowplow|capig)$/.test(x.type)), tool = signs.filter((x) => /^(zaraz|elevar)$/.test(x.type));
  const dns = (s.dns || []).filter((d) => d.tagging && !d.used && d.who !== 'Google Cloud'), own = s.servers.filter((x) => /^(ga4|meta|gtm)$/.test(x.type)).map((x) => x.host);
  const text = [...strong, ...tool].map((x) => `${signName(x.type)} (${x.host})`).join(', '), extra = dns.length ? ` DNS also points ${dns.map((d) => `${d.host} to ${d.who}`).join(', ')}, but no tracking used it in this scan.` : '';
  const shop = s.platform === 'Shopify' && s.loads.some((l) => l.p === 'meta') ? ' Shopify\'s Meta app can also send server events, depending on its data-sharing setting. That doesn\'t show from outside.' : '';
  if (strong.length || tool.length) return { level: strong.length ? 'strong' : 'tool', strong, tool, dns, own: uniq(own), label: strong.length ? 'Signs found' : 'Server-side tool installed', tone: 'good', text: `${text}.${strong.length ? '' : ' Whether it sends server events shows only in its own settings.'}${extra}` };
  if (dns.length) return { level: 'dns', strong, tool, dns, own: [], label: 'Set up in DNS, not seen in use', tone: '', text: extra.trim().replace('DNS also', 'DNS') };
  return { level: 'none', strong, tool, dns, own: [], label: 'Browser only, from what we see', tone: '', text: `No own tagging domain, Stape, Zaraz, Elevar or server cookie.${s.probes ? ` We also checked ${s.probes} common subdomain names in DNS.` : ''} A direct connection, such as Meta Conversions API, leaves no trace here.${shop}` };
}

// ---- what the tags weigh, and what browsers may block. Neither changes the score. ----
export const WEIGHT = { scripts: [10, 20], kb: [300, 800], load: [2500, 4000], requests: [40, 80] };
export function speedOf(s) {
  const v = s.speed; if (!v) return null;
  const at = (k, n) => (typeof n !== 'number' ? '' : n <= WEIGHT[k][0] ? 'good' : n <= WEIGHT[k][1] ? 'warn' : 'bad'), order = ['', 'good', 'warn', 'bad'];
  const rows = [['scripts', 'Tracking scripts', v.scripts, ''], ['kb', 'Tracking script size', v.kb, ' KB'], ['requests', 'Tracking requests', v.requests, ''], ['load', 'Page load time', v.load, ' ms']].map(([k, title, n, unit]) => ({ k, title, n: n ?? null, unit, tone: at(k, n), limit: WEIGHT[k] }));
  const worst = Math.max(...rows.filter((r) => r.k === 'scripts' || r.k === 'kb').map((r) => order.indexOf(r.tone)));
  return { ...v, rows, tone: order[worst], label: v.scripts ? ['', 'Light', 'Moderate', 'Heavy'][worst] : 'No tracking scripts seen' };
}
export function exposure(s, server, cm, cookies) {
  // An event the site only asked for never left the browser, so it isn't counted here.
  const all = s.hits.filter((h) => h.k !== 'load' && h.via !== 'config'), events = all.filter((h) => !h.called), only = all.length - events.length, direct = events.filter((h) => !h.own).length, capped = cookies.filter((c) => c.risk), out = [];
  if (!events.length) return null; // nothing to base an estimate on
  const vendors = uniq(events.filter((h) => !h.own).map((h) => name(h.p)));
  out.push(direct === events.length ? { hit: 2, title: 'Every event goes straight to the ad platforms', text: `All ${events.length} recorded events were addressed to ${list(vendors)}. Common ad blockers stop requests to these addresses.` }
    : { hit: direct ? 1 : 0, title: direct ? 'Some events use your own domain' : 'Events use your own domain', text: `${events.length - direct} of ${events.length} recorded events went through ${server.own.join(', ') || 'your own domain'}. Ad blockers stop fewer of these, but not none.` });
  out.push(capped.length ? { hit: 1, title: `${capped.length} of ${cookies.length} tracking cookies are set by JavaScript`, text: `Safari can delete these after 7 days: ${capped.map((c) => c.name).join(', ')}.` }
    : { hit: 0, title: cookies.length ? 'No cookie falls under Safari\'s 7-day limit' : 'No tracking cookies seen', text: cookies.length ? 'They are set by a server or already expire within 7 days.' : 'There was nothing for Safari to shorten in this scan.' });
  if (cm.status !== 'none') out.push(cm.status === 'v2' ? { hit: 0, title: 'Consent Mode v2 is set up', text: 'Google can model part of what is lost when a visitor declines cookies.' } : { hit: 1, title: cm.status === 'v1' ? 'Consent Mode has no v2 signals' : 'Consent Mode is not set up', text: 'Google gets no complete consent signal, so it can\'t model visitors in Europe who decline.' });
  if (server.level !== 'none') out.push({ hit: 0, title: server.level === 'strong' ? 'Signs of server-side tracking' : server.label, text: server.text });
  if (only) out[0].text += ` ${only} Meta event${only > 1 ? 's were' : ' was'} only triggered, so ${only > 1 ? 'they aren\'t' : 'it isn\'t'} counted.`;
  const n = out.reduce((a, x) => a + x.hit, 0);
  return { factors: out, level: n >= 4 ? 'High' : n >= 2 ? 'Medium' : 'Low', tone: n >= 4 ? 'bad' : n >= 2 ? 'warn' : 'good' };
}

// ---- the one step we never do ----
function purchase(s, found) {
  if (s.type === 'lead') return null;
  const gtm = uniq(s.loads.filter((l) => l.p === 'gtm').map((l) => l.id)), tags = (s.gtm || []).flatMap((c) => c.tags.filter((t) => t.state === 'live' && /^(purchase|complete_?payment)$/i.test(t.ev) && PLATFORMS[t.p]).map((t) => name(t.p)));
  return { tags: uniq(tags), todo: [
    gtm.length ? `Open ${gtm.join(', ')} in Google Tag Manager Preview, or your platform's own test tool, and place a test order.` : 'Place a test order with your platform\'s test payment method, with Google Tag Assistant open.',
    `Check that one purchase event fires on the thank-you page${found.includes('ga4') ? ', and that Google Analytics DebugView shows it with a transaction ID, value and currency' : ', with an order ID, value and currency'}.`,
    ...(found.includes('meta') ? ['In Meta Events Manager, open Test events. Purchase should arrive once, or as a Browser and Server pair with the same event ID.'] : []),
    ...(found.includes('gads') ? ['In Google Ads, check that the purchase conversion records with the right value.'] : []),
    'Reload the thank-you page. The purchase must not count again.',
  ] };
}

export function audit(raw) {
  const s = { pushes: [], consent: [], loads: [], servers: [], cookies: [], notes: {}, type: 'store', ...raw }, lead = s.type === 'lead', STEPS = (lead ? LEAD : STORE).filter((x) => !s.light || LIGHT[lead ? 'lead' : 'store'].includes(x[1]));
  s.hits = s.hits.map((h) => (h.via === 'config' && h.k !== 'load' ? { ...h, ev: 'gtag.config', k: 'load' } : h)); // reports from before v3
  const live = s.hits.filter((h) => !h.blocked), blockedP = s.blockedPlatforms || [];
  const found = uniq([...s.hits.map((h) => h.p), ...s.loads.map((l) => l.p)]).filter((p) => PLATFORMS[p]);
  // GA4 is live in Tag Manager, no GA4 request left the browser, and its cookies come with signs of a tagging server: most likely the server sends it.
  const server = serverSide(s), ga4Tags = (s.gtm || []).flatMap((c) => c.tags.filter((t) => t.p === 'ga4' && t.state === 'live'));
  const ga4Cookies = s.cookies.filter((c) => /^(FPID|FPLC|_ga($|_))/.test(c.name)).map((c) => c.name);
  const routed = ga4Tags.length > 0 && ga4Cookies.length > 0 && server.strong.some((x) => /^(gtm|ga4|mp|stape)$/.test(x.type) || (x.type === 'cookie' && /^(FPID|FPLC|_ga($|_))/.test(x.host))) && !(s.consentHeld && !s.banner?.accepted) && !blockedP.includes('ga4') && !s.hits.some((h) => h.p === 'ga4');
  if (routed && !found.includes('ga4')) found.push('ga4');
  // A tag that loaded but never sent anything we could see. That may be our view of it, so it is not called broken.
  const silent = found.filter((p) => !blockedP.includes(p) && !s.hits.some((h) => h.p === p));
  // The store is holding tags back until cookies are accepted, and we couldn't accept them. Nothing missing here counts as a fault.
  const held = !!s.consentHeld && !s.banner?.accepted;
  const isClick = (h) => h.k !== 'page' && h.k !== 'load' && !NOISE.test(h.ev);
  const cell = (p, [k, step]) => {
    if (k === 'form') return s.steps[step] === 'none' ? 'absent' : 'untested';
    if (s.steps[step] === 'none') return 'absent';
    if (s.steps[step] !== 'ok') return 'untested';
    if (!found.includes(p)) return 'none';
    if (silent.includes(p)) return 'unverified';
    const mine = (h) => h.p === p && (k === 'click' ? h.step === step && isClick(h) : (h.k === k || (k === 'page' && h.k === 'load')) && (k !== 'page' || !lead || h.step === step));
    if (live.some((h) => mine(h) && !h.called)) return 'seen';
    if (live.some(mine)) return 'called';
    if (s.hits.some((h) => h.blocked && mine(h)) || blockedP.includes(p)) return 'blocked';
    return held ? 'unverified' : k !== 'click' && MAIN.includes(p) ? 'missing' : 'unseen';
  };
  const grid = [...MAIN, ...found.filter((p) => !MAIN.includes(p))].map((p) => ({
    p, found: found.includes(p), silent: silent.includes(p), ids: uniq([...s.hits, ...s.loads, ...(routed && p === 'ga4' ? ga4Tags : [])].filter((x) => x.p === p).map((x) => x.id).filter(Boolean)), cells: STEPS.map((st) => cell(p, st)),
  }));
  const idsOf = (p) => grid.find((g) => g.p === p)?.ids || [];

  const issues = [];
  const add = (sev, p, title, sub, why, todo, evidence, headline, cat = p === 'ga4' ? 'analytics' : 'ads', code = '') => issues.push({ sev, cost: COST[sev], p, title, sub, why, todo, evidence, headline: headline || title, cat, code });
  const direct = !s.loads.some((l) => l.p === 'gtm') && found.includes('ga4'); // Google Analytics sits in the page itself, with no Tag Manager
  const waiting = s.banner?.seen && !s.banner.accepted, gtm = s.loads.filter((l) => l.p === 'gtm').map((l) => l.id);
  const opened = 'Pages opened: ' + STEPS.filter((x) => s.steps[x[1]] === 'ok').map((x) => x[2]).join(', ');
  const adTags = found.filter((p) => p !== 'ga4'), nothing = !found.length && !blockedP.length;

  if (nothing) {
    add(held ? 'check' : 'critical', 'ga4', held ? 'No tags seen while waiting for cookie consent' : 'No tracking tags found', held ? 'could not be verified' : 'nothing is measured', `We saw no analytics or ad tag we know${gtm.length ? `, although Google Tag Manager (${gtm.join(', ')}) is installed` : ''}.` + (waiting ? ' Cookies were not accepted in this scan, which may be the reason.' : ''),
      [gtm.length ? `Open ${gtm.join(', ')} and check that its tags are published and their triggers match this site.` : 'Install Google Analytics 4 first, directly or through Google Tag Manager.', 'Add the tag of each ad platform you pay for.', 'Run this audit again.'], opened, 'No tracking found on this site');
    issues.at(-1).cost = 0;
  } else if (!adTags.length && !blockedP.length) {
    if (lead) add('check', 'meta', 'No ad platform tags found', 'only matters if you run ads', 'Analytics is installed, but no Meta, Google Ads, TikTok or other ad tag. That is fine if you don\'t advertise there.', ['If you run ads, install that platform\'s tag and set up a lead conversion.'], opened);
    else {
      add('critical', 'meta', 'No ad platform tags found', 'nothing to optimise on', 'We saw no Meta, Google Ads, TikTok or other ad tag on the pages we opened. Ads can\'t learn from this store through the browser.',
        [s.platform === 'Shopify' ? 'In Shopify, install the sales channel app of each ad platform you use and connect its pixel.' : 'Install each platform\'s tag through its store plugin or Google Tag Manager.', 'Run this audit again.'], opened, 'No ad tracking found on this store');
      issues.at(-1).cost = 60;
    }
  }
  if (!nothing && !held && !found.includes('ga4') && !blockedP.length) add(lead ? 'warning' : 'check', 'ga4', 'No Google Analytics 4 tag found', 'no independent numbers', 'Without analytics you only have each ad platform\'s own count of its results.', ['Install GA4 directly or through Google Tag Manager.'], opened);

  const waits = found.filter((p) => !blockedP.includes(p) && grid.find((g) => g.p === p)?.cells.includes('unverified'));
  if (held && waits.length) add('check', waits[0], 'Tags are waiting for cookie consent', 'could not be verified', `The store holds back its tags until a visitor agrees to cookies. ${s.banner?.seen ? 'Cookies were not accepted in this scan.' : 'No cookie banner that we could answer appeared for our scanner.'} So we can't say whether these tags work: ${list(waits.map(name))}. Tags that only appear after consent may be missing from this list.`,
    ['Open the store in a private window and check that a cookie banner appears.', 'If none appears in a country where consent is required, your tags stay off for those visitors. Fix the banner first.', 'Accept cookies and repeat the steps with each platform\'s test tool.'], waits.map((p) => `${name(p)} (${idsOf(p).join(', ') || 'no ID'})`).join(', '), 'Your tags are waiting for cookie consent', 'privacy');
  else for (const p of silent) {
    const n = name(p);
    if (p === 'ga4' && routed) {
      add('check', 'ga4', 'GA4 is likely sent through your server', 'not verified in the browser', `Google Analytics is live in your Tag Manager container and its cookies (${list(ga4Cookies)}) are on the site, next to signs of a tagging server. We saw no Analytics request we could read in the browser, so we can't confirm that events arrive. This takes nothing off the score.`,
        ['Open Google Analytics, go to Admin > DebugView or Realtime, and do each step yourself.', 'In your server container, open Preview and check that the GA4 tag fires on every event.'], `GA4 tags live in ${uniq((s.gtm || []).filter((c) => c.tags.some((t) => t.p === 'ga4' && t.state === 'live')).map((c) => c.id)).join(', ')}. Server side: ${server.strong.map((x) => `${signName(x.type)} (${x.host})`).join(', ')}`);
      continue;
    }
    add('check', p, `${n} loaded, but we saw no events from it`, 'could not be verified', `The ${n} tag is installed. No event reached our scanner's network log at any step, so we can't say whether it works. Some tags stay silent for automated visits, and some send events from a server.` + (waiting ? ' Cookies were not accepted in this scan, which may also be the reason.' : ''),
      [`Open the site with ${HELPER[p] || 'the platform\'s own test tool'} and repeat the steps.`, p === 'meta' ? 'In Meta Events Manager, compare Browser and Server events for the last day.' : `Check recent events inside your ${n} account.`], `Tag ID: ${idsOf(p).join(', ') || 'not shown'}. Events seen: 0`);
  }

  // Events that never left the browser are listed as asked for, never as sent. The pixel's own settings say why.
  const asked = live.some((h) => h.p === 'meta' && h.called), confirmed = live.filter((h) => h.p === 'meta' && !h.called && h.k !== 'load'), filtered = (s.metaMatch || []).filter((m) => m.botFilter).map((m) => m.id);
  if (asked) add('check', 'meta', confirmed.length ? 'Some Meta events never left our browser' : 'Confirm that Meta receives your events', filtered.length ? 'Meta\'s bot filter is on' : 'asked for, not sent', `"Triggered" means your website asked Meta's tag to send the event, but no request to Meta left our browser. ${filtered.length ? `The public settings of pixel ${filtered.join(', ')} have Meta's bot filter switched on. It drops events from browsers that identify themselves as automated, and ours does. A normal visitor isn't affected.` : 'We can\'t tell from outside why it held back.'}${confirmed.length ? ` ${confirmed.length} other Meta event${confirmed.length > 1 ? 's' : ''} did leave as real requests.` : ''}`,
    ['Open Meta Events Manager and choose Test events.', 'Do each step yourself and check that the event shows up under Browser.'], uniq(live.filter((h) => h.called).map((h) => `${h.ev} (${h.id || 'no ID'})`)).join(', '));

  const pushedAt = (k) => uniq(s.pushes.filter((x) => x.k === k).map((x) => x.name));
  for (const r of grid.filter((g) => g.found && !g.silent && MAIN.includes(g.p))) {
    const miss = uniq(STEPS.filter((_, i) => r.cells[i] === 'missing').map((x) => x[0]));
    if (!miss.length) continue;
    const n = name(r.p), evs = miss.map((k) => NAMES[r.p][k]), what = list(miss.map((k) => PLAIN[k])), pushed = miss.flatMap(pushedAt);
    const key = miss.includes('product') || miss.includes('cart');
    const sev = r.p === 'gads' ? (miss.length === 1 && miss[0] === 'checkout' ? 'minor' : 'warning') : r.p === 'ga4' ? 'warning' : key && !(asked && r.p === 'meta') ? 'critical' : 'warning';
    const why = {
      meta: 'Facebook and Instagram ads use these events to find customers and to retarget people.',
      tiktok: 'TikTok uses these events to find customers and to build retargeting audiences.',
      gads: 'Google Ads needs these events for dynamic remarketing. If you don\'t run it, this may be fine.',
      ga4: 'Without these events your reports in Google Analytics have gaps.',
    }[r.p];
    const cause = pushed.length ? ` The website did its part: it put ${list(pushed)} in the dataLayer. The tag didn't act on it.${miss.some((k) => !pushedAt(k).length) ? ` It put nothing there for ${list(miss.filter((k) => !pushedAt(k).length).map((k) => PLAIN[k]))}.` : ''}` : s.pushes.some((x) => x.k !== 'other') || (gtm.length && !lead && s.platform !== 'Shopify') ? ' The website put nothing in the dataLayer for this either, so start there.' : '';
    add(sev, r.p, `${n} didn't get ${what}`, 'missing signal', `We did the step in a real browser and ${asked && r.p === 'meta' ? `your site asked ${n} for other events` : `saw other ${n} events`}, but not this one. ${why}${cause}` + (waiting ? ' Cookies were not accepted in this scan, which may be the reason.' : ''),
      fixes(s, r.p, evs, r.ids, pushed), `Tag ID: ${r.ids.join(', ') || 'not shown'}. Not seen: ${evs.join(', ')}. In the dataLayer: ${pushed.join(', ') || 'nothing for this step'}`, `${n} may be missing your ${what}`, undefined, r.p === 'ga4' && direct && !lead && !['Shopify', 'WooCommerce'].includes(s.platform) && evs.some((e) => e !== 'page_view') ? gtagCode(evs.filter((e) => e !== 'page_view')) : '');
  }

  if (lead && !nothing) {
    const label = { phone: 'phone', email: 'email', whatsapp: 'WhatsApp' }, bad = Object.keys(label).filter((k) => s.steps[k] === 'ok' && !live.some((h) => h.step === k && isClick(h)));
    if (bad.length && silent.length < found.length) {
      const t = list(bad.map((k) => label[k])), pushed = uniq(s.pushes.filter((x) => bad.includes(x.step)).map((x) => x.name));
      add('warning', 'ga4', `Clicks on your ${t} link${bad.length > 1 ? 's' : ''} aren't tracked`, 'lost leads', 'We clicked and no platform recorded it. People who contact you this way are invisible to your ads and reports.',
        [...(direct ? [`Your Google tag (${idsOf('ga4').join(', ')}) sits directly in the page, with no Google Tag Manager. Add the code below on every page, after that tag.`, `In Google Analytics, mark ${list(bad.map((k) => `${k}_click`))} as a key event.`] : [`In Google Tag Manager${gtm.length ? ` (${gtm.join(', ')})` : ''}, add a Just Links trigger where Click URL contains ${list(bad.map((k) => ({ phone: 'tel:', email: 'mailto:', whatsapp: 'wa.me' })[k]))}.`, `Send a GA4 event from it, such as ${bad.map((k) => ({ phone: 'phone_click', email: 'email_click', whatsapp: 'whatsapp_click' })[k]).join(' or ')}, and mark it as a key event.`]), 'Import it into Google Ads as a conversion if you run ads there.'], `Clicked: ${t}. Events seen: 0. In the dataLayer: ${pushed.join(', ') || 'nothing'}`, undefined, 'analytics', direct ? clickCode(bad) : '');
    }
  }

  const groups = {};
  for (const h of live.filter((h) => !['other', 'load'].includes(h.k) && MAIN.includes(h.p) && !/^(ccm|collect)$/.test(h.via || ''))) (groups[[h.p, h.id, h.ev, h.step, h.label || '', h.via || '', h.d?.content_ids || h.d?.item_ids || h.d?.first_item || ''].join('|')] ||= []).push(h);
  const dup = {};
  for (const [k, a] of Object.entries(groups)) {
    a.sort((x, y) => x.t - y.t);
    if (a.some((h, i) => i && h.t - a[i - 1].t < 5000)) { const [p, id, ev] = k.split('|'); (dup[p] ||= []).push({ id, ev, n: a.length }); }
  }
  for (const [p, d] of Object.entries(dup)) {
    const n = name(p);
    add('warning', p, `${n} may be counting events twice`, 'possible duplicate', `One action ${live.some((h) => h.p === p && !h.called) ? 'sent' : 'triggered'} the same event more than once within a few seconds. If the platform counts both, your numbers look better than they are.`,
      [s.platform === 'Shopify' ? `Check for the same ID in Settings > Customer events, in the theme code and in ${gtm.length ? gtm.join(', ') : 'any tag manager'}.` : `Check for the same ID in a plugin, in the site code and in ${gtm.length ? gtm.join(', ') : 'any tag manager'}.`, `Confirm in ${n} what was received before you remove a tag.`],
      d.map((x) => `${x.ev} ×${x.n} (${x.id || 'no ID'})`).join(', '), undefined, 'tech');
  }

  const lack = (f) => live.filter((h) => ['meta', 'tiktok', 'ga4'].includes(h.p) && ['product', 'cart', 'checkout'].includes(h.k) && f(h));
  const say = (a) => uniq(a.map((h) => `${name(h.p)} ${h.ev} (${h.id || 'no ID'})`)).join(', ');
  const FIELD = { id: { meta: 'content_ids', tiktok: 'content_id', ga4: 'items[].item_id' }, val: { meta: 'value', tiktok: 'value', ga4: 'value' } };
  const field = (a, f) => uniq(a.map((h) => `${FIELD[f][h.p]} to ${name(h.p)} ${h.ev}`)).map((x) => `Add ${x}.`);
  const noId = lack((h) => !h.items);
  if (noId.length) add('warning', noId[0].p, 'Product IDs are missing from some events', 'weaker product ads', 'Without an ID the platform can\'t tell which product was viewed or added, so catalog ads and product reports suffer.', [...field(noId, 'id'), 'Use the same ID format as your product feed.'], say(noId));
  const noCur = lack((h) => h.value && !h.currency);
  if (noCur.length) add('warning', noCur[0].p, 'Some events have a value but no currency', 'revenue may be misread', 'A price without a currency can be ignored or read in the wrong currency.', [`Add currency, such as USD, to ${list(uniq(noCur.map((h) => `${name(h.p)} ${h.ev}`)))}.`], say(noCur));
  const noVal = lack((h) => h.k === 'cart' && !h.value);
  if (noVal.length) add('minor', noVal[0].p, 'Add-to-cart events have no value', 'less useful for bidding', 'A value helps you compare which carts are worth more.', [...field(noVal, 'val'), 'Send the currency with it.'], say(noVal));

  const social = live.filter((h) => ['meta', 'tiktok'].includes(h.p) && ['product', 'cart', 'checkout'].includes(h.k)), noEid = social.filter((h) => !h.eid);
  if (noEid.length) add('minor', noEid[0].p, 'Some events have no event ID', 'duplicates if you also send from a server', 'Meta and TikTok use the event ID to match a browser event with its server copy. Without it, both can be counted.', [`Add ${list(uniq(noEid.map((h) => (h.p === 'meta' ? 'eventID to the Meta pixel call' : 'event_id to the TikTok pixel call'))))}.`, 'Send the same ID with the matching server event.', 'If you send nothing from a server, you can leave this.'], say(noEid));

  const early = live.filter((h) => h.early && h.k !== 'load' && !((h.p === 'gads' || h.p === 'ga4') && isDenied(h)));
  if (s.banner?.seen && early.length) add('warning', early[0].p, 'Tracking starts before the cookie choice', 'privacy check needed', (early.every((h) => h.called) ? 'A cookie banner was showing, but your site already asked Meta to send events before anyone answered it.' : 'A cookie banner was showing, but tracking left before anyone answered it.') + ' Some regions, such as the EU and UK, generally need consent first. Google pings sent with consent denied are not counted here.',
    ['Set the default consent to denied for regions that need it.', `Let your cookie banner control ${list(uniq(early.map((h) => name(h.p))))}.`, 'Ask your privacy adviser which rules apply to you.'],
    uniq(early.map((h) => `${name(h.p)} ${h.ev}${h.called ? ' (triggered)' : h.gcs ? ` (${h.gcs})` : ''}`)).slice(0, 8).join(', '), undefined, 'privacy');

  const cm = consentMode(s);
  if (cm.status === 'off' || cm.status === 'v1') add('check', 'gads', cm.status === 'off' ? 'Google Consent Mode isn\'t set up' : 'Consent Mode is missing the v2 signals', 'needed for visitors in Europe', `${cm.text} Google asks for these signals to build ad audiences and measure ads for people in the European Economic Area and the UK.`,
    ['If you have visitors there, connect a cookie banner that supports Google Consent Mode v2.', 'Set ad_storage, analytics_storage, ad_user_data and ad_personalization before any Google tag loads.'], uniq(s.hits.filter((h) => h.gcs || h.gcd).map((h) => `gcs ${h.gcs || 'none'}, gcd ${h.gcd || 'none'}`)).slice(0, 3).join('; ') || 'No gcs or gcd on Google\'s events', undefined, 'privacy');

  const cookies = cookieRows(s), short = cookies.filter((c) => c.risk);
  if (short.length) add('minor', 'ga4', 'Safari may drop your tracking cookies after 7 days', `${short.length} cookie${short.length > 1 ? 's' : ''} set by script`, 'Safari limits cookies set by JavaScript to about 7 days, so returning Safari visitors can look new.',
    ['Set these cookies from your own server, for example with server-side Google Tag Manager or Stape.'], short.map((c) => c.name).join(', '), undefined, 'tech');

  // ---- Tag Manager containers and Meta matching, from their public settings files ----
  const containers = gtmReport(s);
  const inits = uniq((s.metaInit || []).flatMap((x) => x.fields)), match = s.metaMatch || [], FIELDS = { em: 'email', ph: 'phone', fn: 'first name', ln: 'last name', ge: 'gender', db: 'birth date', ct: 'city', st: 'state', zp: 'postcode', country: 'country', external_id: 'customer ID' };
  const plain = (a) => list(a.map((k) => FIELDS[k] || k)), offPixels = match.filter((m) => !m.on);
  if (match.length && offPixels.length && !inits.length) add('check', 'meta', 'Meta automatic advanced matching is off', 'fewer matched customers', 'Meta can match more buyers to ads when the pixel may use details people type into your forms, such as an email address. That setting is off for this pixel.',
    ['In Meta Events Manager, open the pixel\'s Settings and turn on Automatic advanced matching.', 'Check that your privacy notice and cookie banner cover it.'], `Pixel: ${offPixels.map((m) => m.id).join(', ')}, from Meta's public settings file`);

  const order = { critical: 0, warning: 1, minor: 2, check: 3 }, prio = { meta: 0, tiktok: 1, gads: 2, ga4: 3 };
  issues.sort((a, b) => order[a.sev] - order[b.sev] || (prio[a.p] ?? 9) - (prio[b.p] ?? 9));
  const lost = issues.reduce((n, i) => n + i.cost, 0);
  const score = s.steps.home === 'ok' && !blockedP.length && !nothing && !held && silent.length < found.length ? Math.max(0, 100 - lost) : null;
  const n = (v) => issues.filter((i) => i.sev === v).length, problems = issues.filter((i) => i.sev !== 'check').length;

  // ---- what the website pushed against what left the browser ----
  const compare = lead ? [] : STORE.slice(1, 4).filter((x) => s.steps[x[1]] === 'ok').map(([k, , title]) => {
    const pushed = pushedAt(k), cells = Object.fromEntries(MAIN.map((p) => [p, cell(p, STORE.find((x) => x[0] === k))])), states = Object.values(cells), miss = states.includes('missing'), sent = states.includes('seen'), seen = sent || states.includes('called');
    return { title, pushed, cells, verdict: pushed.length ? (miss ? 'The site did its part. Check the tag setup.' : sent ? 'Working' : seen ? 'Triggered. Delivery isn\'t confirmed.' : 'Pushed, but no event was seen.') : seen ? (miss ? 'Some tags get this another way. The rest don\'t.' : `${sent ? 'Sent' : 'Triggered'} without the dataLayer, for example by an app.`) : miss ? 'Start with the website: nothing was pushed.' : 'Nothing to compare.' };
  });

  const sentKeys = (k) => uniq(s.hits.filter((h) => h.p === 'meta').flatMap((h) => (h.d?.[k] || '').split(', ')).filter(Boolean));
  // Reports from before v4 kept both kinds of field in one list.
  const autoSent = sentKeys('automatic_matching'), manualSent = sentKeys('manual_matching'), matched = uniq([...sentKeys('matching'), ...autoSent, ...manualSent]);
  const KEYS = ['em', 'ph', 'fn', 'ln', 'ct', 'st', 'zp', 'country', 'external_id'], both = (a) => ({ have: a.map((k) => FIELDS[k] || k), lack: KEYS.filter((k) => !a.includes(k)).map((k) => FIELDS[k]) });
  const manual = uniq([...inits, ...manualSent]), autoKeys = uniq([...match.filter((m) => m.on).flatMap((m) => m.keys), ...autoSent]);
  const matchRows = !found.includes('meta') ? [] : [
    { name: 'Automatic', how: 'Meta\'s tag reads form fields', ...both(autoKeys), status: autoKeys.length ? 'On' : match.length ? 'Off' : 'Not readable', tone: autoKeys.length ? 'good' : match.length ? 'warn' : '', proof: autoSent.length ? 'Seen in a request to Meta' : match.length ? 'From the pixel\'s public settings' : 'We couldn\'t read this pixel\'s settings' },
    { name: 'Manual', how: 'Your site passes them to the pixel', ...both(manual), status: manual.length ? 'Detected' : 'None passed', tone: manual.length ? 'good' : '', proof: manualSent.length ? 'Seen in a request to Meta' : manual.length ? 'Passed when the pixel started' : 'Normal for a visitor who isn\'t signed in' },
  ];
  const metaSeen = live.some((h) => h.p === 'meta');
  const matching = () => {
    const c = (label, tone, text) => ({ title: 'Meta advanced matching', label, tone, text }), on = match.filter((m) => m.on), auto = on.length ? `Meta may match on ${plain(uniq(on.flatMap((m) => m.keys)))} (pixel ${on.map((m) => m.id).join(', ')}).` : '';
    const site = inits.length ? ` Your site also passed ${plain(inits)} itself.` : ' Your site passed no customer details itself, which is normal for a visitor who isn\'t signed in.';
    if (matched.length) return c('Seen', 'good', `Fields sent: ${plain(matched)}. We never keep their values.`);
    if (on.length) return c('Automatic matching is on', 'good', `${auto}${metaSeen ? site : ''} Event Match Quality in Events Manager shows how well it works.`);
    if (inits.length) return c('Set up by your site', 'good', `Your site passes ${plain(inits)} to the pixel. We never keep the values.`);
    if (match.length) return c('Automatic matching is off', 'bad', `Pixel ${offPixels.map((m) => m.id).join(', ')} doesn't use details from your forms, and your site passed none itself.`);
    return c('Not tested', '', found.includes('meta') ? 'We couldn\'t read this pixel\'s settings. Check Event Match Quality in Events Manager.' : 'We found no Meta pixel to check.');
  };
  const cards = [
    { title: 'Server-side tracking', label: server.label, tone: server.tone, text: server.text },
    ...(lead ? [] : [{ title: 'Event IDs for deduplication', label: !social.length ? 'Not tested' : noEid.length ? `Missing on ${noEid.length} of ${social.length} events` : 'Present on every event', tone: !social.length ? '' : noEid.length ? 'bad' : 'good', text: !social.length ? 'We saw no Meta or TikTok shop events to check.' : 'Meta and TikTok need the same ID on the browser event and its server copy.' }]),
    matching(),
    { title: 'Google Consent Mode', label: cm.label, tone: cm.tone, text: cm.text },
  ];
  // ---- four sub-scores: the same issues, counted double because each area holds fewer checks ----
  const sub = (cat) => Math.max(0, 100 - 2 * issues.filter((i) => i.cat === cat).reduce((a, i) => a + i.cost, 0));
  const ran = score !== null, adOk = adTags.some((p) => !silent.includes(p));
  const signals = ['v1', 'v2'].includes(cm.status);
  const subs = [
    { key: 'ads', name: 'Advertising', score: ran && (adOk || (!lead && !adTags.length)) ? sub('ads') : null, none: !adTags.length ? 'No ad tag' : 'Unverified' },
    { key: 'analytics', name: 'Analytics', score: ran && found.includes('ga4') && !silent.includes('ga4') ? sub('analytics') : null, none: found.includes('ga4') ? 'Unverified' : 'No GA4 tag' },
    { key: 'privacy', name: 'Privacy and consent', score: ran && (s.banner?.seen || signals) ? Math.max(0, sub('privacy') - (cm.status === 'v1' ? 20 : 0)) : null, none: 'No consent setup seen' },
    { key: 'tech', name: 'Technical', score: ran ? sub('tech') : null, none: 'Unverified' },
  ];

  // ---- the short version for someone who reads nothing else ----
  const whole = grid.filter((g) => g.found && !silent.includes(g.p) && MAIN.includes(g.p) && g.cells.some((c) => c === 'seen' || c === 'called') && !g.cells.some((c) => ['missing', 'unverified', 'blocked'].includes(c)));
  // "Covers" is a claim about real requests. A platform with a step that was only triggered gets its own, weaker sentence.
  const proven = whole.filter((g) => !g.cells.includes('called')), asks = whole.filter((g) => g.cells.includes('called')), steps = `every step we ${lead ? 'could check' : 'tested'}`;
  const working = [
    ...(proven.length ? [`${list(proven.map((g) => name(g.p)))} ${proven.length > 1 ? 'cover' : 'covers'} ${steps}.`] : []),
    ...asks.map((g) => `Your site triggers ${name(g.p)} at ${steps}, but ${g.cells.includes('seen') ? 'some of those events weren\'t' : 'delivery isn\'t'} confirmed.`),
    ...(social.length && !noEid.length ? [`Every ${list(uniq(social.map((h) => name(h.p))))} shop event ${social.some((h) => h.called) ? 'is given' : 'carries'} an event ID.`] : []),
    ...(cm.status === 'v2' ? ['Google Consent Mode v2 is set up.'] : []),
    ...(server.level === 'strong' ? ['We saw signs of server-side tracking.'] : []),
  ];
  const summary = { working, fix: issues.filter((i) => i.cost).slice(0, 3).map((i) => i.title), check: [...issues.filter((i) => !i.cost).slice(0, 3).map((i) => i.title), lead ? 'Form entries, which we never send' : 'Purchase, which we never make'] };

  // ---- server-side routing, from public DNS ----
  const routes = (s.dns || []).map((d) => ({ ...d, status: d.used && d.tagging ? 'Confirmed' : d.used ? 'In use' : d.who === 'Google Cloud' ? 'Hosted on Google Cloud' : d.tagging ? 'Points to a tagging service' : 'Name only',
    tone: d.used ? 'good' : '', text: d.used && d.tagging ? `Tracking went through this address, and DNS leads to ${d.who}.` : d.used ? `Tracking went through this address. ${d.who ? `It is hosted on ${d.who}.` : d.cname.length ? 'We don\'t know the host behind it.' : 'DNS shows no alias, which is normal behind a proxy such as Cloudflare.'}` : d.who === 'Google Cloud' ? 'Server-side Tag Manager often runs there, but so do other things, and no tracking used it in this scan.' : d.tagging ? `DNS leads to ${d.who}, but we saw no Google tag traffic we could read there.` : 'The name looks like tracking, but we saw no proof that it is.' }));
  return {
    purchase: purchase(s, found), matchRows, server, speed: speedOf(s), exposure: held ? null : exposure(s, server, cm, cookies),
    subs, summary, containers, cookies, routes, score, issues, problems, grid, found, silent, lost, compare, cards, consent: cm, type: s.type, steps: STEPS, counts: { critical: n('critical'), warning: n('warning'), minor: n('minor'), check: n('check') },
    tested: STEPS.filter((x) => s.steps[x[1]] === 'ok').length, testable: STEPS.filter((x) => s.steps[x[1]] !== 'none').length,
    word: score === null ? (nothing ? 'Nothing to score yet' : held ? 'No score: tags are waiting for consent' : 'No score: events couldn\'t be verified') : silent.length ? 'Score covers only the tags we could verify' : score >= 85 && !lead && STEPS.slice(1, 4).some((x) => s.steps[x[1]] !== 'ok') ? 'Healthy so far, but some steps weren\'t tested' : score >= 85 ? 'Your tracking looks healthy' : score >= 60 ? 'Your tracking has gaps' : 'Your tracking needs work',
  };
}
