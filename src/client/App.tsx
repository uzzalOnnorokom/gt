import { useEffect, useState } from 'react';
import { BANK_MENUS, type BankMenu, type User } from '../shared/types';
import { api, setSubmittedHandler, setUnauthorizedHandler } from './api';
import { Loading } from './common';
import { useI18n, type TextKey } from './i18n';
import { localMode, offlineSession } from './local';
import { AttemptPage } from './pages/AttemptPage';
import { AddQuestionsPage } from './pages/bank/AddQuestionsPage';
import { ClassesPage } from './pages/bank/ClassesPage';
import { ImportReviewPage } from './pages/bank/ImportReviewPage';
import { ImportsPage } from './pages/bank/ImportsPage';
import { PrintQuestionsPage } from './pages/bank/PrintQuestionsPage';
import { QuestionFormPage } from './pages/bank/QuestionFormPage';
import { QuestionPage } from './pages/bank/QuestionPage';
import { QuestionsPage } from './pages/bank/QuestionsPage';
import { SourcesPage } from './pages/bank/SourcesPage';
import { SubjectPage } from './pages/bank/SubjectPage';
import { AddConceptsPage, ConceptFormPage, ConceptPage, ConceptsPage } from './pages/ConceptsPage';
import { SeriesFormPage, SeriesListPage, SeriesPage } from './pages/ConceptSeries';
import { TypographyPage } from './pages/bank/TypographyPage';
import { ConceptPrintPage, SeriesPrintPage } from './pages/SeriesPrintPage';
import { EnglishAttemptPage, EnglishPage, EnglishStartPage } from './pages/passages/EnglishPage';
import { PassageAddPage, PassageBankPage, PassagesListPage } from './pages/passages/PassagesBankPage';
import { SubjectsPage } from './pages/bank/SubjectsPage';
import { SubjectTopicsPage } from './pages/bank/SubjectTopicsPage';
import { ChaptersPage } from './pages/bank/ChaptersPage';
import { TopicsPage } from './pages/bank/TopicsPage';
import { ExamsPage } from './pages/ExamsPage';
import { HistoryPage } from './pages/HistoryPage';
import { LoginPage } from './pages/LoginPage';
import { NewExamPage } from './pages/NewExamPage';
import { ProgressPage } from './pages/ProgressPage';
import { ReportPage } from './pages/ReportPage';
import { setUploadRule, startSync, startUpload, SyncDataPage } from './pages/SyncDataPage';
import { UserPage } from './pages/UserPage';
import { UsersPage } from './pages/UsersPage';
import { DesktopDataButton } from './desktop';
import { useInstall } from './pwa';
import { type Route, useRoute } from './router';

// menu: the bank menu that shows the item, when it is not the item's own key; anyOf: any of these menus shows it.
type MenuItem = { key: string; label: TextKey; href: string; icon: string; menu?: BankMenu; anyOf?: BankMenu[] };

// The menus whose users write question or concept text, who see the Typography rules.
const WRITING_MENUS: BankMenu[] = ['questions', 'add', 'concepts'];

