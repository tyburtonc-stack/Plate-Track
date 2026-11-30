// PlateTrack website: mobile menu, install steps for the visitor's device, tutorial contents and image zoom.
(function () {
  // Mobile menu
  var menuBtn = document.querySelector('.menu-btn');
  var links = document.getElementById('nav-links');
  if (menuBtn && links) {
    menuBtn.addEventListener('click', function () {
      var open = links.classList.toggle('open');
      menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    links.addEventListener('click', function (e) {
      if (e.target.closest('a')) { links.classList.remove('open'); menuBtn.setAttribute('aria-expanded', 'false'); }
    });
  }

  // Which device is this? Used to open the right install steps.
  function device() {
    var ua = navigator.userAgent || '';
    var iPadOS = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
    if (/iPhone|iPad|iPod/.test(ua) || iPadOS) return 'ios';
    if (/Android/.test(ua)) return 'android';
    return 'desktop';
  }

  // Download page: tabs for iPhone / Android / computer
  var tabs = Array.prototype.slice.call(document.querySelectorAll('[role="tab"]'));
  if (tabs.length) {
    var select = function (tab, focus) {
      tabs.forEach(function (t) {
        var on = t === tab;
        t.setAttribute('aria-selected', on ? 'true' : 'false');
        t.tabIndex = on ? 0 : -1;
        document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
      });
      if (focus) tab.focus();
    };
    tabs.forEach(function (t, i) {
      t.addEventListener('click', function () { select(t); });
      t.addEventListener('keydown', function (e) {
        var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (d) { e.preventDefault(); select(tabs[(i + d + tabs.length) % tabs.length], true); }
      });
    });
    var mine = device();
    var wanted = (location.hash || '').replace('#', '');
    var start = tabs.filter(function (t) { return t.dataset.device === wanted; })[0]
      || tabs.filter(function (t) { return t.dataset.device === mine; })[0] || tabs[0];
    tabs.forEach(function (t) {
      if (t.dataset.device === mine) {
        var b = document.createElement('span'); b.className = 'here'; b.textContent = 'Your device'; t.appendChild(b);
      }
    });
    select(start);
  }

  // Tutorials: highlight the one in view in the contents
  var toc = Array.prototype.slice.call(document.querySelectorAll('.toc a'));
  if (toc.length && 'IntersectionObserver' in window) {
    var byId = {};
    toc.forEach(function (a) { byId[a.getAttribute('href').slice(1)] = a; });
    var current = null;
    var obs = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        var a = byId[en.target.id];
        if (!a || a === current) return;
        if (current) current.classList.remove('on');
        a.classList.add('on'); current = a;
        // Keep the active chip visible in the sideways list on small screens
        var list = a.closest('ol');
        if (list && list.scrollWidth > list.clientWidth) {
          list.scrollTo({ left: a.offsetLeft - 20, behavior: 'smooth' });
        }
      });
    }, { rootMargin: '-35% 0px -60% 0px' });
    document.querySelectorAll('.tut').forEach(function (s) { obs.observe(s); });
  }

  // Tutorials: dots under each swipeable row of steps (phones)
  document.querySelectorAll('.steps').forEach(function (row) {
    var steps = row.querySelectorAll('.step');
    var dots = row.parentElement.querySelector('.dots');
    if (!dots || steps.length < 2) return;
    for (var i = 0; i < steps.length; i++) dots.appendChild(document.createElement('i'));
    var mark = function () {
      var w = steps[0].getBoundingClientRect().width + 16;
      var n = Math.min(steps.length - 1, Math.round(row.scrollLeft / w));
      Array.prototype.forEach.call(dots.children, function (d, j) { d.classList.toggle('on', j === n); });
    };
    row.addEventListener('scroll', mark, { passive: true });
    mark();
  });

  // Tap a screenshot to see it full size
  var shots = document.querySelectorAll('.step .phone img');
  if (shots.length) {
    var box = document.createElement('div');
    box.className = 'lightbox';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Screenshot');
    box.innerHTML = '<img alt=""><button type="button" aria-label="Close">&times;</button>';
    document.body.appendChild(box);
    var big = box.querySelector('img');
    var lastFocus = null;
    var close = function () { box.classList.remove('open'); if (lastFocus) lastFocus.focus(); };
    box.addEventListener('click', close);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && box.classList.contains('open')) close(); });
    shots.forEach(function (img) {
      img.tabIndex = 0;
      img.setAttribute('role', 'button');
      var open = function () {
        lastFocus = img;
        big.src = img.currentSrc || img.src; big.alt = img.alt;
        box.classList.add('open');
        box.querySelector('button').focus();
      };
      img.addEventListener('click', open);
      img.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    });
  }
})();
