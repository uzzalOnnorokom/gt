import { useState } from 'react';
import { Modal } from './components';
import { useI18n } from './i18n';

// The desktop app (desktop/main.cjs) runs this same page and lends it a few powers through its preload script:
// signing in through the browser, and the data folder where everything the app keeps is stored.

type DesktopBridge = {
  server: string;
  signIn: () => Promise<{ token?: string; error?: string }>;
  cancelSignIn: () => Promise<void>;
  dataInfo: () => Promise<{ dir: string; bytes: number; version: string }>;
  openDataDir: () => Promise<string>;
  changeDataDir: () => Promise<{ changed: boolean }>;
};

export const desktop: DesktopBridge | null = (globalThis as { examghorDesktop?: DesktopBridge }).examghorDesktop ?? null;

const size = (bytes: number, num: (n: number) => string) =>
  bytes > 1e9 ? `${num(Math.round(bytes / 1e8) / 10)} GB` : `${num(Math.round(bytes / 1e5) / 10)} MB`;

/** The data folder: where it is, how much it holds, open it, or move everything to another folder. */
export function DesktopDataButton() {
  const { t, num } = useI18n();
  const [info, setInfo] = useState<Awaited<ReturnType<DesktopBridge['dataInfo']>> | null>(null);
  const [open, setOpen] = useState(false);
  if (!desktop) return null;
  const show = async () => {
    setOpen(true);
    setInfo(await desktop.dataInfo());
  };
  return (
    <>
      <button type="button" className="btn ghost small install-app" onClick={show}>📁 {t('desktopDataFolder')}</button>
      {open && (
        <Modal title={t('desktopDataFolder')} onClose={() => setOpen(false)}>
          <p className="muted small">{t('desktopDataHint')}</p>
          {info ? (
            <>
              <p className="desktop-data-path"><code>{info.dir}</code></p>
              <p className="muted small">{t('desktopDataSize', { v: size(info.bytes, num) })} · {t('desktopVersion', { v: info.version })}</p>
            </>
          ) : <p className="muted">{t('loading')}</p>}
          <div className="actions">
            <button type="button" className="btn" onClick={() => desktop.openDataDir()}>{t('desktopOpenFolder')}</button>
            <button type="button" className="btn primary" onClick={() => desktop.changeDataDir()}>{t('desktopChangeFolder')}</button>
          </div>
          <small className="muted">{t('desktopChangeHint')}</small>
        </Modal>
      )}
    </>
  );
}
