// Turns a finished scan into a score, a list of issues and a grid. Pure functions, no browser access.
import { PLATFORMS } from './parse.js';
export const COST = { critical: 25, warning: 10, minor: 3 };
export const STEPS = [['page', 'home', 'Home'], ['product', 'product', 'Product'], ['cart', 'cart', 'Add to cart'], ['checkout', 'checkout', 'Checkout'], ['purchase', 'purchase', 'Purchase']];
const NAMES = {
  meta: { page: 'PageView', product: 'ViewContent', cart: 'AddToCart', checkout: 'InitiateCheckout' },
  tiktok: { page: 'Pageview', product: 'ViewContent', cart: 'AddToCart', checkout: 'InitiateCheckout' },
  gads: { page: 'page_view', product: 'view_item', cart: 'add_to_cart', checkout: 'begin_checkout' },
  ga4: { page: 'page_view', product: 'view_item', cart: 'add_to_cart', checkout: 'begin_checkout' },
};
const PLAIN = { page: 'page views', product: 'product views', cart: 'add-to-carts', checkout: 'checkouts' };
const list = (a) => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);
const uniq = (a) => [...new Set(a)];

export function audit(s) {
  const live = s.hits.filter((h) => !h.blocked);
  const found = uniq([...s.hits.map((h) => h.p), ...s.loads.map((l) => l.p)]).filter((p) => PLATFORMS[p]);
  const main = ['meta', 'gads', 'tiktok', 'ga4'];
  const cell = (p, [k, step]) => {
    if (k === 'purchase') return 'untested';
    if (s.steps[step] !== 'ok') return 'untested';
    if (!found.includes(p)) return 'none';
    if (live.some((h) => h.p === p && h.k === k)) return 'seen';
    if (s.hits.some((h) => h.p === p && h.k === k && h.blocked) || (s.blockedPlatforms || []).includes(p)) return 'blocked';
    return main.includes(p) ? 'missing' : 'unseen';
  };
  const grid = [...main, ...found.filter((p) => !main.includes(p))].map((p) => ({
    p, found: found.includes(p), ids: uniq([...s.hits, ...s.loads].filter((x) => x.p === p).map((x) => x.id).filter(Boolean)), cells: STEPS.map((st) => cell(p, st)),
  }));

  const issues = [];
  const add = (sev, p, title, sub, why, todo, evidence, headline) => issues.push({ sev, cost: COST[sev], p, title, sub, why, todo, evidence, headline: headline || title });
  const waiting = s.banner?.seen && !s.banner.accepted;

  if (!found.some((p) => p !== 'ga4') && !(s.blockedPlatforms || []).length) {
    add('critical', 'meta', 'No ad platform tags found', 'nothing to optimise on', 'We saw no Meta, Google Ads, TikTok or other ad tag on the pages we opened. Ads can\'t learn from this site through the browser.',
      ['Decide which ad platforms you run or plan to run.', 'Install each platform\'s tag through your store app or Google Tag Manager.', 'Run this audit again.'], 'Pages opened: ' + Object.keys(s.steps).filter((k) => s.steps[k] === 'ok').join(', '), 'No ad tracking found on this site');
    issues.at(-1).cost = 60;
  }
  for (const r of grid.filter((g) => g.found && main.includes(g.p))) {
    const miss = STEPS.filter((_, i) => r.cells[i] === 'missing').map((x) => x[0]);
    if (!miss.length) continue;
    const n = PLATFORMS[r.p].name, evs = miss.map((k) => NAMES[r.p][k]), what = list(miss.map((k) => PLAIN[k]));
    const key = miss.includes('product') || miss.includes('cart');
    const sev = r.p === 'gads' ? (miss.length === 1 && miss[0] === 'checkout' ? 'minor' : 'warning') : r.p === 'ga4' ? 'warning' : key ? 'critical' : 'warning';
    const why = {
      meta: 'Facebook and Instagram ads use these events to find buyers and to retarget people by product.',
      tiktok: 'TikTok uses these events to find buyers and to build retargeting audiences.',
      gads: 'Google Ads needs these events for dynamic remarketing. If you don\'t run it, this may be fine.',
      ga4: 'Without these events your funnel reports in Google Analytics have gaps.',
    }[r.p];
    add(sev, r.p, `${n} didn't get ${what}`, 'missing signal', `We did the step in a real browser, but no matching ${n} request left the page. ${why}` + (waiting ? ' Cookies were not accepted in this scan, which may be the reason.' : ''),
      [`Repeat the step yourself and look for ${list(evs)} in the browser's Network tab.`, `Check that the ${n} app or tag is set to send ${evs.length > 1 ? 'these events' : 'this event'}.`, 'Test again with cookies accepted, then declined.'],
      `Tag ID: ${r.ids.join(', ') || 'not shown'}. Not seen: ${evs.join(', ')}`, `${n} may be missing your ${what}`);
  }

  const groups = {};
  for (const h of live.filter((h) => h.k !== 'other' && main.includes(h.p))) (groups[[h.p, h.id, h.ev, h.step, h.label || ''].join('|')] ||= []).push(h);
  const dup = {};
  for (const [k, a] of Object.entries(groups)) {
    a.sort((x, y) => x.t - y.t);
    if (a.some((h, i) => i && h.t - a[i - 1].t < 5000)) { const [p, id, ev] = k.split('|'); (dup[p] ||= []).push({ id, ev, n: a.length }); }
  }
  for (const [p, d] of Object.entries(dup)) {
    const n = PLATFORMS[p].name;
    add('warning', p, `${n} may be counting events twice`, 'possible duplicate', 'One action sent the same event more than once within a few seconds. If the platform counts both, your numbers look better than they are.',
      ['Do one action, such as a single add to cart, and count the matching requests.', 'Look for the same tag installed twice, for example in the theme and in an app.', `Confirm in ${n} what was received before you remove a tag.`],
      d.map((x) => `${x.ev} ×${x.n} (${x.id || 'no ID'})`).join(', '));
  }

  const lack = (f) => live.filter((h) => ['meta', 'tiktok', 'ga4'].includes(h.p) && ['product', 'cart', 'checkout'].includes(h.k) && f(h));
  const say = (a) => uniq(a.map((h) => `${PLATFORMS[h.p].name} ${h.ev}`)).join(', ');
  const noId = lack((h) => !h.items);
  if (noId.length) add('warning', noId[0].p, 'Product IDs are missing from some events', 'weaker product ads', 'Without an ID the platform can\'t tell which product was viewed or added, so catalog ads and product reports suffer.',
    ['Add the product or variant ID to each event listed below.', 'Use the same ID format as your product feed.'], say(noId));
  const noCur = lack((h) => h.value && !h.currency);
  if (noCur.length) add('warning', noCur[0].p, 'Some events have a value but no currency', 'revenue may be misread', 'A price without a currency can be ignored or read in the wrong currency.', ['Send the currency code, such as USD, with every value.'], say(noCur));
  const noVal = lack((h) => h.k === 'cart' && !h.value);
  if (noVal.length) add('minor', noVal[0].p, 'Add-to-cart events have no value', 'less useful for bidding', 'A value helps you compare which carts are worth more.', ['Send value and currency with each add to cart.'], say(noVal));

  const early = live.filter((h) => h.early);
  if (s.banner?.seen && early.length) add('warning', early[0].p, 'Tracking starts before the cookie choice', 'privacy check needed', 'A cookie banner was showing, but tracking requests left before anyone answered it. Some regions, such as the EU and UK, generally need consent first. Google requests can be cookieless pings when consent is denied, so check those before you act.',
      ['Set the default consent to denied for regions that need it.', 'Let your cookie banner update consent after the visitor chooses.', 'Ask your privacy adviser which rules apply to you.'],
      uniq(early.map((h) => `${PLATFORMS[h.p].name} ${h.ev}${h.gcs ? ` (${h.gcs})` : ''}`)).slice(0, 8).join(', '));

  const short = s.cookies.filter((c) => !c.server && c.days > 7);
  if (short.length) add('minor', 'ga4', 'Safari may drop your tracking cookies after 7 days', `${short.length} cookies set by script`, 'Safari limits cookies set by JavaScript to about 7 days, so returning Safari shoppers can look new.',
    ['Set these cookies from your own server, for example with server-side Google Tag Manager or Stape.'], short.map((c) => c.name).join(', '));

  const order = { critical: 0, warning: 1, minor: 2 }, prio = { meta: 0, tiktok: 1, gads: 2, ga4: 3 };
  issues.sort((a, b) => order[a.sev] - order[b.sev] || (prio[a.p] ?? 9) - (prio[b.p] ?? 9));
  const lost = issues.reduce((n, i) => n + i.cost, 0);
  const score = s.steps.home === 'ok' && !(s.blockedPlatforms || []).length ? Math.max(0, 100 - lost) : null;
  const count = (v) => issues.filter((i) => i.sev === v).length;
  return {
    score, issues, grid, found, lost, counts: { critical: count('critical'), warning: count('warning'), minor: count('minor') },
    tested: STEPS.filter((x) => s.steps[x[1]] === 'ok').length,
    word: score === null ? 'No score yet' : score >= 85 ? 'Your tracking looks healthy' : score >= 60 ? 'Your tracking has gaps' : 'Your tracking needs work',
  };
}
