import { DurableObject } from 'cloudflare:workers';
import { scan, UserError, LaunchError } from './scanner.js';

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
  }
  day() { return new Date().toISOString().slice(0, 10); }
  one(q, ...a) { return this.ctx.storage.sql.exec(q, ...a).toArray()[0]; }
  spend(day, s) { this.ctx.storage.sql.exec('INSERT INTO days VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET seconds = MAX(0, seconds + excluded.seconds)', day, s); }

  async who(ip) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(this.day() + ip)))].slice(0, 12).map((x) => x.toString(16).padStart(2, '0')).join(''); }
  // The one place that decides whether a visitor may scan. The page asks it too, so both always agree.
  async allowance(ip) {
    const day = this.day(), who = await this.who(ip), max = +this.env.VISITOR_LIMIT;
    const left = Math.max(0, max - (this.one('SELECT n FROM visitors WHERE day = ? AND who = ?', day, who)?.n || 0));
    const full = (this.one('SELECT seconds FROM days WHERE day = ?', day)?.seconds || 0) >= +this.env.DAILY_SECONDS;
    return { day, who, left, full, message: full ? "Today's free audits are used up for everyone. Please come back tomorrow." : left ? '' : `You've used your ${max} free audits for today. Please come back tomorrow.` };
  }

  async fetch(req) {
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
    if (b.permission !== true) throw new UserError('Confirm that you may audit this website.');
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
      const opts = { accept: b.accept !== false, checkout: b.checkout !== false, product, type: b.type }, go = () => { this.lastLaunch = Date.now(); return scan(this.env.BROWSER, url, opts, (step) => send({ step }), ac.signal, !!this.env.DEBUG); };
      try {
        // A 429 usually means "one new browser every 20 seconds", not that the day is over. Wait and try once more.
        const report = await go().catch(async (e) => { if (!(e instanceof LaunchError) || !/429/.test(e.message) || /time limit exceeded/i.test(e.message)) throw e; send({ step: 'queue' }); await new Promise((r) => setTimeout(r, 21000)); return go(); });
        send({ report });
      } catch (e) {
        if (e instanceof LaunchError) { opened = false; this.ctx.storage.sql.exec('UPDATE visitors SET n = MAX(0, n - 1) WHERE day = ? AND who = ?', day, who); }
        throw e;
      } finally { clearTimeout(timer); this.spend(day, (opened ? Math.min(HOLD, (Date.now() - t) / 1000 + 1) : 0) - HOLD); }
    } finally { this.waiting--; done(); }
  }
}
