import { scan } from './scan.js';
import { audit, COST } from './audit.js';
import { PLATFORMS } from './parse.js';

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const logo = (p) => `<img src="logos/${(PLATFORMS[p] || PLATFORMS.ga4).logo}" alt="${esc(PLATFORMS[p]?.name)}">`;
const show = (id) => { for (const x of ['start', 'progress', 'report']) $(x).hidden = x !== id; $('tools').hidden = id !== 'report'; scrollTo(0, 0); if (parent !== window) parent.postMessage({ signalAuditTop: true }, '*'); };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const date = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
let current = null;

const FLOW = {
  auto: [['home', 'Opening the homepage'], ['x', 'Checking each step'], ['report', 'Scoring the results']],
  store: [['home', 'Opening the homepage'], ['product', 'Viewing a product'], ['cart', 'Adding it to the cart'], ['checkout', 'Opening checkout'], ['report', 'Scoring the results']],
  lead: [['home', 'Opening the homepage'], ['clicks', 'Trying the contact links'], ['contact', 'Opening the contact page'], ['report', 'Scoring the results']],
};
let flow = 'auto';
function stage(name) {
  if (name === 'queue') { $('plist').innerHTML = '<li class="now"><span>Waiting for a free scanner</span></li>'; return; }
  if (name.startsWith('type:')) { flow = name.slice(5); return; }
  const at = FLOW[flow].findIndex((s) => s[0] === name);
  $('plist').innerHTML = FLOW[flow].map(([, t], i) => `<li class="${i < at ? 'done' : i === at ? 'now' : ''}"><span>${t}</span><span>${i < at ? 'Done' : i === at ? 'Working' : ''}</span></li>`).join('');
}
// Asks the server how many audits are left, so the page never says something the server doesn't enforce.
async function allowance() {
  try { const a = await (await fetch('/api/scan', { cache: 'no-store' })).json(); $('left').textContent = a.message || `You have ${plural(a.left, 'free audit')} left today.`; } catch { $('left').textContent = ''; }
}
const params = (h) => Object.entries(h.d || {}).map(([k, v]) => `<span class="kv"><b>${esc(k)}</b> ${esc(v)}</span>`).join('') || '<span class="mute">None captured</span>';
const events = (a, stepName) => `<div class="scroll"><table class="data"><thead><tr><th scope="col">Step</th><th scope="col">Platform</th><th scope="col">Event</th><th scope="col">Tag ID</th><th scope="col">Parameters</th></tr></thead><tbody>${a.map((h) => `<tr><td>${esc(stepName(h.step))}</td><td>${esc(PLATFORMS[h.p].name)}</td><td>${esc(h.ev)}${h.blocked ? ' (blocked)' : h.called ? ' (triggered)' : ''}</td><td>${esc(h.id)}</td><td>${params(h)}</td></tr>`).join('')}</tbody></table></div>`;

const load = async () => { try { return JSON.parse(localStorage.getItem('audits')) || []; } catch { return []; } };
const save = (a) => { try { localStorage.setItem('audits', JSON.stringify(a)); } catch {} };
async function history() {
  const a = await load(); $('past').hidden = !a.length;
  $('history').innerHTML = a.map((s, i) => { const r = audit(s); return `<div><button class="open" data-i="${i}"><b>${r.score ?? '–'}</b><span>${esc(s.site)}<br><small class="mute">${date(s.startedAt)}, ${plural(r.problems, 'issue')}</small></span></button><button data-del="${i}" aria-label="Delete the ${esc(s.site)} audit">Delete</button></div>`; }).join('');
}
$('history').onclick = async (e) => {
  const o = e.target.closest('[data-i]'), d = e.target.closest('[data-del]'), a = await load();
  if (o) render(a[+o.dataset.i]);
  if (d) { a.splice(+d.dataset.del, 1); save(a); history(); }
};

