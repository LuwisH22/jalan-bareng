import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { ocrSizes, ocrVersion } from './scripts/ocr-assets.mjs';

const root = import.meta.dirname;

export default defineConfig({
  // The installed OCR package versions name the service worker's OCR cache; the file sizes feed the
  // download note shown before a first scan (src/lib/ocrAssets.ts).
  define: {
    __OCR_VERSION__: JSON.stringify(ocrVersion(root)),
    __OCR_SIZES__: JSON.stringify(ocrSizes(root)),
  },
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'prompt',
      injectRegister: false,
      manifest: false,
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,png,woff2,webmanifest}'],
        // Fonts for scripts this app never shows load on demand instead of being precached. The OCR
        // files (public/ocr and the tesseract.js chunk) are fetched only when someone scans a receipt
        // and are cached at runtime by src/sw.ts.
        globIgnores: [
          '**/*vietnamese*',
          '**/*latin-ext*',
          '**/apple-touch-icon.png',
          '**/icon-512.png',
          '**/icon-maskable-512.png',
          'ocr/**',
          'assets/ocr-*',
        ],
        rollupFormat: 'iife',
      },
      devOptions: { enabled: false },
    }),
  ],
  build: {
    rollupOptions: {
      output: {
        // tesseract.js and the src/ocr modules get a recognisable name, so the precache can leave them out.
        chunkFileNames: (chunk) =>
          chunk.moduleIds.some((id) => id.includes('node_modules/tesseract.js/') || id.includes('/src/ocr/'))
            ? 'assets/ocr-[name]-[hash].js'
            : 'assets/[name]-[hash].js',
      },
    },
  },
  server: { port: 5173, strictPort: true },
});