// The Admin group is for admins only. Of the question bank, a user sees the menus an admin gave them
// (an item's key is its BankMenu). The server refuses other requests anyway.
const MENU: { label: TextKey; adminOnly?: boolean; bank?: boolean; items: MenuItem[] }[] = [
  {
    label: 'menuPractice',
    items: [
      { key: 'exams', label: 'navExams', href: '#/', icon: '📝' },
      { key: 'history', label: 'navHistory', href: '#/history', icon: '🕘' },
      { key: 'progress', label: 'navProgress', href: '#/progress', icon: '📊' },
      { key: 'report', label: 'navReport', href: '#/report', icon: '📋' },
      { key: 'learn', label: 'navLearn', href: '#/concepts', icon: '💡' },
      { key: 'learn-series', label: 'navSeries', href: '#/series', icon: '🗂️' },
      { key: 'english', label: 'navEnglish', href: '#/english', icon: '🔤' },
    ],
  },
  {
    label: 'menuBank',
    bank: true,
    items: [
      { key: 'questions', label: 'navQuestions', href: '#/bank/questions', icon: '❓' },
      { key: 'classes', label: 'navClassList', href: '#/bank/classes', icon: '🎓' },
      { key: 'subjects', label: 'navSubjectList', href: '#/bank/subjects', icon: '📚' },
      { key: 'chapters', label: 'navChapterList', href: '#/bank/chapters', icon: '📖', menu: 'subjects' },
      { key: 'subject-topics', label: 'subjectTopics', href: '#/bank/subject-topics', icon: '🧩' },
      { key: 'topics', label: 'navBankTopics', href: '#/bank/topics', icon: '🏷️' },
      { key: 'sources', label: 'navSources', href: '#/bank/sources', icon: '🏛️' },
      { key: 'add', label: 'navAddQuestions', href: '#/bank/add', icon: '➕' },
      { key: 'concepts', label: 'navConcepts', href: '#/bank/concepts', icon: '💡' },
      { key: 'series', label: 'navSeries', href: '#/bank/series', icon: '🗂️', menu: 'concepts' },
      { key: 'typography', label: 'navTypography', href: '#/bank/typography', icon: '✍️', anyOf: WRITING_MENUS },
      { key: 'passages', label: 'navPassages', href: '#/bank/passages', icon: '🔤' },
    ],
  },
  {
    label: 'menuAdmin',
    adminOnly: true,
    items: [
      { key: 'users', label: 'navUsers', href: '#/admin/users', icon: '👥' },
      { key: 'sync', label: 'navSync', href: '#/admin/sync', icon: '🔄' },
    ],
  },
];

/** The menu a bank page belongs to: its first path part, except Excel import (a tab of Add questions) and questions. */
function bankMenuOf(sub: string | undefined): BankMenu {
  if (sub === 'imports') return 'add';
  // Series go with the Concept menu.
  if (sub === 'series') return 'concepts';
  // Chapters go with the Subject menu.
  if (sub === 'chapters') return 'subjects';
  return (BANK_MENUS as readonly string[]).includes(sub ?? '') ? (sub as BankMenu) : 'questions';
}

function activeMenu([section, sub]: string[]) {
  // Excel import is a tab of Add questions.
  if (section === 'bank') return sub === 'imports' ? 'add' : sub ?? 'questions';
  if (section === 'admin') return sub;
  if (section === 'history' || section === 'progress' || section === 'report') return section;
  if (section === 'concepts') return sub === 'series' ? 'learn-series' : 'learn';
  if (section === 'series') return 'learn-series';
  if (section === 'english') return 'english';
  return 'exams';
}

const can = (user: User, menu: BankMenu) => user.menus.includes(menu);

