// Pangya Creator – petites interactions : apparition au scroll, looks animés et vue en grand.
(function () {
  document.documentElement.classList.add('js');
  var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var hasIO = 'IntersectionObserver' in window;

  // ---------- Téléchargement ----------
  // Nouvelle version : changer seulement ce bloc (et le lien Windows de secours dans index.html).
  var BASE = 'https://github.com/elisalien/pangya-closet/releases/download/v1.2.0/';
  var RELEASE = {
    version: '1.2.0',
    win: {
      name: 'Windows',
      main: { file: 'Pangya-Closet-Setup-1.2.0.exe', size: '176 Mo', req: 'Windows 10 et 11' },
      alt: { text: 'PC avec processeur ARM ?', file: 'Pangya-Closet-arm64-Setup-1.2.0.exe', size: '170 Mo' }
    },
    mac: {
      name: 'Mac',
      main: { file: 'Pangya-Closet-1.2.0-mac-arm64.dmg', size: '211 Mo', req: 'puce Apple (M1 et plus), macOS 12 ou plus' },
      alt: { text: 'Mac avec processeur Intel ?', file: 'Pangya-Closet-1.2.0-mac-x64.dmg', size: '218 Mo' }
    },
    linux: {
      name: 'Linux',
      main: { file: 'Pangya-Closet-1.2.0-linux-x86_64.AppImage', size: '216 Mo', req: 'AppImage 64 bits' }
    }
  };

  function guessOs() {
    var p = ((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '') + ' ' + navigator.userAgent;
    if (/iPhone|iPad|Android/i.test(p)) return 'win'; // téléphone : on montre Windows, le choix reste là
    if (/Mac/i.test(p)) return 'mac';
    if (/Linux|X11|CrOS/i.test(p)) return 'linux';
    return 'win';
  }

  var dls = document.querySelectorAll('[data-dl]');
  function showOs(os) {
    var r = RELEASE[os];
    dls.forEach(function (dl) {
      var btn = dl.querySelector('[data-dl-btn]');
      btn.href = BASE + r.main.file;
      dl.querySelector('[data-dl-label]').textContent = 'Télécharger pour ' + r.name;
      dl.querySelector('[data-dl-meta]').textContent = 'Version ' + RELEASE.version + ' · ' + r.main.size + ' · ' + r.main.req;
      dl.querySelectorAll('[data-os]').forEach(function (b) {
        b.setAttribute('aria-pressed', b.dataset.os === os ? 'true' : 'false');
      });
      var alt = dl.querySelector('[data-dl-alt]');
      alt.textContent = '';
      if (r.alt) {
        alt.append(r.alt.text + ' ');
        var a = document.createElement('a');
        a.href = BASE + r.alt.file;
        a.setAttribute('download', '');
        a.textContent = 'Télécharger cette version (' + r.alt.size + ')';
        alt.append(a);
      }
    });
  }
  dls.forEach(function (dl) {
    var pick = dl.querySelector('.dl__pick');
    pick.hidden = false;
    pick.addEventListener('click', function (e) {
      var b = e.target.closest('[data-os]');
      if (b) showOs(b.dataset.os);
    });
  });
  if (dls.length) showOs(guessOs());

  // Apparition au scroll
  var items = document.querySelectorAll('.reveal');
  if (hasIO) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) {
          e.target.classList.add('is-in');
          io.unobserve(e.target);
        }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.1 });
    items.forEach(function (el) { io.observe(el); });
  } else {
    items.forEach(function (el) { el.classList.add('is-in'); });
  }

  // Looks animés : la vidéo se charge et joue en boucle seulement quand elle est à l'écran.
  // Si le système demande moins d'animations, on garde l'image d'attente.
  function play(v) { var p = v.play(); if (p && p.catch) p.catch(function () {}); }
  var videos = document.querySelectorAll('.card video');
  if (!calm) {
    if (hasIO) {
      var vio = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (e.isIntersecting) play(e.target); else e.target.pause();
        });
      }, { threshold: 0.25 });
      videos.forEach(function (v) { vio.observe(v); });
    } else {
      videos.forEach(play);
    }
  }

  // Vue en grand
  var box = document.querySelector('.lightbox');
  if (!box || typeof box.showModal !== 'function') return;
  var big = box.querySelector('video');
  var lastCard = null;

  document.querySelectorAll('.card').forEach(function (card) {
    card.addEventListener('click', function () {
      var small = card.querySelector('video');
      big.poster = small.poster;
      big.src = card.dataset.video || small.currentSrc || small.src;
      big.setAttribute('aria-label', small.getAttribute('aria-label') || '');
      lastCard = card;
      box.showModal();
      if (calm) big.controls = true; else play(big);
    });
  });

  box.querySelector('.lightbox__close').addEventListener('click', function () { box.close(); });
  // Clic en dehors du look : fermer
  box.addEventListener('click', function (e) { if (e.target === box) box.close(); });
  box.addEventListener('close', function () {
    big.pause();
    big.removeAttribute('src');
    big.load();
    if (lastCard) lastCard.focus();
  });
})();
