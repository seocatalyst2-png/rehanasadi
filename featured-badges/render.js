// Turns the badge list into HTML and puts it in a page's footer.

const CSS = `<style>
    .featured-badges{display:flex;flex-wrap:wrap;align-items:center;gap:.75rem 1rem;margin:0 0 2rem}
    .featured-badges .fb-label{margin:0;font-size:.75rem;font-weight:500;line-height:1.4;color:var(--ds-text-muted,#64748B)}
    .featured-badges a{display:inline-flex;max-width:100%;border-radius:4px;filter:grayscale(1);opacity:.65;transition:filter .2s ease,opacity .2s ease}
    .featured-badges a:hover,.featured-badges a:focus-visible{filter:none;opacity:1}
    .featured-badges img{display:block;width:auto;height:40px;max-width:100%;object-fit:contain}
    @media (max-width:768px){.featured-badges{justify-content:center;gap:.75rem}.featured-badges .fb-label{flex-basis:100%;text-align:center}}
    @media (prefers-reduced-motion:reduce){.featured-badges a{transition:none}}
    </style>`;

const BLOCK = /<!-- featured-badges -->[\s\S]*?<!-- \/featured-badges -->\r?\n[ \t]*/g;
const block = (html, indent) => `<!-- featured-badges -->${html}<!-- /featured-badges -->\n${indent}`;

/** Returns what is wrong with an enabled badge, or an empty list. */
export function problems(badge) {
  const found = [];
  // The values go into the page exactly as written, because directories compare them with their embed code.
  if (['href', 'rel', 'imgSrc', 'alt'].some((key) => /["<>]/.test(badge[key] || ''))) found.push('no quotes or < > in the values');
  if (/nofollow|sponsored|ugc/i.test(badge.rel || '')) found.push('rel must not contain nofollow, sponsored or ugc');
  if (!/^https:\/\/[^\s/]+\.\S+$/.test(badge.href || '')) found.push('href must be the full https:// link');
  if (!/^(https:\/\/[^\s/]+\.|\/(?!\/))\S+$/.test(badge.imgSrc || '')) found.push('imgSrc must start with https:// or /assets/');
  if (!String(badge.alt || '').trim()) found.push('alt is empty');
  if (!(badge.width > 0) || !(badge.height > 0)) found.push('width and height must be above 0');
  return found;
}

/** The strip itself, or an empty string when no badge is enabled. */
export function strip(badges) {
  const on = badges.filter((badge) => badge.enabled === true);
  for (const badge of on) {
    const found = problems(badge);
    if (found.length) throw new Error(`Featured badge "${badge.name}": ${found.join('; ')}`);
  }
  if (!on.length) return '';
  const links = on.map((b) => `
        <a href="${b.href}" target="_blank" rel="${b.rel || 'noopener'}">`
    + `<img src="${b.imgSrc}" alt="${b.alt}" width="${Number(b.width)}" height="${Number(b.height)}"></a>`);
  return `
      <div class="featured-badges">
        <p class="fb-label">Featured on</p>${links.join('')}
      </div>
      `;
}

function insertBefore(page, target, html) {
  const matches = [...page.matchAll(target)];
  if (matches.length !== 1) throw new Error(`expected one ${target.source}, found ${matches.length}`);
  const at = matches[0].index;
  const indent = page.slice(0, at).match(/[ \t]*$/)[0];
  return page.slice(0, at) + block(html, indent) + page.slice(at);
}

/** Puts the strip in a page. Running it again gives the same page; an empty strip removes it. */
export function apply(page, html) {
  const clean = page.replace(BLOCK, '');
  if (!html || !clean.includes('class="site-footer"')) return clean;
  return insertBefore(insertBefore(clean, /<div class="footer-bottom"/g, html), /<\/head>/g, CSS);
}