function renderPage({ path, query }: Route, user: User) {
  const [section, a, b, c] = path;
  if (section === 'bank' && a === 'typography' && WRITING_MENUS.some((m) => can(user, m))) return <TypographyPage />;
  // A bank page needs its menu; every bank page edits what it shows (see BANK_MENUS).
  if (section === 'bank' && can(user, bankMenuOf(a))) {
    if (a === 'classes') return <ClassesPage canEdit />;
    if (a === 'subjects') {
      return b ? <SubjectPage key={b} subjectId={Number(b)} canEdit /> : <SubjectsPage query={query} canEdit />;
    }
    if (a === 'topics') return <TopicsPage canEdit />;
    if (a === 'subject-topics') return <SubjectTopicsPage query={query} canEdit />;
    if (a === 'chapters') return <ChaptersPage query={query} canEdit />;
    if (a === 'sources') return <SourcesPage canEdit />;
    if (a === 'add') return <AddQuestionsPage query={query} />;
    if (a === 'passages') {
      if (b === 'add') return <PassageAddPage query={query} />;
      if (b) return <PassageBankPage key={b} passageId={Number(b)} />;
      return <PassagesListPage query={query} />;
    }
    if (a === 'series') {
      if (b === 'new') return <SeriesFormPage key="new" />;
      if (b && c === 'edit') return <SeriesFormPage key={b} seriesId={Number(b)} />;
      if (b && c === 'print') return <SeriesPrintPage key={b} seriesId={Number(b)} canEdit />;
      if (b) return <SeriesPage key={b} seriesId={Number(b)} canEdit />;
      return <SeriesListPage canEdit />;
    }
    if (a === 'concepts') {
      if (b === 'new') return <ConceptFormPage key="new" />;
      if (b === 'add') return <AddConceptsPage />;
      if (b && c === 'edit') return <ConceptFormPage key={b} conceptId={Number(b)} />;
      if (b && c === 'print') return <ConceptPrintPage key={b} conceptId={Number(b)} canEdit />;
      if (b) {
        return <ConceptPage key={`${b}-${query.get('series')}`} conceptId={Number(b)} canEdit canSeeQuestions={can(user, 'questions')}
          seriesId={Number(query.get('series')) || null} />;
      }
      return <ConceptsPage query={query} canEdit />;
    }
    if (a === 'imports') {
      return b ? <ImportReviewPage key={b} importId={Number(b)} /> : <ImportsPage />;
    }
    if (b === 'print') return <PrintQuestionsPage query={query} />;
    if (b === 'new') return <QuestionFormPage key={`new-${query.get('source')}`} sourceId={Number(query.get('source')) || undefined} />;
    if (b && c === 'edit') return <QuestionFormPage key={b} questionId={Number(b)} />;
    if (b) return <QuestionPage key={b} questionId={Number(b)} canEdit />;
    return <QuestionsPage query={query} canEdit />;
  }
  if (section === 'admin' && a === 'users' && user.isAdmin) {
    return b ? <UserPage key={b} email={decodeURIComponent(b)} query={query} /> : <UsersPage />;
  }
  if (section === 'admin' && a === 'sync' && user.isAdmin) return <SyncDataPage />;
  switch (section) {
    case 'new':
      return <NewExamPage />;
    case 'attempt':
      return <AttemptPage key={a} attemptId={Number(a)} isAdmin={user.isAdmin} />;
    case 'history':
      return <HistoryPage query={query} isAdmin={user.isAdmin} />;
    case 'series':
      if (a && b === 'print') return <SeriesPrintPage key={a} seriesId={Number(a)} canEdit={false} />;
      return a ? <SeriesPage key={a} seriesId={Number(a)} canEdit={false} /> : <SeriesListPage canEdit={false} />;
    case 'concepts':
      // The old address of a series, from before Series had its own menu.
      if (a === 'series' && b) return <SeriesPage key={b} seriesId={Number(b)} canEdit={false} />;
      if (a && b === 'print') return <ConceptPrintPage key={a} conceptId={Number(a)} canEdit={false} />;
      return a
        ? <ConceptPage key={`${a}-${query.get('series')}`} conceptId={Number(a)} canEdit={false} canSeeQuestions={false}
          seriesId={Number(query.get('series')) || null} />
        : <ConceptsPage query={query} canEdit={false} />;
    case 'english':
      if (a === 'new' && query.get('passage')) return <EnglishStartPage key={query.get('passage')} passageId={Number(query.get('passage'))} />;
      return a ? <EnglishAttemptPage key={a} attemptId={Number(a)} /> : <EnglishPage query={query} />;
    case 'progress':
      return <ProgressPage />;
    case 'report':
      return <ReportPage query={query} isAdmin={user.isAdmin} />;
    default:
      return <ExamsPage />;
  }
}

