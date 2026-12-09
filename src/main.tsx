import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/plus-jakarta-sans';
import './styles/app.css';
import { App } from './App';
import { captureInstallPrompt, keepStorage } from './lib/install';
import './push/hook';

captureInstallPrompt();
keepStorage();
// iOS ignores user-scalable=no; its own pinch events can still be cancelled. The receipt has Perbesar.
for (const type of ['gesturestart', 'gesturechange']) document.addEventListener(type, (e) => e.preventDefault(), { passive: false });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
