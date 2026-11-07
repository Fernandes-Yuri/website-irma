/* Service worker do site da Enfermeira SMS · Jandira/SP
   Guarda apenas os arquivos do site para abrir rápido e (depois da primeira
   visita) funcionar offline. Não guarda respostas, cookies nem dados pessoais. */

const CACHE = 'enf-sms-v2';

const CORE = [
    './',
    './index.html',
    './manifest.json',
    './css/style.css',
    './js/questoes.js',
    './js/script.js',
    './js/pdf.js',
    './js/vendor/jspdf.umd.min.js',
    './assets/icons/icon-192.png',
    './assets/icons/icon-512.png',
    './assets/icons/icon-maskable-512.png',
    './assets/icons/apple-touch-icon.png',
    './assets/icons/favicon-32.png'
];

self.addEventListener('install', (evento) => {
    evento.waitUntil(
        caches.open(CACHE)
            .then((cache) => cache.addAll(CORE))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (evento) => {
    evento.waitUntil(
        caches.keys()
            .then((chaves) => Promise.all(chaves.filter((chave) => chave !== CACHE).map((chave) => caches.delete(chave))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (evento) => {
    const requisicao = evento.request;
    if (requisicao.method !== 'GET') return;

    const url = new URL(requisicao.url);
    if (url.origin !== self.location.origin) return;

    // Navegação e código: rede primeiro (para pegar atualizações); cache como reserva offline
    const ehCodigo = /\.(?:css|js|json)$/.test(url.pathname);
    if (requisicao.mode === 'navigate' || ehCodigo) {
        const destino = requisicao.mode === 'navigate' ? './index.html' : requisicao;
        evento.respondWith(
            fetch(requisicao)
                .then((resposta) => {
                    const copia = resposta.clone();
                    caches.open(CACHE).then((cache) => cache.put(destino, copia));
                    return resposta;
                })
                .catch(() => caches.match(destino).then((emCache) => emCache || caches.match('./index.html')))
        );
        return;
    }

    // Áudio, PDFs e imagens: cache primeiro; guarda no cache o que ainda não tem
    evento.respondWith(
        caches.match(requisicao).then((emCache) => {
            if (emCache) return emCache;
            return fetch(requisicao).then((resposta) => {
                if (resposta && resposta.status === 200) {
                    const copia = resposta.clone();
                    caches.open(CACHE).then((cache) => cache.put(requisicao, copia));
                }
                return resposta;
            });
        })
    );
});
