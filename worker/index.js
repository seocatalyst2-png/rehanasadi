import { DurableObject } from 'cloudflare:workers';
import { scan, UserError, LaunchError } from './scanner.js';
import { enrich } from './enrich.js';
import { audit } from '../signal-audit/audit.js';

const ID = /^[A-Za-z0-9]{12}$/, KEY = /^[A-Za-z0-9]{24}$/, REPORT = /^\/tracking-audit-tool\/report\/([A-Za-z0-9]{12})\/?$/, API = /^\/api\/report\/([A-Za-z0-9]{12})$/;
const random = (n) => { const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'; let out = ''; while (out.length < n) for (const x of crypto.getRandomValues(new Uint8Array(n))) if (x < 248 && out.length < n) out += abc[x % 62]; return out; };
const MIN_SITES = 20; // a comparison with fewer sites than this would say nothing

function address(v, name) {
  const bad = new UserError(`That ${name} doesn't look right. Try something like yourwebsite.com.`);
  if (typeof v !== 'string' || !v.trim() || v.length > 500) throw bad;
  let u; try { u = new URL(/^https?:\/\//i.test(v.trim()) ? v.trim() : 'https://' + v.trim()); } catch { throw bad; }
  const h = u.hostname;
  if (!h.includes('.') || u.username || u.port || h.includes(':') || /^[\d.]+$/.test(h) || /\.(local|localhost|internal|lan|home|arpa)$/i.test(h)) throw bad;
  return u.href;
}

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    const shared = REPORT.exec(u.pathname), one = API.exec(u.pathname);
    if (shared) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Not allowed', { status: 405 });
      // The normal tool page, told which report to open. Reports belong to the people who have the link, so search engines are kept out.
      const page = await env.ASSETS.fetch(new URL('/tracking-audit-tool', u)), set = (k, v) => ({ element(e) { e.setAttribute(k, v); } });
      const out = new HTMLRewriter().on('#signal-audit', set('src', '/signal-audit/?r=' + shared[1])).on('meta[name=robots]', { element(e) { e.remove(); } }).on('link[rel=canonical]', { element(e) { e.remove(); } })
        .on('body', { element(e) { e.setAttribute('class', `${e.getAttribute('class') || ''} tool-busy`.trim()); } }).on('head', { element(e) { e.append('<meta name="robots" content="noindex">', { html: true }); } }).on('title', { element(e) { e.setInnerContent('Tracking audit report | Rehan Asadi'); } }).transform(new Response(page.body, page));
      out.headers.set('X-Robots-Tag', 'noindex'); out.headers.set('Referrer-Policy', 'no-referrer'); out.headers.delete('etag'); return out;
    }
    if (one && (req.method === 'GET' || (req.method === 'DELETE' && req.headers.get('origin') === u.origin))) return env.SCANNER.get(env.SCANNER.idFromName('main')).fetch(req);
    if (u.pathname.startsWith('/api/') && u.pathname !== '/api/scan') return new Response('Not found', { status: 404 });
    if (u.pathname !== '/api/scan') return env.ASSETS.fetch(req); // everything else is the normal website
    if (req.method === 'GET') return env.SCANNER.get(env.SCANNER.idFromName('main')).fetch(req);
    if (req.method !== 'POST' || !/^application\/json/.test(req.headers.get('content-type') || '') || req.headers.get('origin') !== u.origin) return new Response('Not allowed', { status: 405 });
    if (+(req.headers.get('content-length') || 0) > 4000) return new Response('Too large', { status: 413 });
    return env.SCANNER.get(env.SCANNER.idFromName('main')).fetch(req);
  },
};

