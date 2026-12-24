import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function normalizeBase(raw: string | undefined): string {
  if (!raw || raw === './' || raw === '.') return './';
  let base = raw.trim();
  if (!base.startsWith('/')) base = `/${base}`;
  if (!base.endsWith('/')) base = `${base}/`;
  return base;
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else out.push(path);
  }
  return out;
}

function repoPrograms(): Plugin {
  const sourceDir = join(process.cwd(), 'programs');
  return {
    name: 'repo-programs',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split('?')[0] ?? '';
        const match = path.match(/\/programs\/(dan|bonnie-travel|bonnie|audrey)\.json$/);
        if (!match) {
          next();
          return;
        }
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        res.end(readFileSync(join(sourceDir, `${match[1]}.json`)));
      });
    },
    closeBundle() {
      const dest = join(process.cwd(), 'dist', 'programs');
      mkdirSync(dest, { recursive: true });
      for (const name of ['dan', 'bonnie', 'bonnie-travel', 'audrey']) {
        copyFileSync(join(sourceDir, `${name}.json`), join(dest, `${name}.json`));
      }
    },
  };
}

function emitServiceWorker(): Plugin {
  return {
    name: 'spotter-service-worker',
    apply: 'build',
    closeBundle() {
      const dist = join(process.cwd(), 'dist');
      const files = walk(dist)
        .map((file) => relative(dist, file).split('\\').join('/'))
        .filter((file) => file !== 'sw.js' && !file.startsWith('programs/') && !file.split('/').some((part) => part.startsWith('_')))
        .sort();
      const hash = createHash('sha256');
      for (const file of files) {
        hash.update(file);
        hash.update(readFileSync(join(dist, file)));
      }
      const cache = `spotter-${hash.digest('hex').slice(0, 12)}`;
      const assets = ["'./'", ...files.map((file) => `'./${file}'`)];
      const unique = [...new Set(assets)];
      const source = `/* Generated at build time. Do not edit. */
const CACHE = '${cache}';
const ASSETS = [
  ${unique.join(',\n  ')}
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

function isFreshShell(request, url) {
  if (request.mode === 'navigate') return true;
  const path = url.pathname;
  return (
    path.endsWith('/index.html') ||
    path.endsWith('.webmanifest') ||
    path.endsWith('/favicon.png') ||
    path.includes('/icons/')
  );
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/sw.js')) return;
  if (url.pathname.split('/').includes('programs') && url.pathname.endsWith('.json')) {
    // Network only. A cached program file would replace a newer one already on the phone.
    event.respondWith(fetch(event.request, { cache: 'no-store' }));
    return;
  }
  if (isFreshShell(event.request, url)) {
    event.respondWith(networkFirst(event.request));
    return;
  }
  event.respondWith(cacheFirst(event.request));
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request, { cache: 'no-store' });
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = (await caches.match(request)) || (request.mode === 'navigate' ? await caches.match('./index.html') : undefined);
    if (cached) return cached;
    throw error;
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(CACHE);
    cache.put(request, response.clone());
  }
  return response;
}
`;
      writeFileSync(join(dist, 'sw.js'), source);
    },
  };
}

export default defineConfig({
  base: normalizeBase(process.env.VITE_BASE),
  plugins: [repoPrograms(), react(), emitServiceWorker()],
});
