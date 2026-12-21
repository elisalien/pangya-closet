// Makes sure the service worker serves the imported data before the viewer starts.
// No imported client -> back to the import page.
const MAIN = './main.js?v=179';

async function boot() {
  if (!('serviceWorker' in navigator)) throw new Error('service workers indisponibles');
  await navigator.serviceWorker.register('../sw.js');
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    // first visit: the worker claims the page right after activation
    await new Promise((resolve) => {
      navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
      setTimeout(resolve, 3000);
    });
    if (!navigator.serviceWorker.controller) {
      // one reload at most: a worker that never takes control would reload forever
      if (sessionStorage.getItem('sw-reload')) throw new Error('le service worker ne prend pas la main (recharge la page)');
      sessionStorage.setItem('sw-reload', '1');
      location.reload();
      return;
    }
  }
  sessionStorage.removeItem('sw-reload');
  const r = await fetch('manifest.json', { method: 'HEAD', cache: 'no-store' });
  if (!r.ok) { location.replace('../'); return; }
  await import(MAIN);
}

boot().catch((e) => {
  document.body.insertAdjacentHTML('beforeend',
    `<p style="position:fixed;inset:auto 0 0 0;margin:0;padding:12px;background:#c0264b;color:#fff;font:600 14px Inter,sans-serif">
     Impossible de démarrer : ${e.message}. <a href="../" style="color:#fff">Retour à l'import</a></p>`);
});
