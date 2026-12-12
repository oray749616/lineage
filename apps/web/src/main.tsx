import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { initI18n } from './i18n';
import { gameRuntime } from './runtime/game-runtime';
import './index.css';

async function start() {
  try {
    if (localStorage.getItem('lineage:appearance') === 'dark')
      document.documentElement.classList.replace('light', 'dark');
  } catch {
    /* Storage availability is handled by the game runtime. */
  }
  await initI18n();
  await gameRuntime.init();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
void start();
