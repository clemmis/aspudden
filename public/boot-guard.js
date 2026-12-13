/* Kiosk safety net. If the app has not started within 10 s (for example a stale cached index.html pointing at
   assets removed by a newer deploy, or a flaky network at power-on), reload with a cache-busting parameter.
   At most 3 attempts per 10 minutes, so a real incompatibility cannot cause a reload loop. Plain ES5 on purpose. */
(function () {
  var KEY = 'hemma.bootRetries';
  setTimeout(function () {
    if (window.__hemmaBooted) { try { sessionStorage.removeItem(KEY); } catch (e) {} return; }
    var now = Date.now(), log = [];
    try { log = JSON.parse(sessionStorage.getItem(KEY) || '[]'); } catch (e) {}
    log = log.filter(function (t) { return now - t < 600000; });
    if (log.length >= 3) {
      document.body.innerHTML = '<p style="color:#C5BBA3;font:20px sans-serif;padding:48px">Hemma kunde inte starta. Försöker igen om en stund …</p>';
      setTimeout(function () { location.reload(); }, 600000);
      return;
    }
    log.push(now);
    try { sessionStorage.setItem(KEY, JSON.stringify(log)); } catch (e) {}
    var sep = location.search ? '&' : '?';
    location.replace(location.pathname + location.search.replace(/[?&]_r=\d+/, '') + sep + '_r=' + now + location.hash);
  }, 10000);
})();
