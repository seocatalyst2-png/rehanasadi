/* Shared lead form for rehanasadi.com: an inline form in the middle of the page
   and a polite popup. Submissions are emailed via Web3Forms. */
(function () {
  'use strict';
  var ACCESS_KEY = '7396117d-fc6e-4758-b63a-c38f73dc73ac';
  var WA = 'https://wa.me/13025603106?text=Hi%20Rehan%2C%20I%20want%20to%20discuss%20my%20tracking%20setup.';
  var POPUP_DELAY_MS = 30000;     // show after 30 seconds on the page...
  var POPUP_SCROLL = 0.5;         // ...or after scrolling half the page, whichever is first
  var DISMISS_DAYS = 7;           // don't show again for 7 days after closing
  var KEY_DISMISS = 'lf_popup_dismissed';
  var KEY_DONE = 'lf_submitted';

  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }

  function fieldsHtml(p, compact) {
    return '' +
      '<input type="hidden" name="access_key" value="' + ACCESS_KEY + '" />' +
      '<div class="lf-hp" aria-hidden="true"><label for="' + p + '-bc">Leave this empty</label><input type="checkbox" name="botcheck" id="' + p + '-bc" tabindex="-1" autocomplete="off" /></div>' +
      '<div class="lf-grid">' +
        '<div class="lf-field"><label for="' + p + '-name">Your name</label><input type="text" id="' + p + '-name" name="name" autocomplete="name" required maxlength="120" /></div>' +
        '<div class="lf-field"><label for="' + p + '-email">Email</label><input type="email" id="' + p + '-email" name="email" autocomplete="email" required maxlength="160" /></div>' +
        '<div class="lf-field lf-full"><label for="' + p + '-web">Website URL</label><input type="url" id="' + p + '-web" name="website" placeholder="https://" required maxlength="300" /></div>' +
        '<div class="lf-field lf-full"><label for="' + p + '-msg">What do you need help with?' + (compact ? ' <span class="lf-opt">(optional)</span>' : '') + '</label>' +
          '<textarea id="' + p + '-msg" name="message" maxlength="4000"' + (compact ? ' rows="2"' : ' required') + ' placeholder="GA4, GTM, server-side tracking, Meta CAPI, Shopify or Google Ads conversion tracking..."></textarea></div>' +
      '</div>' +
      '<button type="submit" class="lf-submit">Send request <span aria-hidden="true">&rarr;</span></button>' +
      '<p class="lf-note">I reply by email, usually within one business day. Prefer chat? <a href="' + WA + '" target="_blank" rel="noopener">Message me on WhatsApp</a>.</p>' +
      '<div class="lf-status" role="status" aria-live="polite" hidden></div>';
  }

  function wire(form, where, onDone) {
    var status = form.querySelector('.lf-status');
    var btn = form.querySelector('.lf-submit');
    function show(kind, html) { status.className = 'lf-status ' + kind; status.innerHTML = html; status.hidden = false; }
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!form.checkValidity()) { form.reportValidity(); return; }
      var data = {};
      new FormData(form).forEach(function (v, k) { data[k] = v; });
      if (data.botcheck) return;
      delete data.botcheck;
      var path = window.location.pathname || '/';
      data.subject = 'New lead from rehanasadi.com (' + path + ', ' + where + ')';
      data.from_name = 'rehanasadi.com lead form';
      data.replyto = data.email;
      data.page = window.location.href;
      data.form = where;
      var label = btn.innerHTML;
      btn.disabled = true; btn.textContent = 'Sending...'; status.hidden = true;
      fetch('https://api.web3forms.com/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify(data)
      })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return r.ok && j.success; }); })
        .then(function (ok) {
          if (!ok) throw new Error('failed');
          form.reset();
          store(KEY_DONE, '1');
          show('lf-ok', 'Thanks! Your request was sent. I\'ll reply to your email soon.');
          if (typeof window.gtag === 'function') { window.gtag('event', 'generate_lead', { form_id: 'lead-form-' + where, form_location: path }); }
          if (onDone) onDone();
        })
        .catch(function () {
          show('lf-err', 'Sorry, your message could not be sent. Please try again, or <a href="' + WA + '" target="_blank" rel="noopener">message me on WhatsApp</a>.');
        })
        .then(function () { btn.disabled = false; btn.innerHTML = label; });
    });
  }

  /* ---------- Inline form in the middle of the page ---------- */
  function addInline() {
    if (document.getElementById('audit-request-form') || document.getElementById('lead-form-section')) return null;
    var main = document.querySelector('main');
    if (!main) return null;
    var slot = document.querySelector('[data-lead-form-slot]');
    var sections = Array.prototype.filter.call(main.children, function (el) { return el.tagName === 'SECTION' || el.tagName === 'ARTICLE'; });
    var anchor = null;
    if (!slot) {
      if (sections.length >= 2) anchor = sections[Math.floor(sections.length / 2)];
      else if (sections.length === 1 && sections[0].tagName === 'ARTICLE') anchor = null;
    }
    var sec = document.createElement('section');
    sec.className = 'lf-section';
    sec.id = 'lead-form-section';
    sec.setAttribute('aria-labelledby', 'lf-inline-title');
    sec.innerHTML = '<div class="ds-container"><div class="lf-card">' +
      '<div class="lf-eyebrow">Free tracking review</div>' +
      '<h2 class="lf-title" id="lf-inline-title">Is your tracking costing you sales?</h2>' +
      '<p class="lf-intro">Tell me about your setup and I\'ll point out what\'s broken and how to fix it.</p>' +
      '<form class="lf-form" novalidate>' + fieldsHtml('lfi', false) + '</form></div></div>';
    if (slot) slot.parentNode.replaceChild(sec, slot);
    else if (anchor) main.insertBefore(sec, anchor);
    else main.appendChild(sec);
    wire(sec.querySelector('form'), 'inline');
    return sec;
  }

  /* ---------- Popup ---------- */
  function addPopup(inline) {
    if (store(KEY_DONE)) return;
    var last = parseInt(store(KEY_DISMISS) || '0', 10);
    if (last && Date.now() - last < DISMISS_DAYS * 864e5) return;

    var shown = false, lastFocus = null, timer = null;
    var ov = document.createElement('div');
    ov.className = 'lf-overlay';
    ov.hidden = true;
    ov.innerHTML = '<div class="lf-dialog" role="dialog" aria-modal="true" aria-labelledby="lf-pop-title">' +
      '<button type="button" class="lf-close" aria-label="Close">&times;</button>' +
      '<div class="lf-eyebrow">Free tracking review</div>' +
      '<h2 class="lf-title" id="lf-pop-title">Not sure your conversions are tracked right?</h2>' +
      '<p class="lf-intro">Send your website and I\'ll tell you what\'s missing in GA4, GTM, Meta or Google Ads tracking.</p>' +
      '<form class="lf-form" novalidate>' + fieldsHtml('lfp', true) + '</form></div>';
    document.body.appendChild(ov);

    function close() {
      ov.classList.remove('lf-open');
      document.body.classList.remove('lf-lock');
      setTimeout(function () { ov.hidden = true; }, 200);
      if (!store(KEY_DONE)) store(KEY_DISMISS, String(Date.now()));
      document.removeEventListener('keydown', onKey);
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }
    function onKey(e) { if (e.key === 'Escape') close(); }
    function inlineInView() {
      if (!inline) return false;
      var r = inline.getBoundingClientRect();
      return r.top < window.innerHeight && r.bottom > 0;
    }
    function busyTyping() {
      var a = document.activeElement;
      return a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
    }
    function open() {
      if (shown) return;
      if (inlineInView() || busyTyping()) return; // try again on the next trigger
      shown = true;
      clearTimeout(timer);
      window.removeEventListener('scroll', onScroll);
      lastFocus = document.activeElement;
      ov.hidden = false;
      document.body.classList.add('lf-lock');
      requestAnimationFrame(function () { ov.classList.add('lf-open'); });
      document.addEventListener('keydown', onKey);
      var first = ov.querySelector('input[name="name"]');
      if (first) setTimeout(function () { first.focus({ preventScroll: true }); }, 250);
    }
    function onScroll() {
      var h = document.documentElement.scrollHeight - window.innerHeight;
      if (h > 0 && window.scrollY / h >= POPUP_SCROLL) open();
    }
    ov.querySelector('.lf-close').addEventListener('click', close);
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    wire(ov.querySelector('form'), 'popup', function () { setTimeout(close, 2500); });
    timer = setTimeout(function retry() { open(); if (!shown) timer = setTimeout(retry, 10000); }, POPUP_DELAY_MS);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.lfOpenPopup = function () { shown = false; open(); }; // handy for testing
  }

  /* ---------- WhatsApp button ---------- */
  // Last item in <main>: part of the page's main landmark, and clear of the footer (see lead-form.css).
  // The homepage and Florida page style their own button in whatsapp-float.js.
  function placeWhatsApp() {
    var cta = document.querySelector('.whatsapp-float-cta'), main = document.querySelector('main');
    if (!cta || !main) return;
    main.appendChild(cta);
    if (!document.getElementById('wa-float-inline-styles')) cta.classList.add('wa-rest');
  }

  function init() { var inline = addInline(); placeWhatsApp(); if (!document.querySelector('[data-no-lead-popup]')) addPopup(inline); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
