/* Behaviour for the long-article layout (see article.css): contents navigation,
   checklist progress, copy and print. The page works without it. */
(function () {
  'use strict';
  var all = function (sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); };

  /* ---------- Contents ---------- */
  var nav = document.querySelector('.ar-nav');
  if (nav) {
    var btn = nav.querySelector('.ar-nav-btn');
    var now = nav.querySelector('.ar-nav-now');
    var links = all('ol a', nav);
    var current = null, observer = null;

    var setOpen = function (open) {
      nav.classList.toggle('open', open);
      btn.setAttribute('aria-expanded', open);
    };
    var mark = function (link) {
      if (link === current) return;
      if (current) current.removeAttribute('aria-current');
      current = link;
      link.setAttribute('aria-current', 'location');
      now.textContent = link.textContent;
      if (nav.scrollHeight > nav.clientHeight) {
        var r = link.getBoundingClientRect(), n = nav.getBoundingClientRect();
        if (r.top < n.top || r.bottom > n.bottom) nav.scrollTop += r.top - n.top - n.height / 2;
      }
    };
    // The current section is the one that crosses a thin line below the sticky bars.
    var watch = function () {
      if (observer) observer.disconnect();
      observer = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (e.isIntersecting) mark(links.filter(function (a) { return a.hash === '#' + e.target.id; })[0]);
        });
      }, { rootMargin: '-180px 0px -' + Math.max(0, window.innerHeight - 182) + 'px 0px' });
      links.forEach(function (a) {
        var section = document.getElementById(a.hash.slice(1));
        if (section) observer.observe(section);
      });
    };
    if ('IntersectionObserver' in window) {
      watch();
      window.addEventListener('resize', watch);
    }

    btn.addEventListener('click', function () { setOpen(!nav.classList.contains('open')); });
    nav.addEventListener('click', function (e) { if (e.target.closest('a')) setOpen(false); });
    document.addEventListener('click', function (e) { if (!nav.contains(e.target)) setOpen(false); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && nav.classList.contains('open')) { setOpen(false); btn.focus(); }
    });
  }

  /* ---------- Checklist ---------- */
  var box = document.querySelector('[data-progress]');
  if (box) {
    var key = box.getAttribute('data-key') || 'tracking-audit-checklist'; // one per article, so ticks don't mix
    var list = document.getElementById(box.getAttribute('data-progress'));
    var ticks = all('input[type=checkbox]', list);
    var bar = box.querySelector('progress');
    var text = box.querySelector('[role=status] strong');
    var confirmBox = document.getElementById('ar-confirm');
    var reset = document.querySelector('[data-reset]');

    var render = function () {
      var done = ticks.filter(function (t) { return t.checked; }).length;
      text.textContent = done + ' of ' + ticks.length;
      bar.value = done;
      all('tbody', list).forEach(function (group) {
        var boxes = all('input', group), n = boxes.filter(function (t) { return t.checked; }).length;
        var count = group.querySelector('.ar-count');
        count.textContent = n + ' of ' + boxes.length;
        count.classList.toggle('all', n === boxes.length);
      });
    };
    var save = function () {
      try {
        localStorage.setItem(key, JSON.stringify(ticks.filter(function (t) { return t.checked; }).map(function (t) { return t.id; })));
      } catch (e) { /* storage blocked: ticks last until the page closes */ }
      render();
    };
    var ask = function (open) {
      confirmBox.hidden = !open;
      reset.setAttribute('aria-expanded', open);
      (open ? confirmBox.querySelector('[data-reset-no]') : reset).focus();
    };

    try {
      var saved = JSON.parse(localStorage.getItem(key) || '[]');
      ticks.forEach(function (t) { t.checked = saved.indexOf(t.id) > -1; });
    } catch (e) { /* nothing saved */ }
    if (ticks.some(function (t) { return t.checked; })) render();
    list.addEventListener('change', save);
    reset.addEventListener('click', function () { ask(confirmBox.hidden); });
    confirmBox.addEventListener('keydown', function (e) { if (e.key === 'Escape') ask(false); });
    confirmBox.querySelector('[data-reset-no]').addEventListener('click', function () { ask(false); });
    confirmBox.querySelector('[data-reset-yes]').addEventListener('click', function () {
      ticks.forEach(function (t) { t.checked = false; });
      save();
      ask(false);
    });

    document.getElementById('ar-print').addEventListener('click', function () {
      document.body.classList.add('ar-printing');
      window.print();
    });
    window.addEventListener('afterprint', function () { document.body.classList.remove('ar-printing'); });
  }

  /* ---------- Copy a table for a spreadsheet ---------- */
  all('[data-copy]').forEach(function (button) {
    button.addEventListener('click', function () {
      var status = button.parentNode.querySelector('[role=status]');
      var rows = all('#' + button.getAttribute('data-copy') + ' tr').map(function (row) {
        return Array.prototype.map.call(row.cells, function (cell) {
          var tick = cell.querySelector('input');
          if (tick) return tick.checked ? 'Done' : 'Open';
          var copy = cell.cloneNode(true);
          all('.ar-count', copy).forEach(function (c) { c.remove(); });
          return copy.textContent.trim();
        }).join('\t');
      }).join('\n');
      var ok = function () { status.textContent = 'Copied. Paste it into a spreadsheet.'; };
      var no = function () { status.textContent = 'Copying was blocked. Select the table and copy it by hand.'; };
      if (navigator.clipboard) navigator.clipboard.writeText(rows).then(ok, no); else no();
    });
  });
})();
