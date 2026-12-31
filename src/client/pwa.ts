import { useEffect, useState } from 'react';
import { isNative } from './native';

// The installable desktop app (PWA): Chrome or Edge offers to install the site as an app with its own window.
// Installed, it runs in local mode (src/client/local.ts), with the bank on the computer and synced like the phone
// app, and its service worker (src/pwa/sw.js) opens it without a network.

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

/** Whether this window is the installed app rather than a browser tab. */
export const installedApp = (() => {
  try {
    return !isNative && (matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: window-controls-overlay)').matches);
  } catch {
    return false;
  }
})();

// The browser offers installing once per page load, often before React has drawn; keep the offer until asked.
let offer: InstallPrompt | null = null;
const listeners = new Set<() => void>();
if (typeof window !== 'undefined' && !isNative) {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    offer = event as InstallPrompt;
    listeners.forEach((l) => l());
  });
  window.addEventListener('appinstalled', () => {
    offer = null;
    listeners.forEach((l) => l());
  });
}

export function registerServiceWorker() {
  if (isNative || !import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((error) => console.warn('No service worker', error));
  });
}

/** Install the app: null when the browser does not offer it (already installed, the phone app, or not supported). */
export function useInstall(): (() => Promise<void>) | null {
  const [, redraw] = useState(0);
  useEffect(() => {
    const update = () => redraw((n) => n + 1);
    listeners.add(update);
    return () => {
      listeners.delete(update);
    };
  }, []);
  if (!offer || installedApp) return null;
  return async () => {
    const asked = offer!;
    await asked.prompt();
    await asked.userChoice;
    offer = null;
    listeners.forEach((l) => l());
  };
}
