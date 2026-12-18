import React from 'react';
import { createRoot } from 'react-dom/client';
import { view } from '@forge/bridge';

async function bootstrap() {
  try {
    await Promise.race([
      view.theme.enable(),
      new Promise((resolve) => setTimeout(resolve, 150)),
    ]);
  } catch {
    // Standalone Vite preview fallback
  }

  const root = document.getElementById('root');
  if (root) {
    createRoot(root).render(
      <div style={{ padding: 16, fontFamily: 'sans-serif' }}>
        ZeroEnergy Wave 0 Scaffold
      </div>,
    );
  }
}

void bootstrap();
