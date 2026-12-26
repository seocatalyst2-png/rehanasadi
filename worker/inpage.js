// ---- functions that run inside the store's page ----
export function pageInfo() {
  const S = window.Shopify, html = document.documentElement.outerHTML.slice(0, 400000);
  const platform = S?.shop || /cdn\.shopify\.com/.test(html) ? 'Shopify' : /\/plugins\/woocommerce\/|<body[^>]*\bwoocommerce/i.test(html) ? 'WooCommerce' : /\/static\/(version\d+\/)?frontend\/|text\/x-magento-init/i.test(html) ? 'Magento' : /cdn\d*\.bigcommerce\.com/i.test(html) ? 'BigCommerce' : /wixstatic\.com/.test(html) ? 'Wix' : /static1?\.squarespace\.com/i.test(html) ? 'Squarespace' : '';
  const cart = !!document.querySelector('a[href$="/cart"],a[href*="/cart?"],a[href*="/basket"],a[href*="/checkout"],form[action*="/cart"],[class*="add-to-cart" i],[class*="add_to_cart" i]');
  return { platform, store: /Shopify|Magento|BigCommerce|WooCommerce/.test(platform) || cart, title: document.title, wall: /just a moment|attention required|access denied/i.test(document.title) || !!document.querySelector('form[action*="/password"] input[type=password]') };
}
/** Tags a Shopify store has connected, read from the pixel list in its page. They count as installed even if they stay silent. */
export function connectedPixels() {
  const html = document.documentElement.outerHTML, i = html.indexOf('webPixelsConfigList'), out = []; if (i < 0) return out;
  for (const m of html.slice(i, i + 80000).matchAll(/"configuration":"((?:[^"\\]|\\.)*)"/g)) {
    const c = m[1].replace(/\\/g, ''), one = (re) => (re.exec(c) || [])[1];
    if (/facebook_pixel/.test(c)) out.push({ p: 'meta', id: one(/"pixel_id":"(\d+)"/) });
    else if (/google_tag_ids/.test(c)) for (const id of (one(/"google_tag_ids":\[([^\]]*)\]/) || '').match(/\b(G|AW)-[A-Z0-9]+/g) || []) out.push({ p: id[0] === 'G' ? 'ga4' : 'gads', id });
    else if (/"pixelCode"/.test(c)) out.push({ p: 'tiktok', id: one(/"pixelCode":"([A-Z0-9]+)"/) });
    else if (/"tagID"/.test(c)) out.push({ p: 'pinterest', id: one(/"tagID":"(\d+)"/) });
    else if (/"pixelId":"[0-9a-f]{8}-/.test(c)) out.push({ p: 'snapchat', id: one(/"pixelId":"([0-9a-f-]+)"/) });
  }
  return out.filter((x) => x.id);
}
/** How long this page took to load, in milliseconds, from the browser's own clock. */
export function pageTimes() {
  const n = performance.getEntriesByType('navigation')[0]; if (!n) return null;
  const ms = (v) => (v > 0 ? Math.round(v) : null);
  return { dcl: ms(n.domContentLoadedEventEnd), load: ms(n.loadEventEnd) };
}
/** Server-side tracking tools that leave a name in the page. */
export function serverTools() {
  return [window.zaraz && 'zaraz', (window.ElevarDataLayer || window.ElevarGtmSuite || window.ElevarInvalidateContext) && 'elevar'].filter(Boolean);
}
/** Google Tag Manager containers running here, however they were loaded. */
export function containers() { return Object.keys(window.google_tag_manager || {}).filter((k) => /^GTM-[A-Z0-9]+$/.test(k)); }
/** True while Shopify is holding marketing or analytics tags back because the visitor hasn't agreed yet. */
export function consentHeld() { const c = window.Shopify?.customerPrivacy; try { return !!c && (c.marketingAllowed?.() === false || c.analyticsProcessingAllowed?.() === false); } catch { return false; } }
export function cookieBanner(click) {
  const vis = (e) => { const r = e.getBoundingClientRect(), c = getComputedStyle(e); return r.width > 20 && r.height > 10 && c.visibility !== 'hidden' && c.display !== 'none' && +c.opacity > 0.1; };
  const known = ['#onetrust-accept-btn-handler', '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll', '#CybotCookiebotDialogBodyButtonAccept', '#shopify-pc__banner__btn-accept', '.cky-btn-accept', '.iubenda-cs-accept-btn', '#didomi-notice-agree-button', '.cmplz-accept', '#cookiescript_accept', '.cc-btn.cc-allow', '.cc-btn.cc-dismiss', '#cookie_action_close_header', '.osano-cm-accept-all', '#truste-consent-button'];
  // Some banners live inside their own shadow root, where a normal search can't see them.
  const roots = [document], hosts = [...document.querySelectorAll('*')].filter((e) => e.shadowRoot).map((e) => e.shadowRoot); roots.push(...hosts, ...hosts.flatMap((r) => [...r.querySelectorAll('*')].filter((e) => e.shadowRoot).map((e) => e.shadowRoot)));
  const every = (q) => roots.flatMap((r) => [...r.querySelectorAll(q)]);
  let b = known.map((s) => every(s)[0]).find((e) => e && vis(e));
  if (!b) {
    const re = /^(accept|accept all|accept (all )?cookies|allow all|allow (all )?cookies|allow|i agree|agree|got it|ok|okay|alles accepteren|accepteren|akkoord|alle akzeptieren|akzeptieren|tout accepter|accepter|aceptar( todo| todas)?|accetta( tutti)?|aceitar)$/i;
    b = every('button,a[role=button],[role=button],input[type=button]').filter((e) => re.test((e.innerText || e.value || '').trim()) && vis(e)).find((e) => { let n = e; for (let i = 0; i < 6 && n && n !== document.body; i++, n = n.parentElement || n.getRootNode()?.host) if (/cookie|consent|tracking technolog/i.test(n.innerText || '')) return true; return false; });
  }
  if (b && click) b.click();
  return !!b;
}
/** Ways to get in touch on this page, and a contact page to visit next. */
export function contactPoints() {
  const all = [...document.querySelectorAll('a[href]')], has = (re) => all.some((a) => re.test(a.href));
  const re = /contact|get[-_ ]?(a[-_ ]?)?quote|request|book|demo|enquir|inquir|appointment|audit/i;
  const c = all.find((a) => a.origin === location.origin && a.pathname !== location.pathname && /contact/i.test(a.pathname + a.innerText)) || all.find((a) => a.origin === location.origin && a.pathname !== location.pathname && re.test(a.pathname + ' ' + a.innerText));
  const forms = [...document.forms].filter((f) => f.querySelector('input[type=email],input[type=tel],textarea,input[name*=mail i],input[name*=phone i]') && !f.querySelector('input[type=password]')).length;
  return { phone: has(/^tel:/i), email: has(/^mailto:/i), whatsapp: has(/^https?:\/\/(wa\.me|(api|web)\.whatsapp\.com)\//i), forms, frames: [...document.querySelectorAll('iframe')].filter((f) => /hsforms|typeform|calendly|jotform|forms\.gle|docs\.google\.com\/forms/.test(f.src)).length, contact: c ? c.href : null };
}
/** Clicks one contact link so its tracking runs, but stops the browser from opening it. */
export function clickContact(kind) {
  const re = { phone: /^tel:/i, email: /^mailto:/i, whatsapp: /^https?:\/\/(wa\.me|(api|web)\.whatsapp\.com)\//i }[kind];
  const a = [...document.querySelectorAll('a[href]')].filter((x) => re.test(x.href)), b = a.find((x) => x.getBoundingClientRect().width > 0) || a[0];
  if (!b) return false;
  // Stop it last, after the site's own listeners: Google's tag ignores a click that was already cancelled.
  addEventListener('click', (e) => e.preventDefault(), { once: true }); b.click(); return true;
}
export async function cartCount() {
  try { const r = await fetch('/cart.js', { credentials: 'same-origin', headers: { accept: 'application/json' } }); const n = r.ok ? (await r.json()).item_count : null; return typeof n === 'number' ? n : null; } catch { return null; }
}
/** Chooses a size or colour where the product needs one before it can be added. */
export function pickOptions() {
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 8 && r.height > 8; }, off = (e) => e.disabled || e.getAttribute('aria-disabled') === 'true' || /sold.?out|unavailable|disabled/i.test(`${e.className} ${e.getAttribute('aria-label') || ''}`);
  let n = 0; const root = document.querySelector('main') || document.body, groups = {};
  for (const r of root.querySelectorAll('input[type=radio]')) if (/size|option|colou?r|variant/i.test(`${r.name} ${r.id} ${r.closest('fieldset')?.innerText.slice(0, 40) || ''}`)) (groups[r.name] ||= []).push(r);
  for (const g of Object.values(groups)) if (!g.some((r) => r.checked)) { const r = g.find((x) => !off(x) && !(x.labels?.[0] && off(x.labels[0]))); if (r) { (r.labels?.[0] || r).click(); n++; } }
  for (const s of root.querySelectorAll('select')) if (vis(s) && !s.value && /size|option|colou?r|variant|attribute/i.test(`${s.name} ${s.id}`)) { const o = [...s.options].find((x) => x.value && !x.disabled); if (o) { s.value = o.value; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); n++; } }
  if (!n) { const b = [...root.querySelectorAll('button,[role=radio],[role=option]')].find((e) => vis(e) && !off(e) && e.getAttribute('aria-checked') !== 'true' && e.getAttribute('aria-pressed') !== 'true' && /^((us|uk|eu|m|w)\s*)?\d{1,2}([.,]5)?$|^(xxs|xs|s|m|l|xl|xxl|one size)$/i.test((e.innerText || '').trim())); if (b) { b.click(); n++; } }
  return n;
}
export async function findProduct() {
  const go = (u) => new URL(u, location.href).href;
  if (window.Shopify || /cdn\.shopify\.com/.test(document.documentElement.innerHTML)) {
    try {
      const r = await fetch('/products.json?limit=30', { credentials: 'same-origin' });
      if (r.ok) { const ps = (await r.json()).products || []; for (const p of ps) { const v = p.variants.find((x) => x.available && +x.price > 0); if (v) return go(`/products/${p.handle}?variant=${v.id}`); } }
    } catch {}
  }
  const as = [...document.querySelectorAll('a[href]')].filter((a) => a.origin === location.origin && a.pathname !== location.pathname);
  const hit = as.find((a) => /\/(products?|item|p|dp|shop)\/[^/]+/i.test(a.pathname) && !/\/(category|collections?|cart|tag|page)\b/i.test(a.pathname.replace(/^\/collections\/[^/]+(?=\/products\/)/, '')));
  return hit ? hit.href : null;
}
export function clickAdd() {
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 20 && r.height > 10 && !e.disabled && e.getAttribute('aria-disabled') !== 'true'; };
  const re = /(add|toevoegen|ajouter|hinzuf|a[ñn]adir|agregar|aggiungi|adicionar)[\s\S]{0,24}(cart|bag|basket|trolley)|in (de |het )?winkel(wagen|mand)|in den (warenkorb|einkaufswagen)|ajouter au panier|a[ñn]adir al carrito|agregar al carrito|aggiungi al carrello/i;
  const sel = ['form[action*="/cart/add"] [type=submit][name=add]', 'form[action*="/cart/add"] [type=submit]', 'form[action*="/cart/add"] button:not([type=button])', 'button.single_add_to_cart_button', '#product-addtocart-button', '#form-action-addToCart'];
  let b = sel.flatMap((s) => [...document.querySelectorAll(s)]).find(vis);
  if (!b) b = [...document.querySelectorAll('button,[role=button],input[type=submit],a')].find((e) => re.test(`${e.innerText || e.value || ''} ${e.getAttribute('aria-label') || ''}`.trim().slice(0, 80)) && vis(e));
  if (!b) return false;
  b.scrollIntoView({ block: 'center' }); b.click(); return true;
}
export function checkoutUrl() {
  const a = [...document.querySelectorAll('a[href*="checkout"]')].find((x) => x.origin === location.origin);
  return a ? a.href : new URL('/checkout', location.href).href;
}