// One object runs every audit in turn and keeps the daily count, so the free allowance can't be passed.
export class Scanner extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env); this.chain = Promise.resolve(); this.waiting = 0; this.lastLaunch = 0;
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS days (day TEXT PRIMARY KEY, seconds REAL NOT NULL)');
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS visitors (day TEXT, who TEXT, n INTEGER, PRIMARY KEY (day, who))');
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS reports (id TEXT PRIMARY KEY, secret TEXT NOT NULL, day TEXT NOT NULL, rival TEXT, body TEXT NOT NULL)');
    // Scores for the benchmark. A site is stored as a code made with a secret that never leaves this object, and only its latest score counts.
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS scores (site TEXT PRIMARY KEY, type TEXT NOT NULL, score INTEGER NOT NULL)');
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS secrets (name TEXT PRIMARY KEY, value TEXT NOT NULL)');
  }
  day() { return new Date().toISOString().slice(0, 10); }
  one(q, ...a) { return this.ctx.storage.sql.exec(q, ...a).toArray()[0]; }
  spend(day, s) { this.ctx.storage.sql.exec('INSERT INTO days VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET seconds = MAX(0, seconds + excluded.seconds)', day, s); }

  async who(ip) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(this.day() + ip)))].slice(0, 12).map((x) => x.toString(16).padStart(2, '0')).join(''); }
  async siteCode(site) {
    this.ctx.storage.sql.exec("INSERT OR IGNORE INTO secrets VALUES ('sites', ?)", random(32));
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(this.one("SELECT value FROM secrets WHERE name = 'sites'").value), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(site)))].slice(0, 16).map((x) => x.toString(16).padStart(2, '0')).join('');
  }
  // How this score compares with the latest score of every other site of the same kind.
  async benchmark(s, score) {
    if (score === null) return null;
    const site = await this.siteCode(s.site), r = this.one('SELECT COUNT(*) AS n, COALESCE(SUM(score < ?), 0) AS below FROM scores WHERE type = ? AND site <> ?', score, s.type, site);
    return { n: r.n, need: MIN_SITES, percent: r.n >= MIN_SITES ? Math.round((r.below / r.n) * 100) : null };
  }
  /** Keeps the finished report so its link works, and adds its score to the benchmark. */
  async keep(s, rivalOf) {
    const id = random(12), secret = random(24);
    if (!s.light) {
      const { score } = audit(s); s.bench = await this.benchmark(s, score);
      if (score !== null) this.ctx.storage.sql.exec('INSERT INTO scores VALUES (?, ?, ?) ON CONFLICT(site) DO UPDATE SET type = excluded.type, score = excluded.score', await this.siteCode(s.site), s.type, score);
    }
    const { debug, calls, ...body } = s; // test details are never stored
    this.ctx.storage.sql.exec('INSERT INTO reports (id, secret, day, body) VALUES (?, ?, ?, ?)', id, secret, this.day(), JSON.stringify(body));
    if (rivalOf) { const old = this.one('SELECT rival FROM reports WHERE id = ?', rivalOf)?.rival; if (old) this.ctx.storage.sql.exec('DELETE FROM reports WHERE id = ?', old); this.ctx.storage.sql.exec('UPDATE reports SET rival = ? WHERE id = ?', id, rivalOf); }
    return { ...s, id, key: secret };
  }
  owns(id, key) { return typeof id === 'string' && typeof key === 'string' && ID.test(id) && KEY.test(key) && this.one('SELECT secret FROM reports WHERE id = ?', id)?.secret === key; }
  saved(req, id) {
    const h = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }, r = this.one('SELECT body, rival FROM reports WHERE id = ?', id);
    if (!r) return Response.json({ error: "This report doesn't exist, or its owner deleted it." }, { status: 404, headers: h });
    if (req.method === 'DELETE') {
      if (!this.owns(id, req.headers.get('x-report-key'))) return Response.json({ error: 'Not allowed' }, { status: 403, headers: h });
      this.ctx.storage.sql.exec('DELETE FROM reports WHERE id = ? OR id = ?', id, r.rival || id); return Response.json({ deleted: true }, { headers: h });
    }
    const rival = r.rival && this.one('SELECT body FROM reports WHERE id = ?', r.rival);
    return Response.json({ report: { ...JSON.parse(r.body), id, ...(rival ? { rival: JSON.parse(rival.body) } : {}) } }, { headers: h });
  }

  // The one place that decides whether a visitor may scan. The page asks it too, so both always agree.
  async allowance(ip) {
    const day = this.day(), who = await this.who(ip), max = +this.env.VISITOR_LIMIT;
    const left = Math.max(0, max - (this.one('SELECT n FROM visitors WHERE day = ? AND who = ?', day, who)?.n || 0));
    const full = (this.one('SELECT seconds FROM days WHERE day = ?', day)?.seconds || 0) >= +this.env.DAILY_SECONDS;
    return { day, who, left, full, message: full ? "Today's free audits are used up for everyone. Please come back tomorrow." : left ? '' : `You've used your ${max} free audits for today. Please come back tomorrow.` };
  }

  async fetch(req) {
    const one = API.exec(new URL(req.url).pathname); if (one) return this.saved(req, one[1]);
    if (req.method === 'GET') { const a = await this.allowance(req.headers.get('cf-connecting-ip') || 'local'); return Response.json({ left: a.full ? 0 : a.left, message: a.message }, { headers: { 'Cache-Control': 'no-store' } }); }
    const raw = await req.text(), ip = req.headers.get('cf-connecting-ip') || 'local', { readable, writable } = new TransformStream(), w = writable.getWriter(), enc = new TextEncoder();
    const ac = new AbortController(), send = (o) => w.write(enc.encode(JSON.stringify(o) + '\n')).catch(() => ac.abort());
    const beat = setInterval(() => send({ wait: true }), 5000);
    this.ctx.waitUntil(this.work(raw, ip, send, ac).catch((e) => {
      const msg = e?.message || '', spent = /time limit exceeded/i.test(msg);
      if (!(e instanceof UserError)) console.error(e?.stack || e);
      return send({ error: e instanceof UserError ? msg : spent ? "Today's free audits are used up for everyone. Please come back tomorrow." : e instanceof LaunchError ? 'The scanner is busy right now. Please try again in a minute.' : 'Something went wrong on our side. Please try again later.' });
    }).finally(() => { clearInterval(beat); return w.close().catch(() => {}); }));
    return new Response(readable, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  }

  async work(raw, ip, send, ac) {
    let b; try { b = JSON.parse(raw); } catch { throw new UserError('Please try again.'); }
    const url = address(b.url, 'website address'), product = b.product ? address(b.product, 'product address') : '';
    // A site to compare with isn't the visitor's own, so it only gets a light visit, and only next to a finished report of theirs.
    const light = b.compare === true;
    if (light && !this.owns(b.with, b.key)) throw new UserError('Run your own audit first, then compare.');
    if (!light && b.permission !== true) throw new UserError('Confirm that you may audit this website.');
    if (this.waiting >= 3) throw new UserError('Many audits are running right now. Please try again in a few minutes.');
    if (this.waiting) send({ step: 'queue' });
    this.waiting++; const before = this.chain; let done; this.chain = new Promise((r) => (done = r));
    try {
      await before; if (ac.signal.aborted) return;
      const HOLD = 105, { day, who, message } = await this.allowance(ip);
      if (message) throw new UserError(message);
      const wait = this.lastLaunch + 21000 - Date.now(); // the free plan opens one browser every 20 seconds
      if (wait > 0) { send({ step: 'queue' }); await new Promise((r) => setTimeout(r, wait)); if (ac.signal.aborted) return; }
      this.ctx.storage.sql.exec('INSERT INTO visitors VALUES (?, ?, 1) ON CONFLICT(day, who) DO UPDATE SET n = n + 1', day, who);
      this.ctx.storage.sql.exec('DELETE FROM visitors WHERE day <> ?', day);
      this.spend(day, HOLD); // hold the longest possible scan, then give back what wasn't used
      const t = Date.now(), timer = setTimeout(() => ac.abort(), 100000); let opened = true;
      const opts = { accept: b.accept !== false, checkout: b.checkout !== false, product: light ? '' : product, type: b.type, light }, go = () => { this.lastLaunch = Date.now(); return scan(this.env.BROWSER, url, opts, (step) => send({ step }), ac.signal, !!this.env.DEBUG); };
      try {
        // A 429 usually means "one new browser every 20 seconds", not that the day is over. Wait and try once more.
        const report = await go().catch(async (e) => { if (!(e instanceof LaunchError) || !/429/.test(e.message) || /time limit exceeded/i.test(e.message)) throw e; send({ step: 'queue' }); await new Promise((r) => setTimeout(r, 21000)); return go(); });
        await enrich(report).catch((e) => console.error('lookups failed', e?.message));
        // If saving fails the visitor still gets the report, just without a link to share.
        send({ report: await this.keep(report, light ? b.with : '').catch((e) => { console.error('report not saved', e?.message); return report; }) });
      } catch (e) {
        if (e instanceof LaunchError) { opened = false; this.ctx.storage.sql.exec('UPDATE visitors SET n = MAX(0, n - 1) WHERE day = ? AND who = ?', day, who); }
        throw e;
      } finally { clearTimeout(timer); this.spend(day, (opened ? Math.min(HOLD, (Date.now() - t) / 1000 + 1) : 0) - HOLD); }
    } finally { this.waiting--; done(); }
  }
}