$('form').onsubmit = async (e) => {
  e.preventDefault(); $('error').hidden = true;
  $('ptitle').textContent = 'Scanning ' + $('url').value.trim().replace(/^https?:\/\//, ''); flow = document.querySelector('[name=type]:checked').value; stage('home'); show('progress');
  try {
    let product = $('product').value.trim(); if (product && !/^(https?:\/\/|\/)/.test(product)) product = 'https://' + product;
    const s = await scan($('url').value, { accept: $('accept').checked, checkout: $('checkout').checked, product, type: document.querySelector('[name=type]:checked').value }, stage);
    save([s, ...(await load())].slice(0, 30));
    render(s);
  } catch (err) { show('start'); $('error').textContent = /Invalid URL/.test(err.message) ? 'That address doesn\'t look right. Try something like yourwebsite.com.' : err.message; $('error').hidden = false; }
  allowance();
};

function render(s) {
  current = s; const r = audit(s), top = r.issues[0], sc = r.score, C = 2 * Math.PI * 60;
  const col = sc >= 85 ? '#0a7a4b' : sc >= 60 ? '#c77a00' : '#d42f1f';
  const adIssues = r.issues.filter((i) => i.cost && i.p !== 'ga4' && !/cookie/i.test(i.title)).length, gaIssues = r.issues.filter((i) => i.cost && i.p === 'ga4' && !/cookie/i.test(i.title)).length;
  const early = r.issues.some((i) => /cookie choice/.test(i.title));
  const area = (t, v, c = '') => `<div class="${c}">${t}<b>${v}</b></div>`;
  const label = { seen: 'Seen', missing: 'Missing', unseen: 'Not seen', untested: 'Untested', none: 'No tag', blocked: 'Blocked', unverified: 'Unverified', called: 'Triggered', absent: 'None here' };
  const seen = (p) => { const g = r.grid.find((x) => x.p === p); return g.cells.filter((c) => c === 'seen' || c === 'called').length; };
  const srv = s.servers.map((x) => x.type === 'cookie' ? { l: 'google-tag-manager', n: 'Server cookie', d: x.host } : { l: 'google-tag-manager', n: x.type === 'stape' ? 'Stape' : x.type === 'gtm' ? 'Own-domain tag loader' : 'Own-domain Analytics', d: x.host });
  const g4 = r.grid.find((g) => g.p === 'ga4');
  const lead = r.type === 'lead', stepName = (k) => (r.steps.find((x) => x[1] === k) || [0, 0, k])[2];
  const adSilent = r.silent.some((p) => p !== 'ga4');
  const untested = lead ? [...(s.notes.contact ? [['contact', 'Contact page', s.notes.contact]] : []), ['form', 'Form sent', s.notes.form], ['s', 'Server delivery', 'Whether each platform received server events needs account access.']] : [['purchase', 'Purchase', 'Place a test order to check it. This scan never buys anything.'], ...['product', 'cart', 'checkout'].filter((k) => s.steps[k] !== 'ok').map((k) => [k, { product: 'Product page', cart: 'Add to cart', checkout: 'Checkout' }[k], s.notes[k] || 'An earlier step stopped the scan.']), ['s', 'Server delivery', 'Whether Meta, TikTok or Google received server events, and removed duplicates, needs account access.']];
  if (!s.banner.seen) untested.push(['c', 'Cookie choice', 'No cookie banner appeared for our scanner, which visits from a server. Shoppers in other countries may see one.']);

  $('report').innerHTML = `
${s.blocked ? `<div class="alert"><div class="wrap">${s.blocked} tracking requests were blocked in your browser, probably by an ad blocker. Turn it off and scan again for a fair result.</div></div>` : ''}
<section class="blue"><div class="wrap hero"><div>
<div class="who">${s.platform === 'Shopify' ? '<span class="tile"><img src="logos/shopify.svg" alt="Shopify"></span>' : ''}<span><b>${esc(s.site)}</b><br>${esc(s.platform || (lead ? 'Lead-gen website' : 'Online store'))}, scanned ${date(s.startedAt)}</span></div>
<div class="score"><div class="ring" role="img" aria-label="${sc === null ? 'No score' : `Score ${sc} out of 100`}"><svg width="152" height="152"><circle cx="76" cy="76" r="76" fill="#fff"/><circle cx="76" cy="76" r="60" fill="none" stroke="#e7e5df" stroke-width="14"/>${sc ? `<circle cx="76" cy="76" r="60" fill="none" stroke="${col}" stroke-width="14" stroke-dasharray="${C * sc / 100} ${C}" transform="rotate(-90 76 76)"/>` : ''}</svg><div><b>${sc ?? '–'}</b>out of 100</div></div>
<div><div class="found">${plural(r.problems, 'issue')} found</div>${r.word}<div class="chips">${r.counts.critical ? `<span class="critical">${r.counts.critical} critical</span>` : ''}${r.counts.warning ? `<span class="warning">${plural(r.counts.warning, 'warning')}</span>` : ''}${r.counts.minor ? `<span class="minor">${r.counts.minor} minor</span>` : ''}${r.counts.check ? `<span class="tocheck">${r.counts.check} to check</span>` : ''}</div></div></div>
<h1>${esc(top ? top.headline : 'No tracking problems seen in this scan')}</h1><p>${esc(top ? top.why : `Every step we tested sent its events. ${lead ? 'Form entries' : 'Purchase'} and server delivery still need their own test.`)}</p></div>
<div class="card"><h2>Where your signals reach</h2><p class="mute">${r.tested} of ${r.testable} steps were tested.${s.auto ? ` We treated this as ${lead ? 'a lead-gen website' : 'an online store'}. You can change that under "Audit another site".` : ''}</p><div class="scroll"><table class="grid"><thead><tr><th scope="col">Platform</th>${r.steps.map((x) => `<th scope="col">${x[2]}</th>`).join('')}</tr></thead><tbody>${r.grid.map((g) => `<tr><th scope="row"><span class="pf">${logo(g.p)}${PLATFORMS[g.p].name}</span></th>${g.cells.map((c) => `<td><span class="c ${c}">${label[c]}</span></td>`).join('')}</tr>`).join('')}</tbody></table></div>
<div class="areas">${area('Advertising', adIssues ? plural(adIssues, 'issue') : !r.found.some((p) => p !== 'ga4') ? 'No ad tag' : adSilent ? 'Unverified' : 'No issues', adIssues ? 'bad' : adSilent || !r.found.some((p) => p !== 'ga4') ? '' : 'good')}${g4.found ? area('Analytics', gaIssues ? plural(gaIssues, 'issue') : 'No issues', gaIssues ? 'bad' : 'good') : area('Analytics', 'No GA4 tag')}${area('Privacy', early ? 'Check needed' : s.banner.seen ? 'No early events' : 'Not tested', early ? 'bad' : s.banner.seen ? 'good' : '')}${area('Server side', srv.length ? 'Signs found' : 'Not visible', srv.length ? 'good' : '')}</div></div></div></section>

<section class="wrap pad two"><div><h2>${r.issues.length ? r.problems ? `${plural(r.problems, 'issue')}, worst first` : 'Nothing broken, a few things to check' : 'No issues found'}</h2><p class="mute" style="margin-top:10px">These are likely problems seen from the browser. Confirm each one before you change a tag.</p>
<div class="how"><b>How the score works</b><br><span class="mute">You start at 100. Each issue takes points off, down to 0.</span>${Object.entries(COST).map(([k, v]) => `<div><span>${k === 'check' ? 'To check' : k[0].toUpperCase() + k.slice(1)}</span><b>${v} points</b></div>`).join('')}<p class="mute" style="margin-top:10px;font-size:15px">${lead ? '' : 'A store with no ad tag at all loses 60. '}Untested and unverified areas don't count.</p></div></div>
<div>${r.issues.map((x, i) => `<article class="issue s-${x.sev}"><h3><button aria-expanded="${!i}" data-t="${i}"><span class="tile">${logo(x.p)}</span><span>${esc(x.title)}<small>${x.sev === 'check' ? 'To check' : x.sev[0].toUpperCase() + x.sev.slice(1)}, ${esc(x.sub)}</small></span><span class="pts">${x.cost ? `−${x.cost} pts` : ''}</span><span class="pm" aria-hidden="true">${i ? '+' : '−'}</span></button></h3><div class="body" id="b${i}"${i ? ' hidden' : ''}><p>${esc(x.why)}</p><div class="todo"><b>What to do</b><ol>${x.todo.map((t) => `<li>${esc(t)}</li>`).join('')}</ol></div><p class="ev">Evidence: ${esc(x.evidence)}</p>${s.hits.some((h) => h.p === x.p) ? `<details class="drawer"><summary>Captured ${esc(PLATFORMS[x.p].name)} events (${s.hits.filter((h) => h.p === x.p).length})</summary>${events(s.hits.filter((h) => h.p === x.p), stepName)}</details>` : ''}<button class="ink copy" data-c="${i}">Copy for my developer</button></div></article>`).join('')}</div></section>

${r.compare.length ? `<section class="wrap pad" style="padding-top:0"><h2>Website or tag: where it breaks</h2><p class="mute" style="margin-top:10px;max-width:46em">The dataLayer is what your website announces. The other columns are what each tag then sent.</p><div class="scroll"><table class="data cmp"><thead><tr><th scope="col">Step</th><th scope="col">In the dataLayer</th>${['ga4', 'gads', 'meta', 'tiktok'].map((p) => `<th scope="col">${PLATFORMS[p].name}</th>`).join('')}<th scope="col">What it means</th></tr></thead><tbody>${r.compare.map((c) => `<tr><th scope="row">${c.title}</th><td>${c.pushed.length ? esc(c.pushed.join(', ')) : '<span class="mute">Nothing</span>'}</td>${['ga4', 'gads', 'meta', 'tiktok'].map((p) => `<td><span class="c ${c.cells[p]}">${label[c.cells[p]]}</span></td>`).join('')}<td>${c.verdict}</td></tr>`).join('')}</tbody></table></div></section>` : ''}
<section class="wrap pad" style="padding-top:0"><h2>Setup quality</h2><div class="boxes">${r.cards.map((c) => `<div class="q ${c.tone}"><span class="mute">${c.title}</span><b>${esc(c.label)}</b><p>${esc(c.text)}</p></div>`).join('')}</div></section>

<section class="dark"><div class="wrap pad"><h2>How your data travels</h2><p class="mute" style="margin-top:8px">Signals can leave from the shopper's browser or from a server. A scan from outside mostly sees the browser route.</p>
<div class="lane b"><div><b>Browser side</b><br><span class="mute">${plural(s.hits.length, 'event')} recorded</span></div><div class="nodes">${r.grid.filter((g) => g.found).map((g) => `<div class="node ${g.cells.includes('missing') ? 'bad' : seen(g.p) ? 'ok' : ''}">${logo(g.p)}<span><b>${PLATFORMS[g.p].name}</b><br>${esc(g.ids.join(', ') || plural(seen(g.p), 'step') + ' seen')}</span></div>`).join('') || '<p>No known tags seen.</p>'}</div></div>
<div class="lane sv ${srv.length ? 'yes' : ''}"><div><b>Server side</b><br><span class="mute">${srv.length ? 'Signs found' : 'No signs from outside'}</span></div><div class="nodes">${srv.map((x) => `<div class="node"><img src="logos/${x.l}.svg" alt=""><span><b>${x.n}</b><br>${esc(x.d)}</span></div>`).join('') || '<p class="mute">Meta Conversions API, TikTok Events API, Stape and server-side Google Tag Manager can run without leaving a trace here. Check them inside each account.</p>'}</div></div></div></section>

<section class="wrap pad"><h2>What this scan couldn't test</h2><div class="boxes">${untested.map((u) => `<div><b>${u[1]}</b><br><span class="mute">${esc(u[2])}</span></div>`).join('')}</div>
<h2 style="margin-top:56px">Cookie health</h2>${s.cookies.length ? `<div class="scroll"><table class="data"><thead><tr><th scope="col">Cookie</th><th scope="col">Set by</th><th scope="col">Lifetime</th><th scope="col">In Safari</th></tr></thead><tbody>${s.cookies.map((c) => `<tr><th scope="row">${esc(c.name)}</th><td>${c.server ? 'Server' : 'Script, as far as we saw'}</td><td>${c.days ? plural(c.days, 'day') : 'This visit'}</td><td>${!c.server && c.days > 7 ? 'About 7 days' : 'Full lifetime'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mute" style="margin-top:10px">No known tracking cookies were set.</p>'}
<details style="margin-top:40px"><summary><h2>All recorded events</h2></summary>${s.hits.length ? events(s.hits, stepName) : '<p class="mute">No events were recorded.</p>'}</details></section>
<footer class="wrap">Signal Audit records event names, never cookie values or personal details. Platform logos belong to their owners. <a href="privacy.html" target="_blank" rel="noopener">Privacy</a></footer>`;
  show('report');
}

$('report').onclick = async (e) => {
  const t = e.target.closest('[data-t]'), c = e.target.closest('[data-c]');
  if (t) { const b = $('b' + t.dataset.t); b.hidden = !b.hidden; t.setAttribute('aria-expanded', !b.hidden); t.lastElementChild.textContent = b.hidden ? '+' : '−'; }
  if (c) { const x = audit(current).issues[+c.dataset.c]; await navigator.clipboard.writeText(`${current.site}: ${x.title}\n${x.why}\n\n${x.todo.map((v, i) => `${i + 1}. ${v}`).join('\n')}\n\nEvidence: ${x.evidence}`); c.textContent = 'Copied'; }
};
$('print').onclick = () => window.print();
$('again').onclick = () => { $('url').value = ''; $('product').value = ''; history(); allowance(); show('start'); $('url').focus(); };
$('csv').onclick = () => {
  const q = (v) => { let t = String(v ?? ''); if (/^[=+\-@]/.test(t)) t = "'" + t; return `"${t.replace(/"/g, '""')}"`; };
  const rows = [['step', 'platform', 'event', 'tag_id', 'product_id', 'value', 'currency', 'consent', 'blocked', 'parameters'], ...current.hits.map((h) => [h.step, PLATFORMS[h.p].name, h.ev, h.id, !!h.items, !!h.value, !!h.currency, h.gcs, !!h.blocked, Object.entries(h.d || {}).map((x) => x.join('=')).join('; ')])];
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows.map((r) => r.map(q).join(',')).join('\n')], { type: 'text/csv' })); a.download = `signal-audit-${current.site}.csv`; a.click(); URL.revokeObjectURL(a.href);
};
history(); allowance();

// Tells the page that embeds this tool how tall it is.
if (parent !== window) { document.documentElement.classList.add('embedded'); new ResizeObserver(() => parent.postMessage({ signalAuditHeight: document.body.offsetHeight }, '*')).observe(document.body); }
