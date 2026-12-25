// node test/live.mjs https://www.rehanasadi.com
// Runs real audits of stores you may test, and fails if a platform's events stop being captured. Uses up daily free scans.
const base = process.argv[2] || 'http://localhost:8787';
const SITES = [
  { url: 'https://deathwishcoffee.com', type: 'store', want: ['ga4', 'meta'] },
  { url: 'https://colourpop.com', type: 'store', want: ['ga4', 'meta', 'gads', 'tiktok'] },
  { url: 'https://www.allbirds.com', type: 'store', want: ['ga4', 'meta', 'gads'] },
  { url: 'https://www.rehanasadi.com', type: 'lead', want: ['ga4'] },
];
let bad = 0;
for (const { url, type, want } of SITES.filter((s) => !process.argv[3] || s.url.includes(process.argv[3]))) {
  const r = await fetch(base + '/api/scan', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ url, permission: true }) });
  const end = JSON.parse((await r.text()).trim().split('\n').pop()), s = end.report;
  if (!s) { console.log(`SKIP  ${url}: ${end.error}`); bad++; continue; }
  const n = Object.fromEntries(want.map((p) => [p, s.hits.filter((h) => h.p === p).length])), miss = want.filter((p) => !n[p]);
  if (miss.length || s.type !== type) bad++;
  console.log(`${miss.length || s.type !== type ? 'FAIL' : 'ok'}  ${url}  type=${s.type}  ${JSON.stringify(n)}  steps=${JSON.stringify(s.steps)}`);
}
process.exit(bad ? 1 : 0);
