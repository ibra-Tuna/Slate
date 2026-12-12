import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { bootstrap, hydrate } from './bootstrap';
import { isTauri } from './lib/platform';
import './design/index.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root missing from index.html');

if (import.meta.env.MODE === 'mock' && location.hash === '#icons') {
  // Dev-only icon contact sheet; never part of a production build.
  void import('./dev/IconGallery').then(({ IconGallery }) => createRoot(root).render(<IconGallery />));
} else void bootstrap().then(store => {
  createRoot(root).render(
    <StrictMode>
      <App store={store} boot />
    </StrictMode>,
  );
  if (isTauri()) hydrate(store);
});
