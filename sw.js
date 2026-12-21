// Loop Trainer Service Worker — enables full offline use
// v62: robuster Offline-Start
//  - jeder Seitenaufruf der App (egal ob ".../", ".../index.html", mit ?… oder #…)
//    bekommt die gespeicherte index.html — vorher fiel z. B. ".../?…" oder eine
//    leicht andere Start-Adresse offline ins Leere
//  - Dateien werden beim Installieren direkt vom Server geholt (am Browser-Cache vorbei)
//    und erst gespeichert, wenn alle drei vollständig da sind
//  - fehlt die Offline-Kopie (z. B. vom Handy-Speicher geräumt), wird sie beim nächsten
//    Online-Start automatisch neu angelegt; offline kommt statt der Browser-Fehlerseite
//    ein klarer Hinweis
var CACHE_NAME = 'loop-trainer-v62';
var CACHE_PREFIX = 'loop-trainer-';
var URLS_TO_CACHE = [
  './',
  './index.html',
  './manifest.json'
];
var INDEX_URL = new URL('./index.html', self.registration.scope).href;

// Weitergeleitete Antworten (z. B. ".../repo" -> ".../repo/") darf Safari nicht als
// Seite ausliefern — daher eine "saubere" Kopie speichern.
function cleanResponse(resp) {
  if (!resp.redirected) return Promise.resolve(resp);
  return resp.blob().then(function(body) {
    return new Response(body, { status: resp.status, statusText: resp.statusText, headers: resp.headers });
  });
}

function fetchAndStore(cache, url) {
  return fetch(new Request(url, { cache: 'reload' })).then(function(resp) {
    if (!resp || !resp.ok) throw new Error('HTTP ' + (resp ? resp.status : '?') + ' for ' + url);
    return cleanResponse(resp).then(function(r) { return cache.put(url, r); });
  });
}

function cacheAppFiles() {
  return caches.open(CACHE_NAME).then(function(cache) {
    return Promise.all(URLS_TO_CACHE.map(function(u) { return fetchAndStore(cache, u); }));
  });
}

// Install: alle App-Dateien holen; schlägt eine fehl, bleibt die alte Version aktiv
self.addEventListener('install', function(e) {
  e.waitUntil(cacheAppFiles().then(function() { return self.skipWaiting(); }));
});

// Activate: alte Loop-Trainer-Caches löschen (erst jetzt, wo der neue komplett ist)
self.addEventListener('activate', function(e) {
  e.waitUntil(
    caches.keys().then(function(names) {
      return Promise.all(
        names.filter(function(n) { return n.indexOf(CACHE_PREFIX) === 0 && n !== CACHE_NAME; })
             .map(function(n) { return caches.delete(n); })
      );
    }).then(function() { return self.clients.claim(); })
  );
});

var OFFLINE_HTML =
  '<!DOCTYPE html><html><head><meta charset="UTF-8">' +
  '<meta name="viewport" content="width=device-width, initial-scale=1.0">' +
  '<title>Loop Trainer – offline</title></head>' +
  '<body style="background:#0e0e0e;color:#f2f2f7;font-family:-apple-system,sans-serif;padding:40px 24px;text-align:center">' +
  '<h2 style="color:#0a84ff">Loop Trainer</h2>' +
  '<p>Die Offline-Kopie der App fehlt auf diesem Gerät (vermutlich vom System beim Speicher-Aufräumen gelöscht).</p>' +
  '<p>Bitte die App <b>einmal mit Internet</b> öffnen — danach geht sie wieder offline.</p>' +
  '<p style="color:#8e8e93;font-size:13px">Deine Aufnahmen und Grooves sind davon nicht betroffen, solange der Browser sie nicht ebenfalls gelöscht hat.</p>' +
  '</body></html>';

function offlinePage() {
  return new Response(OFFLINE_HTML, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

function isAppPage(req) {
  if (req.mode === 'navigate') return true;
  var acc = req.headers.get('accept') || '';
  return req.method === 'GET' && acc.indexOf('text/html') !== -1;
}

self.addEventListener('fetch', function(e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  if (req.url.indexOf('http') !== 0) return;              // blob:, data: usw. nicht anfassen
  if (new URL(req.url).origin !== self.location.origin) return;

  if (isAppPage(req)) {
    // Seitenaufruf: immer die gespeicherte index.html (Cache-first wie bisher —
    // neue Versionen kommen über die neue CACHE_NAME in sw.js)
    e.respondWith(
      caches.match(INDEX_URL).then(function(hit) {
        if (hit) return hit;
        // Offline-Kopie fehlt -> aus dem Netz holen und dabei neu anlegen
        return fetch(req).then(function(resp) {
          if (resp && resp.ok) {
            e.waitUntil(caches.open(CACHE_NAME).then(function(cache) {
              return Promise.all(URLS_TO_CACHE.map(function(u) { return fetchAndStore(cache, u); }));
            }).then(null, function() {}));
          }
          return resp;
        }, function() { return offlinePage(); });
      })
    );
    return;
  }

  // Sonstige Dateien (manifest.json …): Cache, sonst Netz
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(function(hit) {
      return hit || fetch(req).then(null, function() {
        return new Response('', { status: 504, statusText: 'offline' });
      });
    })
  );
});
