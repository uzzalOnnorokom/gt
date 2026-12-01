import { useEffect, useState } from 'react';
import type { User } from '../shared/types';
import { api, setUnauthorizedHandler } from './api';
import { Loading } from './common';
import { useI18n } from './i18n';
import { AttemptPage } from './pages/AttemptPage';
import { ExamsPage } from './pages/ExamsPage';
import { HistoryPage } from './pages/HistoryPage';
import { LoginPage } from './pages/LoginPage';
import { NewExamPage } from './pages/NewExamPage';
import { TopicsPage } from './pages/TopicsPage';
import { useRoute } from './router';

export function App() {
  const { t, lang, setLang } = useI18n();
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const route = useRoute();

  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null));
    api.me().then(setUser, () => setUser(null));
  }, []);

  const languageToggle = (
    <button type="button" className="btn ghost small" onClick={() => setLang(lang === 'bn' ? 'en' : 'bn')}>
      {lang === 'bn' ? 'English' : 'বাংলা'}
    </button>
  );

  if (user === undefined) return <Loading />;
  if (user === null) return <LoginPage languageToggle={languageToggle} />;

  const [section, id] = route;
  const page = (() => {
    switch (section) {
      case 'new':
        return <NewExamPage />;
      case 'attempt':
        return <AttemptPage key={id} attemptId={Number(id)} />;
      case 'history':
        return <HistoryPage />;
      case 'topics':
        return <TopicsPage />;
      default:
        return <ExamsPage />;
    }
  })();
  const active = section === 'history' || section === 'topics' ? section : 'exams';

  const signOut = async () => {
    await api.logout().catch(() => {});
    setUser(null);
    location.hash = '';
  };

  return (
    <div className="shell">
      <header className="topbar">
        <a className="brand" href="#/">{t('appName')}</a>
        <nav className="nav">
          <a className={active === 'exams' ? 'active' : ''} href="#/">{t('navExams')}</a>
          <a className={active === 'history' ? 'active' : ''} href="#/history">{t('navHistory')}</a>
          <a className={active === 'topics' ? 'active' : ''} href="#/topics">{t('navTopics')}</a>
        </nav>
        <div className="account">
          {languageToggle}
          <span className="user-name" title={user.email ?? undefined}>{user.displayName}</span>
          <button type="button" className="btn ghost small" onClick={signOut}>{t('signOut')}</button>
        </div>
      </header>
      <main className="content">{page}</main>
    </div>
  );
}
