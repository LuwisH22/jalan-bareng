import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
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
