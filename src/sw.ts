/// <reference lib="webworker" />
import { initializeApp } from 'firebase/app';
import { getMessaging } from 'firebase/messaging/sw';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<{ url: string; revision: string | null }> };

// Only the app shell (built JS, CSS, fonts, icons, index.html) is cached here.
// Firestore data, Drive files and tickets are never cached by this worker: there is no runtime caching route.
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html'), { denylist: [/^\/__\//] }));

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