export function App() {
  const { t, lang, setLang } = useI18n();
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [menuOpen, setMenuOpen] = useState(false);
  const install = useInstall();
  const [notAllowed, setNotAllowed] = useState(false);
  const route = useRoute();

  useEffect(() => {
    setSubmittedHandler(startUpload);
    setUnauthorizedHandler((code) => {
      setNotAllowed(code === 'not_allowed');
      setUser(null);
    });
    api.me().then(setUser, () => setUser(null));
  }, []);

  // A student's app takes what admins have published each time it opens; offline, it keeps what it has.
  // Admins sync their own device from the Sync page, where they also publish.
  useEffect(() => {
    // Opened with an offline code there is no session with the site, so nothing is synced or sent.
    if (!localMode || !user || user.isAdmin || offlineSession()) return;
    startSync();
    // Again when the connection comes back or the app comes to the front, at most once a minute: a class the user
    // lost leaves the phone as soon as it is online (src/local/sync.ts).
    let last = Date.now();
    const again = () => {
      if (!navigator.onLine || document.visibilityState !== 'visible' || Date.now() - last < 60_000) return;
      last = Date.now();
      startSync();
    };
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      window.removeEventListener('online', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, [user?.id]);

  // The app sends finished results the admin allows to the site: on opening and after each submitted attempt.
  useEffect(() => {
    setUploadRule(localMode && !offlineSession() ? user?.resultUpload ?? null : null);
    startUpload();
  }, [user?.id, user?.resultUpload?.from, user?.resultUpload?.to, user?.resultUpload === null]);

  useEffect(() => setMenuOpen(false), [route]);

  const languageToggle = (
    <button type="button" className="btn ghost small" onClick={() => setLang(lang === 'bn' ? 'en' : 'bn')}>
      {lang === 'bn' ? 'English' : 'বাংলা'}
    </button>
  );

  if (user === undefined) return <Loading />;
  if (user === null) {
    const signedIn = () => {
      setNotAllowed(false);
      api.me().then(setUser, () => setUser(null));
    };
    return <LoginPage languageToggle={languageToggle} notAllowed={notAllowed} onSignedIn={signedIn} />;
  }

  const active = activeMenu(route.path);
  const signOut = async () => {
    await api.logout().catch(() => {});
    setUser(null);
    location.hash = '';
  };

  return (
    <div className="shell">
      <aside className={menuOpen ? 'sidebar open' : 'sidebar'}>
        <a className="brand" href="#/">
          <span className="brand-mark" aria-hidden="true">✓</span>
          {t('appName')}
        </a>
        <nav className="menu">
          {MENU.map((group) => ({
            ...group,
            items: group.bank
              ? group.items.filter((item) => (item.anyOf ? item.anyOf.some((m) => can(user, m)) : can(user, item.menu ?? item.key as BankMenu)))
              : group.items,
          })).filter((group) => (!group.adminOnly || user.isAdmin) && group.items.length > 0).map((group) => (
            <div key={group.label} className="menu-group">
              <span className="menu-label">{t(group.label)}</span>
              {group.items.map((item) => (
                <a key={item.key} href={item.href} className={active === item.key ? 'active' : ''}>
                  <span className="menu-icon" aria-hidden="true">{item.icon}</span>
                  {t(item.label)}
                </a>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="user-line">
            <strong title={user.email ?? undefined}>{user.displayName}</strong>
            {user.isAdmin && <span className="badge">admin</span>}
          </div>
          <div className="actions">
            {languageToggle}
            <button type="button" className="btn ghost small" onClick={signOut}>{t('signOut')}</button>
          </div>
          <DesktopDataButton />
          {install && <button type="button" className="btn small install-app" title={t('installAppHint')} onClick={install}>⬇ {t('installApp')}</button>}
        </div>
      </aside>
      {menuOpen && <div className="sidebar-backdrop" onClick={() => setMenuOpen(false)} />}

      <div className="main">
        <header className="mobilebar">
          <button type="button" className="btn ghost small" aria-label={t('menu')} onClick={() => setMenuOpen(true)}>☰</button>
          <a className="brand" href="#/">{t('appName')}</a>
        </header>
        <main className="content">
          {localMode && offlineSession() && <div className="notice info offline-notice">{t('offlineBadge')}</div>}
          {renderPage(route, user)}
        </main>
      </div>
    </div>
  );
}
