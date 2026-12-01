import { useCallback, useEffect, useState } from 'react';
import { useI18n, type Lang } from './i18n';

export const OPTION_LABELS: Record<Lang, string[]> = {
  bn: ['ক', 'খ', 'গ', 'ঘ', 'ঙ', 'চ', 'ছ', 'জ'],
  en: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
};

export function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    setError(null);
    load().then(
      (value) => live && setData(value),
      (reason) => live && setError(reason),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { data, error, reload, setData };
}

export function Loading() {
  const { t } = useI18n();
  return <p className="muted center pad">{t('loading')}</p>;
}

export function LoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div className="notice error">
      <span>{t('genericError')}</span>
      <button type="button" className="btn small" onClick={onRetry}>{t('retry')}</button>
    </div>
  );
}

export function formatDuration(totalSeconds: number, num: (n: number) => string) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(s / 3600);
  const pad = (n: number) => num(n).padStart(2, num(0));
  const mmss = `${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
  return hours ? `${num(hours)}:${mmss}` : mmss;
}
