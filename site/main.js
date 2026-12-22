// Pangya Creator – petites interactions : apparition au scroll, looks animés et vue en grand.
(function () {
  document.documentElement.classList.add('js');
  var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var hasIO = 'IntersectionObserver' in window;

  // ---------- Téléchargement ----------
  // Nouvelle version : changer seulement ce bloc (et le lien Windows de secours dans index.html).
  var BASE = 'https://github.com/elisalien/pangya-closet/releases/download/v1.4.0/';
  var RELEASE = {
    version: '1.4.0',
    // tailles en Mo ; les textes (configuration requise, question du lien secondaire) sont dans i18n.js, DL
    win: {
      name: 'Windows',
      main: { file: 'Pangya-Closet-Setup-1.4.0.exe', size: 178 },
      alt: { file: 'Pangya-Closet-arm64-Setup-1.4.0.exe', size: 172 }
    },
    mac: {
      name: 'Mac',
      main: { file: 'Pangya-Closet-1.4.0-mac-arm64.dmg', size: 218 },
      alt: { file: 'Pangya-Closet-1.4.0-mac-x64.dmg', size: 224 }
    },
    linux: {
      name: 'Linux',
      main: { file: 'Pangya-Closet-1.4.0-linux-x86_64.AppImage', size: 223 }
    }
  };

  // ---------- Langue (FR / EN) ----------
  // Le français est dans la page ; l'anglais vient de i18n.js. Le choix est gardé pour la prochaine visite.
  var I18N = window.I18N || { en: {}, DL: {} };
  var lang = 'fr';
  var nodes = document.querySelectorAll('[data-i18n]');
  var attrNodes = document.querySelectorAll('[data-i18n-attr]');
  var FR = {};
  nodes.forEach(function (el) { FR[el.dataset.i18n] = el.innerHTML; });
  attrNodes.forEach(function (el) {
    el.dataset.i18nAttr.split(';').forEach(function (pair) {
      var p = pair.split(':');
      FR[p[1]] = el.getAttribute(p[0]);
    });
  });
  function t(key) { return lang === 'en' && I18N.en[key] != null ? I18N.en[key] : FR[key]; }
  function D(key) { return (I18N.DL[lang] || I18N.DL.fr || {})[key] || ''; }

  function pickLang() {
    var q = /[?&]lang=(fr|en)\b/.exec(location.search);
    if (q) return q[1];
    try { var saved = localStorage.getItem('lang'); if (saved === 'fr' || saved === 'en') return saved; } catch (e) {}
    var list = navigator.languages || [navigator.language || 'fr'];
    return /^fr/i.test(list[0] || 'fr') ? 'fr' : 'en';
  }

  var langBox = document.querySelector('.lang');
  var currentOs = 'win';
  function setLang(l, save) {
    lang = l === 'en' ? 'en' : 'fr';
    document.documentElement.lang = lang;
    nodes.forEach(function (el) { el.innerHTML = t(el.dataset.i18n); });
    attrNodes.forEach(function (el) {
      el.dataset.i18nAttr.split(';').forEach(function (pair) {
        var p = pair.split(':');
        el.setAttribute(p[0], t(p[1]));
      });
    });
    if (langBox) langBox.querySelectorAll('[data-lang]').forEach(function (b) {
      b.setAttribute('aria-pressed', b.dataset.lang === lang ? 'true' : 'false');
    });
    if (dls.length) showOs(currentOs);
    if (save) { try { localStorage.setItem('lang', lang); } catch (e) {} }
  }
  if (langBox) {
    langBox.hidden = false;
    langBox.addEventListener('click', function (e) {
      var b = e.target.closest('[data-lang]');
      if (b) setLang(b.dataset.lang, true);
    });
  }

  function guessOs() {
    var p = ((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '') + ' ' + navigator.userAgent;
    if (/iPhone|iPad|Android/i.test(p)) return 'win'; // téléphone : on montre Windows, le choix reste là
    if (/Mac/i.test(p)) return 'mac';
    if (/Linux|X11|CrOS/i.test(p)) return 'linux';
    return 'win';
  }

  var dls = document.querySelectorAll('[data-dl]');
  function showOs(os) {
    currentOs = os;
    var r = RELEASE[os];
    dls.forEach(function (dl) {
      var btn = dl.querySelector('[data-dl-btn]');
      btn.href = BASE + r.main.file;
      dl.querySelector('[data-dl-label]').textContent = D('get') + r.name;
      dl.querySelector('[data-dl-meta]').textContent = 'Version ' + RELEASE.version + ' · ' + r.main.size + ' ' + D('mb') + ' · ' + D(os);
      dl.querySelectorAll('[data-os]').forEach(function (b) {
        b.setAttribute('aria-pressed', b.dataset.os === os ? 'true' : 'false');
      });
      var alt = dl.querySelector('[data-dl-alt]');
      alt.textContent = '';
      if (r.alt) {
        alt.append(D(os + 'Alt') + ' ');
        var a = document.createElement('a');
        a.href = BASE + r.alt.file;
        a.setAttribute('download', '');
        a.textContent = D('alt') + ' (' + r.alt.size + ' ' + D('mb') + ')';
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
  currentOs = guessOs();
  setLang(pickLang(), false);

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

  // Vidéos à fond transparent : WebM VP9 avec couche alpha. Safari ne gère pas cette
  // transparence (il afficherait un fond noir) : il garde l'image d'attente PNG.
  var ua = navigator.userAgent;
  var safari = /Safari\//.test(ua) && !/Chrome\/|Chromium\/|Edg\/|Android/.test(ua) || /iPhone|iPad|iPod/.test(ua);
  var probe = document.createElement('video');
  var alphaOK = !safari && !!probe.canPlayType('video/webm; codecs="vp9"');
  function canPlay(url) { return !!url && (!/\.webm(\?|$)/.test(url) || alphaOK); }
  function play(v) { var p = v.play(); if (p && p.catch) p.catch(function () {}); }

  // Looks animés : la vidéo se charge et joue en boucle seulement quand elle est à l'écran.
  // Si le système demande moins d'animations, on garde l'image d'attente.
  var videos = [];
  document.querySelectorAll('.card video').forEach(function (v) {
    var url = v.getAttribute('data-src');
    if (url && canPlay(url) && !calm) v.src = url;
    if (v.getAttribute('src')) videos.push(v);
  });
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

  // Perso de l'en-tête : la vidéo transparente passe par-dessus l'image fixe dès qu'elle joue.
  var heroVid = document.querySelector('.hero__vid');
  if (heroVid && !calm && canPlay(heroVid.getAttribute('data-src'))) {
    var art = heroVid.parentNode;
    heroVid.addEventListener('playing', function () { art.classList.add('is-playing'); }, { once: true });
    heroVid.src = heroVid.getAttribute('data-src');
    if (hasIO) {
      new IntersectionObserver(function (entries) {
        entries.forEach(function (e) { if (e.isIntersecting) play(heroVid); else heroVid.pause(); });
      }).observe(heroVid);
    } else {
      play(heroVid);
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
      var url = card.dataset.video || small.currentSrc || small.src;
      if (canPlay(url)) big.src = url; // sinon (Safari et vidéo transparente) : l'image en grand
      else big.removeAttribute('src');
      big.setAttribute('aria-label', small.getAttribute('aria-label') || '');
      lastCard = card;
      box.showModal();
      if (!big.getAttribute('src')) big.controls = false; else if (calm) big.controls = true; else play(big);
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
