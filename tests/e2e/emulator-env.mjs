// Browser tests must never reach a live project, whatever .env.local says.
// Vite gives variables already in process.env priority over .env files.
export function useEmulatorEnv() {
  Object.assign(process.env, {
    VITE_USE_EMULATORS: 'true',
    VITE_FIREBASE_PROJECT_ID: 'demo-jalan-bareng',
    VITE_FIREBASE_API_KEY: 'demo-key',
    VITE_FIREBASE_AUTH_DOMAIN: 'demo-jalan-bareng.firebaseapp.com',
    VITE_FIREBASE_APP_ID: 'demo-app',
    VITE_FIREBASE_MESSAGING_SENDER_ID: '0',
    VITE_FCM_VAPID_KEY: '',
    VITE_EMULATOR_HOST: '127.0.0.1',
  });
}
