const CACHE_NAME = 'memo-eleve-v149';
// Cache à part pour KaTeX (formules mathématiques) : rempli à la première
// utilisation d'une formule, et conservé d'une version de l'app à l'autre pour
// ne pas obliger à le retélécharger à chaque mise à jour.
const CACHE_VENDOR = 'memo-eleve-vendor-katex-1';
const FICHIERS_A_METTRE_EN_CACHE = [
    './',
    './index.html',
    './app.js',
    './compte.js',
    './manifest.json',
    './icon-192.png',
    './icon-512.png'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) =>
            // { cache: 'reload' } force le navigateur à re-télécharger chaque
            // fichier sur le réseau plutôt que de réutiliser une copie déjà
            // présente dans le cache HTTP standard — sinon, même une nouvelle
            // version de ce fichier peut récupérer un app.js/index.html périmé
            // et l'app reste bloquée sur l'ancienne version malgré le nouveau
            // CACHE_NAME.
            Promise.all(
                FICHIERS_A_METTRE_EN_CACHE.map((url) =>
                    fetch(url, { cache: 'reload' }).then((reponse) => cache.put(url, reponse))
                )
            )
        )
    );
    // Pas de self.skipWaiting() automatique ici : une mise à jour doit rester
    // "en attente" jusqu'à ce que l'élève clique sur "Mettre à jour" dans la
    // bannière (voir appliquerMiseAJourDisponible() dans app.js). Pour une
    // toute première installation (aucun SW existant), l'activation se fait
    // normalement sans avoir besoin de skipWaiting.
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((noms) =>
            Promise.all(noms.filter((n) => n !== CACHE_NAME && n !== CACHE_VENDOR).map((n) => caches.delete(n)))
        )
    );
    self.clients.claim();
});

self.addEventListener('fetch', (event) => {
    if (event.request.method !== 'GET') return;
    // Les échanges avec le compte en ligne ne passent jamais par le cache.
    if (new URL(event.request.url).hostname.endsWith('.supabase.co')) return;
    event.respondWith(
        caches.match(event.request).then((reponseCache) => {
            if (reponseCache) return reponseCache;
            return fetch(event.request).then((reponseReseau) => {
                // Les pages d'exercices que l'élève crée restent en localStorage, pas besoin de les mettre en cache ici.
                // Seuls les fichiers KaTeX sont gardés au passage : ils ne sont
                // téléchargés que si une carte contient une formule.
                if (reponseReseau && reponseReseau.ok && event.request.url.indexOf('/vendor/katex/') !== -1) {
                    const copie = reponseReseau.clone();
                    caches.open(CACHE_VENDOR).then((cache) => cache.put(event.request, copie));
                }
                return reponseReseau;
            }).catch(() => reponseCache);
        })
    );
});

// Permet à la page de forcer l'activation immédiate d'un nouveau SW en attente
// (déclenché depuis app.js après détection d'une mise à jour).
self.addEventListener('message', (event) => {
    if (event.data === 'skipWaiting') self.skipWaiting();
});
