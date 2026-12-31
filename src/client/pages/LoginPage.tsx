import { type FormEvent, type ReactNode, useState } from 'react';
import { useI18n } from '../i18n';
import { localMode, offlineSignIn, wipeLocal } from '../local';
import { desktop } from '../desktop';
import { isNative, nativeSignIn } from '../native';
import { useInstall } from '../pwa';

export function LoginPage({ languageToggle, notAllowed, onSignedIn }: {
  languageToggle: ReactNode;
  notAllowed: boolean;
  onSignedIn: () => void;
}) {
  const { t } = useI18n();
  const login = new URLSearchParams(location.search).get('login');
  // The app signs in with the phone's Google account and reports the outcome here, not in the URL.
  const [appError, setAppError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const install = useInstall();
  const [offline, setOffline] = useState(false);
  const error = appError ?? login;
  const failed = error !== null && error !== 'not_allowed' && error !== 'offline';
  const blocked = notAllowed || error === 'not_allowed';

  const signInOnPhone = async () => {
    setBusy(true);
    setAppError(null);
    const result = await nativeSignIn();
    // A phone whose user was removed while it was offline is cleared on the next refused sign-in.
    if (result === 'not_allowed') await wipeLocal().catch(() => {});
    setBusy(false);
    if (result === null) onSignedIn();
    else if (result !== 'cancelled') setAppError(result);
  };

  const googleMark = (
    <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/>
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/>
    </svg>
  );

  return (
    <div className="login">
      <div className="login-lang">{languageToggle}</div>
      <div className="login-card">
        <div className="login-mark" aria-hidden="true">✓</div>
        <h1>{t('appName')}</h1>
        <p className="muted">{t('tagline')}</p>
        {failed && <div className="notice error">{t('loginFailed')}</div>}
        {blocked && <div className="notice error">{t('loginNotAllowed')}</div>}
        {error === 'offline' && <div className="notice error">{t('syncOffline')}</div>}
        {offline ? <OfflineForm onSignedIn={onSignedIn} onBack={() => setOffline(false)} /> : (
          <>
            {isNative ? (
              <button type="button" className="btn primary google" disabled={busy} onClick={signInOnPhone}>
                {googleMark}
                {t('signInGoogle')}
              </button>
            ) : (
              <a className="btn primary google" href="/auth/google/login">
                {googleMark}
                {t('signInGoogle')}
              </a>
            )}
            {busy && desktop && (
              <div className="notice info small">
                {t('desktopSigningIn')}{' '}
                <button type="button" className="btn ghost small" onClick={() => desktop?.cancelSignIn()}>{t('cancel')}</button>
              </div>
            )}
            {localMode && (
              <button type="button" className="btn ghost offline-button" onClick={() => setOffline(true)}>
                {t('offlineMode')}
              </button>
            )}
            {install && (
              <button type="button" className="btn ghost install-app" title={t('installAppHint')} onClick={install}>⬇ {t('installApp')}</button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// After this many wrong codes in a row, the form waits a minute before it checks another.
const MAX_TRIES = 5;
const WAIT_MS = 60_000;
let wrongTries = 0;
let waitUntil = 0;

/** Opens the app with an email and the security code an admin made for it, from the phone's own data. */
function OfflineForm({ onSignedIn, onBack }: { onSignedIn: () => void; onBack: () => void }) {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (Date.now() < waitUntil) {
      setMessage(t('offlineWait'));
      return;
    }
    setBusy(true);
    setMessage(null);
    const ok = await offlineSignIn(email, code).catch(() => false);
    setBusy(false);
    if (ok) {
      wrongTries = 0;
      onSignedIn();
      return;
    }
    wrongTries++;
    if (wrongTries >= MAX_TRIES) {
      wrongTries = 0;
      waitUntil = Date.now() + WAIT_MS;
    }
    setMessage(t('offlineWrong'));
  };

  return (
    <form className="offline-form" onSubmit={submit}>
      <p className="muted small">{t('offlineModeHint')}</p>
      <label>
        {t('offlineEmail')}
        <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label>
        {t('offlineCodeLabel')}
        <input type="password" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="off" required
          value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
      </label>
      {message && <div className="notice error">{message}</div>}
      <button type="submit" className="btn primary" disabled={busy}>{t('offlineEnter')}</button>
      <button type="button" className="btn ghost" onClick={onBack}>{t('offlineBack')}</button>
    </form>
  );
}
