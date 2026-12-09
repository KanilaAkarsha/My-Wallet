import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/service-worker.js', { updateViaCache: 'none' })
      .catch((error: unknown) => console.error('Service worker registration failed', error));
  });
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
