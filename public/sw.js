// Service worker minimal : sert uniquement à rendre l'application installable.
// Aucune mise en cache — les données et les pages viennent toujours du serveur, en direct.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
