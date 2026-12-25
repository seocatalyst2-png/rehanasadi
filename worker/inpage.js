// ---- functions that run inside the store's page ----
export function pageInfo() {
  const S = window.Shopify, html = document.documentElement.outerHTML.slice(0, 400000);
  const platform = S?.shop || /cdn\.shopify\.com/.test(html) ? 'Shopify' : /woocommerce/i.test(html) ? 'WooCommerce' : /Magento_/i.test(html) ? 'Magento' : /bigcommerce\.com/i.test(html) ? 'BigCommerce' : /wixstatic\.com/.test(html) ? 'Wix' : /squarespace/i.test(html) ? 'Squarespace' : '';
  let consentDefault = null;
  for (const e of window.dataLayer || []) { try { if (e && e[0] === 'consent' && e[1] === 'default' && !consentDefault) { consentDefault = {}; for (const k of ['ad_storage', 'analytics_storage', 'ad_user_data', 'ad_personalization']) if (typeof e[2]?.[k] === 'string') consentDefault[k] = e[2][k]; } } catch {} }
  return { platform, consentDefault, title: document.title, wall: /just a moment|attention required|access denied/i.test(document.title) || !!document.querySelector('form[action*="/password"] input[type=password]') };
}
export function cookieBanner(click) {
  const vis = (e) => { const r = e.getBoundingClientRect(), c = getComputedStyle(e); return r.width > 20 && r.height > 10 && c.visibility !== 'hidden' && c.display !== 'none' && +c.opacity > 0.1; };
  const known = ['#onetrust-accept-btn-handler', '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll', '#CybotCookiebotDialogBodyButtonAccept', '#shopify-pc__banner__btn-accept', '.cky-btn-accept', '.iubenda-cs-accept-btn', '#didomi-notice-agree-button', '.cmplz-accept', '#cookiescript_accept', '.cc-btn.cc-allow', '.cc-btn.cc-dismiss', '#cookie_action_close_header', '.osano-cm-accept-all', '#truste-consent-button'];
  let b = known.map((s) => document.querySelector(s)).find((e) => e && vis(e));
  if (!b) {
    const re = /^(accept|accept all|accept (all )?cookies|allow all|allow (all )?cookies|allow|i agree|agree|got it|ok|okay|alles accepteren|accepteren|akkoord|alle akzeptieren|akzeptieren|tout accepter|accepter|aceptar( todo| todas)?|accetta( tutti)?|aceitar)$/i;
    b = [...document.querySelectorAll('button,a[role=button],[role=button],input[type=button]')].filter((e) => re.test((e.innerText || e.value || '').trim()) && vis(e)).find((e) => { let n = e; for (let i = 0; i < 6 && n && n !== document.body; i++, n = n.parentElement) if (/cookie|consent|tracking technolog/i.test(n.innerText || '')) return true; return false; });
  }
  if (b && click) b.click();
  return !!b;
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
