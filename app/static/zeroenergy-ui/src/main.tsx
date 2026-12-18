import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { enableForgeThemeWithFallback, resolveSurfaceContext } from './bridge';
import { App } from './App';

async function bootstrap(): Promise<void> {
  await enableForgeThemeWithFallback(150);
  const surfaceContext = await resolveSurfaceContext();

  const root = document.getElementById('root');
  if (root) {
    createRoot(root).render(
      <React.StrictMode>
        <App surfaceContext={surfaceContext} />
      </React.StrictMode>,
    );
  }
}

void bootstrap();
