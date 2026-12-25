// Browser side: asks the server to run the scan and reads its progress.
export async function scan(url, opts, onStep) {
  const r = await fetch('/api/scan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, ...opts, permission: document.getElementById('permission').checked }) });
  if (!r.ok || !r.body) throw new Error('The scanner is not answering. Please try again in a minute.');
  const rd = r.body.pipeThrough(new TextDecoderStream()).getReader(); let buf = '';
  for (;;) {
    const { value, done } = await rd.read(); if (done) break; buf += value; let i;
    while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (m.step) onStep(m.step); if (m.error) throw new Error(m.error); if (m.report) return m.report; }
  }
  throw new Error('The connection dropped before the audit finished. Please try again.');
}
