import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/plus-jakarta-sans';
import './styles/app.css';
import { App } from './App';
import { captureInstallPrompt, keepStorage } from './lib/install';
import './push/hook';

captureInstallPrompt();
keepStorage();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
