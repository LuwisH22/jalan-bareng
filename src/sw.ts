/// <reference lib="webworker" />
import { initializeApp } from 'firebase/app';
import { getMessaging } from 'firebase/messaging/sw';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { isCacheableOcrResponse, OCR_CACHE, OCR_CHUNK_PREFIX, OCR_DIR } from './lib/ocrAssets';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<{ url: string; revision: string | null }> };

// Only the app shell (built JS, CSS, fonts, icons, index.html) is precached here.
// Firestore data, Drive files and tickets are never cached by this worker. The one runtime route is the
// on-device OCR code and language data, ours and same-origin, kept after the first receipt scan.
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html'), { denylist: [/^\/__\//] }));

const isOcrFile = (url: URL) =>
  url.origin === self.location.origin &&
  (url.pathname.startsWith(`/${OCR_DIR}`) || url.pathname.startsWith(`/assets/${OCR_CHUNK_PREFIX}`));

registerRoute(
  ({ url, request }) => request.method === 'GET' && isOcrFile(url),
  async ({ request }) => {
    const cache = await caches.open(OCR_CACHE);
    const hit = await cache.match(request);
    if (hit) return hit;
    const res = await fetch(request);
    if (isCacheableOcrResponse(res)) {
      await cache.put(request, res.clone());
      return res;
    }
    // A 200 that may not be kept is the app page Hosting serves for a missing file: it is neither stored
    // nor handed to the OCR, and fails like a network error. Other statuses pass through as they are.
    return res.status === 200 ? Response.error() : res;
  },
);

self.addEventListener('activate', (event) => {
  // Older OCR caches (a previous tesseract version) go once this worker takes over.
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('ocr-tesseract-') && k !== OCR_CACHE).map((k) => caches.delete(k)))),
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') void self.skipWaiting();
});

// Push. Config comes from the same build-time env as the app; nothing secret lives here.
const env = import.meta.env;
if (env.VITE_USE_EMULATORS === 'false' && env.VITE_FCM_VAPID_KEY) {
  // With a `webpush.notification` payload the SDK shows the notification itself
  // and opens `fcm_options.link` on click.
  getMessaging(
    initializeApp({
      apiKey: env.VITE_FIREBASE_API_KEY,
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      appId: env.VITE_FIREBASE_APP_ID,
      messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    }),
  );
}

// Notifications the open app shows for foreground messages carry their own link.
self.addEventListener('notificationclick', (event) => {
  const link: unknown = event.notification.data?.link;
  if (typeof link !== 'string' || event.notification.data?.FCM_MSG) return;
  event.notification.close();
  const url = new URL(link, self.location.origin);
  if (url.origin !== self.location.origin) return;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      const open = wins.find((w) => new URL(w.url).origin === url.origin);
      return open ? open.navigate(url.href).then((w) => w?.focus()) : self.clients.openWindow(url.href);
    }),
  );
});
