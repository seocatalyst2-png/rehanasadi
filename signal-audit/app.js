import { scan } from './scan.js';
import { audit, lightView, signName, COST } from './audit.js';
import { PLATFORMS } from './parse.js';

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const logo = (p) => `<img src="logos/${(PLATFORMS[p] || PLATFORMS.ga4).logo}" alt="${esc(PLATFORMS[p]?.name)}">`;
// The page around the tool shows its own heading and help text only on the start screen, so it is told which screen is open.
const show = (id, focus) => { for (const x of ['start', 'progress', 'report']) $(x).hidden = x !== id; scrollTo(0, 0); if (parent !== window) parent.postMessage({ signalAuditView: id }, location.origin); if (focus) document.querySelector(`#${id} h1`)?.focus({ preventScroll: true }); };
const plural = (n, w, many = w + 's') => `${n} ${n === 1 ? w : many}`;
const date = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
let current = null;

const FLOW = {
  auto: [['home', 'Opening the homepage'], ['x', 'Checking each step'], ['report', 'Scoring the results']],
  store: [['home', 'Opening the homepage'], ['product', 'Viewing a product'], ['cart', 'Adding it to the cart'], ['checkout', 'Opening checkout'], ['report', 'Scoring the results']],
  light: [['home', 'Opening the homepage'], ['product', 'Opening one more page'], ['report', 'Comparing both sites']],
  lead: [['home', 'Opening the homepage'], ['clicks', 'Trying the contact links'], ['contact', 'Opening the contact page'], ['report', 'Scoring the results']],
};
let flow = 'auto', began = 0, reach = 3, ticking;
const wait = (n) => (n < 60 ? plural(n, 'second') : `${Math.floor(n / 60)} min ${n % 60} s`);
function bar(n) { reach = Math.max(reach, n); $('pbar').firstElementChild.style.width = reach + '%'; $('pbar').setAttribute('aria-valuenow', Math.round(reach)); }
function clock(on) {
  clearInterval(ticking); if (!on) return;
  began = Date.now(); reach = 0; bar(3); $('ptime').textContent = wait(0);
  ticking = setInterval(() => { $('ptime').textContent = wait(Math.round((Date.now() - began) / 1000)); bar(reach + (94 - reach) * 0.02); }, 1000); // creeps on, so a slow step doesn't look stuck
}
function stage(name) {
  if (name === 'queue') { $('plist').innerHTML = '<li class="now"><span>Waiting for a free scanner</span><span>Usually under 30 seconds</span></li>'; return; }
  if (name.startsWith('type:')) { flow = name.slice(5); return; }
  const at = FLOW[flow].findIndex((s) => s[0] === name); if (at < 0) return;
  bar((at / FLOW[flow].length) * 100);
  $('plist').innerHTML = FLOW[flow].map(([, t], i) => `<li class="${i < at ? 'done' : i === at ? 'now' : ''}"><span>${t}</span>${i < at ? '<span>Done</span>' : i === at ? '<span>Working</span>' : ''}</li>`).join('');
}
// Asks the server how many audits are left, so the page never says something the server doesn't enforce.
async function allowance() {
  try { const a = await (await fetch('/api/scan', { cache: 'no-store' })).json(); $('left').textContent = a.message || `You have ${plural(a.left, 'free audit')} left today.`; } catch { $('left').textContent = ''; }
}
const colour = (n) => (n >= 85 ? '#15803d' : n >= 60 ? '#d97706' : '#dc2626');
const subScore = (x) => `<div><span>${x.name}</span><b>${x.score ?? '–'}</b>${x.score === null ? `<small>${x.none}</small>` : `<i class="meter" aria-hidden="true"><i style="width:${x.score}%;background:${colour(x.score)}"></i></i>`}</div>`;
const LABEL = { seen: 'Seen', missing: 'Missing', unseen: 'Not seen', untested: 'Untested', none: 'No tag', blocked: 'Blocked', unverified: 'Unverified', called: 'Triggered', absent: 'None here' };
const SIGN = { seen: '✓', missing: '✕', unseen: '–', untested: '–', none: '·', blocked: '!', unverified: '?', called: '↗', absent: '·' };
const chip = (c) => `<span class="c ${c}"><i aria-hidden="true">${SIGN[c]}</i><span>${LABEL[c]}</span></span>`;
const legend = (r) => { const on = new Set(r.grid.flatMap((g) => g.cells)); return `<p class="legend" aria-hidden="true">${['seen', 'called', 'missing', 'unverified', 'untested', 'none'].filter((k) => on.has(k) || (k === 'untested' && on.has('unseen'))).map((k) => `<span>${SIGN[k]} ${k === 'untested' && on.has('unseen') ? 'Untested or not seen' : LABEL[k]}</span>`).join('')}</p>`; };
const gridTable = (r) => `<div class="scroll"><table class="grid"><thead><tr><th scope="col">Platform</th>${r.steps.map((x) => `<th scope="col">${x[2]}</th>`).join('')}</tr></thead><tbody>${r.grid.map((g) => `<tr><th scope="row"><span class="pf">${logo(g.p)}${PLATFORMS[g.p].name}</span></th>${g.cells.map((c) => `<td>${chip(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${legend(r)}`;
// One row per event. Google sends the same event by more than one route, so copies are folded into one row with a count.
const folded = (hits) => { const m = new Map(); for (const h of hits) if (h.k !== 'load' && h.via !== 'config') { const k = [h.step, h.p, h.ev, h.id, h.p === 'gads' ? h.label : JSON.stringify(h.d || {})].join('|'), o = m.get(k); if (o) { o.n++; if (Object.keys(h.d || {}).length > Object.keys(o.h.d || {}).length) o.h = h; } else m.set(k, { h, n: 1 }); } return [...m.values()]; };
const params = (h) => Object.entries(h.d || {}).map(([k, v]) => `<span class="kv"><b>${esc(k)}</b> ${esc(v)}</span>`).join('') || '<span class="mute">None captured</span>';
const events = (a, stepName) => `<div class="scroll"><table class="data"><thead><tr><th scope="col">Step</th><th scope="col">Platform</th><th scope="col">Event</th><th scope="col">Tag ID</th><th scope="col">Parameters</th></tr></thead><tbody>${folded(a).map(({ h, n }) => `<tr><td>${esc(stepName(h.step))}</td><td>${esc(PLATFORMS[h.p].name)}</td><td>${esc(h.ev)}${h.blocked ? ' (blocked)' : h.called ? ' (triggered)' : ''}${n > 1 ? ` <span class="mute">×${n}</span>` : ''}</td><td>${esc(h.id)}</td><td>${params(h)}</td></tr>`).join('')}</tbody></table></div>`;

const load = async () => { try { return JSON.parse(localStorage.getItem('audits')) || []; } catch { return []; } };
const save = (a) => { try { localStorage.setItem('audits', JSON.stringify(a)); } catch {} };
async function history() {
  const a = await load(); $('past').hidden = !a.length;
  $('history').innerHTML = a.map((s, i) => { const r = audit(s); return `<div><button class="open" data-i="${i}"><b>${r.score ?? '–'}</b><span>${esc(s.site)}<br><small class="mute">${date(s.startedAt)}, ${plural(r.problems, 'issue')}</small></span></button><button class="del" data-del="${i}" aria-label="Delete the ${esc(s.site)} audit">Delete</button></div>`; }).join('');
}
$('history').onclick = async (e) => {
  const o = e.target.closest('[data-i]'), d = e.target.closest('[data-del]'), a = await load();
  if (o) render(a[+o.dataset.i]);
  if (d) {
    const [s] = a.splice(+d.dataset.del, 1); save(a); history();
    if (s?.id && s.key) fetch('/api/report/' + s.id, { method: 'DELETE', headers: { 'x-report-key': s.key } }).catch(() => {}); // the shared copy goes too
  }
};

$('form').onsubmit = async (e) => {
  e.preventDefault(); $('error').hidden = true;
  $('ptitle').textContent = 'Scanning ' + $('url').value.trim().replace(/^https?:\/\//, ''); flow = document.querySelector('[name=type]:checked').value; clock(true); stage('home'); show('progress', true);
  try {
    let product = $('product').value.trim(); if (product && !/^(https?:\/\/|\/)/.test(product)) product = 'https://' + product;
    const s = await scan($('url').value, { accept: $('accept').checked, checkout: $('checkout').checked, product, type: document.querySelector('[name=type]:checked').value }, stage);
    const other = $('rival').value.trim();
    if (other && s.id) {
      $('ptitle').textContent = 'Scanning ' + other.replace(/^https?:\/\//, ''); flow = 'light'; clock(true); stage('home');
      try { s.rival = await scan(other, { accept: $('accept').checked, compare: true, with: s.id, key: s.key, type: s.type }, (n) => n.startsWith('type:') || stage(n)); } catch (err) { s.rivalError = err.message; }
    }
    save([s, ...(await load())].slice(0, 30));
    render(s);
  } catch (err) { show('start'); $('url').focus(); $('error').textContent = /Invalid URL/.test(err.message) ? 'That address doesn\'t look right. Try something like yourwebsite.com.' : err.message; $('error').hidden = false; }
  clock(false); allowance();
};

const block = (title, state, html) => `<details><summary><h3>${title}</h3><span class="st">${state}</span></summary>${html}</details>`;
function render(s) {
  current = s;
  const r = audit(s), top = r.issues[0], sc = r.score, C = 2 * Math.PI * 52, bench = s.bench, kind = s.type === 'lead' ? 'lead-gen sites' : 'online stores';
  const lead = r.type === 'lead', stepName = (k) => (r.steps.find((x) => x[1] === k) || [0, 0, k])[2];
  const got = (p) => r.grid.find((x) => x.p === p).cells.filter((c) => c === 'seen' || c === 'called').length;
  const srv = [...r.server.strong, ...r.server.tool].map((x) => ({ n: signName(x.type), d: x.host }));
  const untested = lead ? [...(s.notes.contact ? [['Contact page', s.notes.contact]] : []), ['Form sent', s.notes.form], ['Server delivery', 'Whether each platform received server events needs account access.']] : [...['product', 'cart', 'checkout'].filter((k) => s.steps[k] !== 'ok').map((k) => [{ product: 'Product page', cart: 'Add to cart', checkout: 'Checkout' }[k], s.notes[k] || 'An earlier step stopped the scan.']), ['Server delivery', 'Whether Meta, TikTok or Google received server events, and removed duplicates, needs account access.']];
  if (!s.banner.seen) untested.push(['Cookie choice', 'No cookie banner appeared for our scanner, which visits from a server. Shoppers in other countries may see one.']);
  const risky = r.cookies.filter((c) => c.risk).length, all = folded(s.hits), order = ['ga4', 'gads', 'meta', 'tiktok'], own = new URLSearchParams(location.search).has('r'), waits = !!s.consentHeld && !s.banner?.accepted;

  $('report').innerHTML = `<div class="wrap">
<header class="rhead"><div class="who">${s.platform === 'Shopify' ? '<span class="tile"><img src="logos/shopify.svg" alt=""></span>' : ''}<div><b>${esc(s.site)}</b><span class="mute">${esc(s.platform || (lead ? 'Lead-gen website' : 'Online store'))}, scanned ${date(s.startedAt)}</span></div></div>
<div class="tools">${s.id ? '<button class="btn primary" id="share">Copy share link</button>' : ''}<button class="btn" id="print">Export PDF</button>${s.id ? '<button class="btn" id="mail">Email it</button>' : ''}<button class="btn" id="csv">Download data</button><button class="btn" id="again">${own ? 'Audit your own site' : 'New audit'}</button></div></header>

<section class="hero" id="s-top"><div class="card verdict"><div class="score"><div class="ring" role="img" aria-label="${sc === null ? 'No score' : `Score ${sc} out of 100`}"><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52"/>${sc ? `<circle class="v" style="stroke:${colour(sc)}" cx="60" cy="60" r="52" stroke-dasharray="${C * sc / 100} ${C}"/>` : ''}</svg><div><b>${sc ?? '–'}</b>out of 100</div></div>
<div><div class="found">${plural(r.problems, 'issue')} found</div><span class="mute">${r.word}</span><div class="chips">${r.counts.critical ? `<span class="pill critical">${r.counts.critical} critical</span>` : ''}${r.counts.warning ? `<span class="pill warning">${plural(r.counts.warning, 'warning')}</span>` : ''}${r.counts.minor ? `<span class="pill">${r.counts.minor} minor</span>` : ''}${r.counts.check ? `<span class="pill check">${r.counts.check} to check</span>` : ''}</div></div></div>
<h1 tabindex="-1">${esc(top ? top.headline : 'No tracking problems seen in this scan')}</h1><p class="mute">${esc(top ? top.why : `Every step we tested sent its events. ${lead ? 'Form entries' : 'Purchase'} and server delivery still need their own test.`)}</p>
${bench ? `<p class="bench">${bench.percent === null ? `Benchmark starts once ${bench.need} other ${kind} have been scanned (${bench.n} so far).` : `Scores higher than ${bench.percent}% of ${bench.n} other scanned ${kind}.`}</p>` : ''}</div>
<div class="card"><h2 style="font-size:20px">Where your signals reach</h2><p class="hint">${r.tested} of ${r.testable} steps were tested.${s.auto ? ` We treated this as ${lead ? 'a lead-gen website' : 'an online store'}.` : ''}</p>${gridTable(r)}${r.purchase ? '<p class="buy"><span><b>Purchase</b> Not placed on live stores, and not part of the score.</span><button type="button" data-go="s-buy">How to test it</button></p>' : ''}
<div class="subs">${r.subs.map((x) => subScore(x)).join('')}</div></div></section>
${s.blocked ? `<p class="alert">${s.blocked} tracking requests were blocked in your browser, probably by an ad blocker. Turn it off and scan again for a fair result.</p>` : ''}${s.rivalError ? `<p class="alert">We couldn't compare with the other site: ${esc(s.rivalError)}</p>` : ''}
<nav class="jump" aria-label="Report sections">${[['s-sum', 'In short'], ...(s.rival ? [['s-vs', 'Comparison']] : []), ['s-iss', 'Issues and fixes'], ...(r.compare.length ? [['s-dl', 'Website or tag']] : []), ['s-set', 'Setup quality'], ...(r.purchase ? [['s-buy', 'Purchase']] : []), ...(r.speed || r.exposure ? [['s-perf', 'Speed and signal loss']] : []), ['s-tech', 'Technical details']].map(([id, t]) => `<button type="button" data-go="${id}">${t}</button>`).join('')}</nav>

<section class="sec sum" id="s-sum" style="padding-top:36px"><h2>In short</h2><div class="boxes">${[['Working', r.summary.working, 'good', 'Nothing we could confirm yet.'], ['Fix first', r.summary.fix, 'bad', 'Nothing broken in this scan.'], ['Still to check', r.summary.check, 'look', 'Nothing.']].map(([t, a, c, none]) => `<div class="q ${a.length || c === 'look' ? c : ''}"><b>${t}</b>${a.length ? `<ul>${a.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : `<p>${none}</p>`}</div>`).join('')}</div></section>
${s.rival ? versus(s) : ''}
<section class="sec" id="s-iss"><h2>${r.issues.length ? r.problems ? `${plural(r.problems, 'issue')}, worst first` : 'Nothing broken, a few things to check' : 'No issues found'}</h2><p class="mute">These are likely problems seen from the browser. Confirm each one before you change a tag.</p>
<div class="issues">${r.issues.map((x, i) => `<article class="issue"><h3><button aria-expanded="${!i}" aria-controls="b${i}" data-t="${i}"><span class="tile">${logo(x.p)}</span><span class="t">${esc(x.title)}<span class="meta"><span class="pill ${x.sev}">${x.sev === 'check' ? 'To check' : x.sev[0].toUpperCase() + x.sev.slice(1)}</span><small>${esc(x.sub[0].toUpperCase() + x.sub.slice(1))}</small></span></span><span class="pts">${x.cost ? `−${x.cost} pts` : ''}</span><span class="pm" aria-hidden="true">${i ? '+' : '−'}</span></button></h3><div class="body" id="b${i}"${i ? ' hidden' : ''}><p>${esc(x.why)}</p><div class="todo"><b>What to do</b><ol>${x.todo.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>${x.code ? `<pre tabindex="0"><code>${esc(x.code)}</code></pre>` : ''}</div><p class="ev">Evidence: ${esc(x.evidence)}</p>${all.some(({ h }) => h.p === x.p) ? `<details class="drawer"><summary>Captured ${esc(PLATFORMS[x.p].name)} events (${all.filter(({ h }) => h.p === x.p).length})</summary>${events(s.hits.filter((h) => h.p === x.p), stepName)}</details>` : ''}<button class="btn copy" data-c="${i}">Copy for my developer</button></div></article>`).join('')}</div>
<details class="how"><summary>How the score works</summary><div>You start at 100. A critical issue takes off ${COST.critical} points, a warning ${COST.warning} and a minor issue ${COST.minor}. Things to check cost nothing, and neither do steps we couldn't test. ${lead ? '' : 'Purchase is left out completely, because we never place an order on a live store. '}Tag weight and signal-loss exposure don\'t change the score either. ${lead ? '' : 'A store with no ad tag at all loses 60. '}The four area scores count the same issues double, because each area holds fewer checks.</div></details>
<div class="card cta"><div><h3>Want these fixed for you?</h3><p>I check your accounts by hand, fix the setup and test every event, including purchases and server events.</p></div><a class="btn primary" href="/audit#request-audit" target="_top">Request a full audit <span class="arr" aria-hidden="true">→</span></a></div></section>
${r.compare.length ? `<section class="sec" id="s-dl"><h2>Website or tag: where it breaks</h2><p class="mute">The dataLayer is what your website announces. The other columns are what each tag then sent.</p><div class="scroll"><table class="data"><thead><tr><th scope="col">Step</th><th scope="col">In the dataLayer</th>${order.map((p) => `<th scope="col">${PLATFORMS[p].name}</th>`).join('')}<th scope="col">What it means</th></tr></thead><tbody>${r.compare.map((c) => `<tr><th scope="row">${c.title}</th><td>${c.pushed.length ? esc(c.pushed.join(', ')) : '<span class="mute">Nothing</span>'}</td>${order.map((p) => `<td>${chip(c.cells[p])}</td>`).join('')}<td>${c.verdict}</td></tr>`).join('')}</tbody></table></div></section>` : ''}
<section class="sec" id="s-set"><h2>Setup quality</h2><div class="boxes">${r.cards.map((c) => `<div class="q ${c.tone}"><span class="mute">${c.title}</span><b>${esc(c.label)}</b><p>${esc(c.text)}</p></div>`).join('')}</div></section>
${r.purchase ? `<section class="sec" id="s-buy"><h2>Purchase: test this one yourself</h2><p class="mute">Not placed on live stores. A test order would create a real order and send a false sale to your ad accounts, so this step is outside the tested steps and never lowers the score.</p><div class="card steps">${r.purchase.tags.length ? `<p>Your published Tag Manager container holds an active purchase tag for ${esc(r.purchase.tags.join(', '))}. We haven't seen it fire.</p>` : ''}<ol>${r.purchase.todo.map((t) => `<li>${esc(t)}</li>`).join('')}</ol></div></section>` : ''}
${r.speed || r.exposure ? `<section class="sec" id="s-perf"><h2>Performance and signal-loss exposure</h2><p class="mute">Both parts come only from what this scan recorded. Neither changes the score.</p><div class="duo">${speedCard(r.speed, waits)}${exposureCard(r.exposure, s, waits)}</div></section>` : ''}

<section class="sec" id="s-tech"><h2>Technical details</h2><p class="mute">The evidence behind the report. Open what you need, or hand it to your developer.</p><div class="tech">
${r.containers.map(gtmTable).join('')}
${r.matchRows.length ? block('Meta advanced matching', r.matchRows.map((m) => `${m.name}: ${m.status.toLowerCase()}`).join(', '), `<p class="mute">Meta uses these customer details to match events to people. We list field names only and never keep their values.</p><div class="scroll"><table class="data"><thead><tr><th scope="col">Type</th><th scope="col">Status</th><th scope="col">Detected</th><th scope="col">Missing</th><th scope="col">How we know</th></tr></thead><tbody>${r.matchRows.map((m) => `<tr><th scope="row">${m.name}<br><span class="mute">${esc(m.how)}</span></th><td><span class="badge ${m.tone}">${m.status}</span></td><td>${esc(m.have.join(', ')) || '<span class="mute">None</span>'}</td><td>${esc(m.lack.join(', ')) || '<span class="mute">None</span>'}</td><td>${esc(m.proof)}</td></tr>`).join('')}</tbody></table></div>`) : ''}
${block('Cookie health', r.cookies.length ? `${risky} of ${r.cookies.length} cut short in Safari` : 'No tracking cookies', `<p class="mute">Safari limits cookies set by JavaScript to about 7 days. A server on another company's address can be limited too.</p>${r.cookies.length ? `<div class="scroll"><table class="data"><thead><tr><th scope="col">Cookie</th><th scope="col">Platform</th><th scope="col">Set by</th><th scope="col">Expiry</th><th scope="col">Safari 7-day limit</th></tr></thead><tbody>${r.cookies.map((c) => `<tr><th scope="row">${esc(c.name)}</th><td><span class="pf">${c.p ? logo(c.p) : ''}${c.owner}</span></td><td>${c.by}</td><td>${c.days ? plural(c.days, 'day') : 'This visit'}</td><td><span class="badge ${c.risk ? 'warn' : 'good'}">${c.label}</span></td></tr>`).join('')}</tbody></table></div>` : ''}`)}
${block('Server-side address check', r.routes.length ? plural(r.routes.length, 'address', 'addresses') + ' checked' : 'No tracking subdomain', `<p class="mute">We look up your own tracking subdomains in public DNS to see where they really lead.${s.probes ? ` That includes ${s.probes} names people often use, such as sgtm, metrics and tags.` : ''}</p>${r.routes.length ? `<div class="scroll"><table class="data"><thead><tr><th scope="col">Address</th><th scope="col">Leads to</th><th scope="col">Result</th><th scope="col">What it means</th></tr></thead><tbody>${r.routes.map((d) => `<tr><th scope="row">${esc(d.host)}</th><td>${d.cname.length ? d.cname.map(esc).join('<br>→ ') : 'No alias'}</td><td><span class="badge ${d.tone}">${d.status}</span></td><td>${esc(d.text)}</td></tr>`).join('')}</tbody></table></div>` : `<p style="margin-top:10px">${s.dns ? 'We found no tracking subdomain for this site.' : 'Not part of this older report.'}</p>`}`)}
${block('How your data travels', srv.length ? 'Browser and server' : 'Browser only, from what we see', `<div class="lane"><div><b>Browser side</b><br><span class="mute">${plural(all.length, 'different event')}${all.some((x) => x.h.called) ? `, ${all.filter((x) => x.h.called).length} only triggered` : ''}</span></div><div class="nodes">${r.grid.filter((g) => g.found).map((g) => `<div class="node ${g.cells.includes('missing') ? 'bad' : got(g.p) ? 'ok' : ''}">${logo(g.p)}<span><b>${PLATFORMS[g.p].name}</b><br>${esc(g.ids.join(', ') || plural(got(g.p), 'step') + (g.cells.includes('seen') || !got(g.p) ? ' seen' : ' triggered'))}</span></div>`).join('') || '<p>No known tags seen.</p>'}</div></div>
<div class="lane sv"><div><b>Server side</b><br><span class="mute">${srv.length ? 'Signs found' : 'No signs from outside'}</span></div><div class="nodes">${srv.map((x) => `<div class="node"><img src="logos/google-tag-manager.svg" alt=""><span><b>${x.n}</b><br>${esc(x.d)}</span></div>`).join('') || '<p>Meta Conversions API, TikTok Events API, Stape and server-side Google Tag Manager can run without leaving a trace here. Check them inside each account.</p>'}</div></div>`)}
${block('What this scan couldn\'t test', plural(untested.length, 'area'), `<div class="boxes" style="margin-top:4px">${untested.map((u) => `<div class="q"><b>${u[0]}</b><p>${esc(u[1])}</p></div>`).join('')}</div>`)}
${block('All recorded events', plural(all.length, 'event'), all.length ? events(s.hits, stepName) : '<p class="mute">No events were recorded.</p>')}
</div></section>
<footer>Signal Audit records event names, never cookie values or personal details. Platform logos belong to their owners. <a href="privacy.html" target="_blank" rel="noopener">Privacy</a></footer></div>`;
  // On a phone each table row becomes a small card, so every cell needs its column's name.
  for (const t of document.querySelectorAll('#report .data')) { const h = [...t.tHead.rows[0].cells].map((x) => x.textContent); for (const row of t.tBodies[0].rows) [...row.cells].forEach((c, i) => { if (c.tagName === 'TD') c.dataset.l = h[i]; }); }
  show('report', true);
}

/** What the tags on the homepage weigh, against fixed limits. */
function speedCard(v, waits) {
  if (!v) return '';
  const f = (x, unit) => (x === null ? '–' : unit === ' ms' ? (x / 1000).toFixed(1) + ' s' : x.toLocaleString('en-GB', { maximumFractionDigits: 0 }) + unit), word = { good: 'Light', warn: 'Moderate', bad: 'Heavy' }, pace = { good: 'Fast', warn: 'Average', bad: 'Slow' };
  return `<div class="card"><h3>Tag weight on the homepage</h3><p class="verd"><span class="badge ${v.tone}">${v.label}</span></p><dl class="nums">${v.rows.map((r) => `<div><dt>${r.title}</dt><dd>${f(r.n, r.unit)}</dd><dd class="lim">${r.tone ? `<span class="badge ${r.tone}">${(r.k === 'load' ? pace : word)[r.tone]}</span> ` : ''}${r.k === 'load' ? 'Fast' : 'Light'} up to ${f(r.limit[0], r.unit)}, ${r.k === 'load' ? 'slow' : 'heavy'} over ${f(r.limit[1], r.unit)}</dd></div>`).join('')}</dl>
${v.dcl ? `<p class="mute">The page was ready to use (DOMContentLoaded) after ${(v.dcl / 1000).toFixed(1)} s.</p>` : ''}${v.top.length ? `<div class="scroll"><table class="data"><thead><tr><th scope="col">Heaviest tracking scripts</th><th scope="col">Size</th><th scope="col">Load time</th></tr></thead><tbody>${v.top.map((t) => `<tr><th scope="row">${esc(t.who)}<br><span class="mute file">${esc(t.file)}</span></th><td>${t.kb} KB</td><td>${t.ms.toLocaleString('en-GB')} ms</td></tr>`).join('')}</tbody></table></div>${v.slowest ? `<p class="mute">Slowest to arrive: ${esc(v.slowest.who)}, ${v.slowest.ms.toLocaleString('en-GB')} ms.</p>` : ''}` : ''}${waits ? '<p class="mute">Tags were waiting for cookie consent, so more scripts may load after a visitor agrees.</p>' : ''}<p class="mute">Measured once, in a fast data centre with an empty cache. Phones are usually slower. The limits are our own guide, not a Google standard.</p></div>`;
}
/** An estimate from the setup, with every reason listed. */
function exposureCard(x, s, waits) {
  if (!x) return `<div class="card"><h3>Estimated Safari ITP and ad-blocker exposure</h3><p class="mute" style="margin-top:8px">${waits ? 'Tags were waiting for cookie consent, so there were too few events to estimate this.' : 'We recorded no events to base an estimate on.'}</p></div>`;
  return `<div class="card"><h3>Estimated Safari ITP and ad-blocker exposure</h3><p class="verd"><span class="badge ${x.tone}">${x.level} exposure</span></p><ul class="why">${x.factors.map((f) => `<li class="${f.hit ? 'up' : 'ok'}"><b>${esc(f.title)}</b><span>${esc(f.text)}</span></li>`).join('')}</ul><p class="mute">This is a technical estimate from the setup we saw on ${esc(s.site)}. It doesn't measure lost visitors, events or sales.</p></div>`;
}
/** Tag Manager: what is installed, next to what really left the browser. */
function gtmTable(c) {
  const n = (x) => [x.live && `${x.live} active`, x.paused && `${x.paused} paused`, x.idle && `${x.idle} without a trigger`].filter(Boolean).join(', ');
  return block('Inside Google Tag Manager', n(c) || 'Empty container', `<p class="mute">${esc(c.id)}, version ${esc(c.version)}: ${n(c) || 'no tags'}. Installed means the published container holds the tag. Only the "Fired" column shows what left the browser in this scan.</p>
${c.rows.length ? `<div class="scroll"><table class="data"><thead><tr><th scope="col">Platform</th><th scope="col">Installed in GTM</th><th scope="col">IDs</th><th scope="col">Fired in the browser</th><th scope="col">Result</th></tr></thead><tbody>${c.rows.map((x) => `<tr><th scope="row"><span class="pf">${logo(x.p)}${PLATFORMS[x.p].name}</span></th><td>${n(x)}${x.consent ? '<br><span class="mute">Waits for consent</span>' : ''}</td><td>${esc(x.ids.join(', ')) || '<span class="mute">Not readable</span>'}</td><td>${x.fired.length ? esc(x.fired.slice(0, 8).join(', ')) : '<span class="mute">Nothing seen</span>'}</td><td><span class="badge ${x.tone}">${x.status}</span></td></tr>`).join('')}</tbody></table></div>` : c.live + c.paused + c.idle ? '' : '<p style="margin-top:14px">This container is published but empty, so it does nothing yet.</p>'}
${c.other.length ? `<p class="mute" style="margin-top:14px">Also in the container, not matched to a platform we read: ${c.other.map((x) => `${esc(x.type)} (${n(x)})`).join('; ')}.</p>` : ''}`);
}
/** Two sites side by side, judged on the same pages. */
function versus(s) {
  const a = audit(lightView(s)), b = audit(lightView(s.rival)), row = (t, x, y) => `<tr><th scope="row">${t}</th>${[x, y].map((v) => `<td><b>${v ?? '–'}</b></td>`).join('')}</tr>`;
  return `<section class="sec" id="s-vs"><h2>Compared with ${esc(s.rival.site)}</h2><p class="mute">These scores use only the homepage and ${s.type === 'lead' ? 'contact' : 'product'} page of both sites, so they can differ from the full score above. We add nothing to a cart and click nothing on a site that isn't yours.</p>
<div class="scroll"><table class="data vs"><thead><tr><th scope="col">Score</th><th scope="col">${esc(s.site)}</th><th scope="col">${esc(s.rival.site)}</th></tr></thead><tbody>${row('Overall', a.score, b.score)}${a.subs.map((x, i) => row(x.name, x.score, b.subs[i].score)).join('')}</tbody></table></div>${[[s, a], [s.rival, b]].filter(([, r]) => r.score === null).map(([x, r]) => `<p style="margin-top:12px">${esc(x.site)}: ${r.word}.</p>`).join('')}
<div class="pair"><div class="card"><h3>${esc(s.site)}</h3>${gridTable(a)}</div><div class="card"><h3>${esc(s.rival.site)}</h3>${gridTable(b)}</div></div></section>`;
}
const shareUrl = () => `${location.origin}/tracking-audit-tool/report/${current.id}`;

const act = {
  print: () => window.print(),
  share: async (b) => { try { await navigator.clipboard.writeText(shareUrl()); b.textContent = 'Link copied'; setTimeout(() => (b.textContent = 'Copy share link'), 2500); } catch { prompt('Copy this link', shareUrl()); } },
  mail: () => { const r = audit(current); open(`mailto:?subject=${encodeURIComponent('Tracking audit of ' + current.site)}&body=${encodeURIComponent(`${r.score === null ? '' : `Score: ${r.score} out of 100\n`}${plural(r.problems, 'issue')} found\n\n${shareUrl()}`)}`, '_blank'); },
  again: () => {
    if (new URLSearchParams(location.search).has('r')) { top.location.href = '/tracking-audit-tool'; return; }
    $('url').value = $('product').value = $('rival').value = ''; history(); allowance(); show('start'); $('url').focus();
  },
  csv: () => {
    const q = (v) => { let t = String(v ?? ''); if (/^[=+\-@]/.test(t)) t = "'" + t; return `"${t.replace(/"/g, '""')}"`; };
    const rows = [['step', 'platform', 'event', 'tag_id', 'product_id', 'value', 'currency', 'consent', 'blocked', 'parameters', 'delivery'], ...current.hits.filter((h) => h.k !== 'load').map((h) => [h.step, PLATFORMS[h.p].name, h.ev, h.id, !!h.items, !!h.value, !!h.currency, h.gcs, !!h.blocked, Object.entries(h.d || {}).map((x) => x.join('=')).join('; '), h.blocked ? 'blocked' : h.called ? 'triggered, not sent' : 'request seen'])];
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows.map((r) => r.map(q).join(',')).join('\n')], { type: 'text/csv' })); a.download = `signal-audit-${current.site}.csv`; a.click(); URL.revokeObjectURL(a.href);
  },
};
$('report').onclick = async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (act[b.id]) act[b.id](b);
  else if (b.dataset.go) $(b.dataset.go).scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
  else if (b.dataset.t) { const x = $('b' + b.dataset.t); x.hidden = !x.hidden; b.setAttribute('aria-expanded', !x.hidden); b.lastElementChild.textContent = x.hidden ? '+' : '−'; }
  else if (b.dataset.c) { const x = audit(current).issues[+b.dataset.c]; await navigator.clipboard.writeText(`${current.site}: ${x.title}\n${x.why}\n\n${x.todo.map((v, i) => `${i + 1}. ${v}`).join('\n')}${x.code ? `\n\n${x.code}` : ''}\n\nEvidence: ${x.evidence}`); b.textContent = 'Copied'; }
};
// A printed report shows every section, then goes back to how it was.
let closed = [];
addEventListener('beforeprint', () => { closed = [...document.querySelectorAll('#report .tech details:not([open]), #report .how:not([open])')]; for (const d of closed) d.open = true; });
addEventListener('afterprint', () => { for (const d of closed) d.open = false; });

// A shared link opens one saved report.
const wanted = new URLSearchParams(location.search).get('r');
if (wanted && /^[A-Za-z0-9]{12}$/.test(wanted)) {
  $('start').hidden = true;
  try {
    const m = await (await fetch('/api/report/' + wanted)).json(); if (!m.report) throw new Error(m.error); render(m.report);
  } catch (err) { show('start'); $('error').textContent = err.message || "This report couldn't be opened."; $('error').hidden = false; }
}
history(); allowance();

// Tells the page that embeds this tool how tall it is.
if (parent !== window) { new ResizeObserver(() => parent.postMessage({ signalAuditHeight: document.body.offsetHeight }, location.origin)).observe(document.body); }
