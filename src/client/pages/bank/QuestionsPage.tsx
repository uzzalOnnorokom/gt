import { useEffect, useState } from 'react';
import { api } from '../../api';
import { LoadError, Loading, useLoad } from '../../common';
import { MultiSelect, Pagination } from '../../components';
import { useI18n } from '../../i18n';
import { navigate } from '../../router';
import { sourceName } from './SourcesPage';

const SEARCH_DELAY_MS = 350;

export function QuestionsPage({ query, isAdmin }: { query: URLSearchParams; isAdmin: boolean }) {
  const { t, num } = useI18n();
  const queryKey = query.toString();
  const { data: page, error, reload } = useLoad(() => api.bank.questions(query), [queryKey]);
  const { data: topics } = useLoad(api.bank.topics);
  const { data: sources } = useLoad(api.bank.sources);
  const [search, setSearch] = useState(query.get('search') ?? '');

  const setFilter = (key: string, value: string | number | null) =>
    navigate('/bank/questions', { ...Object.fromEntries(query), [key]: value, page: null });
  const idsOf = (key: string) => (query.get(key) ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n !== 0);
  const topicIds = idsOf('topic');
  const sourceIds = idsOf('source');
  const setIds = (key: string, ids: number[]) => setFilter(key, ids.join(','));

  const topicItems = (topics ?? []).map((x) => ({ id: x.id, label: x.name, count: x.questionCount }));
  const sourceItems = [
    { id: -1, label: t('unknownSource') },
    ...(sources ?? []).map((x) => ({ id: x.id, label: sourceName(x), count: x.questionCount })),
  ];
  const chips = [
    ...topicIds.map((id) => ({ key: 'topic', ids: topicIds, id, label: topicItems.find((x) => x.id === id)?.label })),
    ...sourceIds.map((id) => ({ key: 'source', ids: sourceIds, id, label: sourceItems.find((x) => x.id === id)?.label })),
  ].filter((chip) => chip.label);

  useEffect(() => {
    if (search === (query.get('search') ?? '')) return;
    const timer = setTimeout(() => setFilter('search', search.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>{t('navQuestions')}</h1>
          {page && <span className="muted small">{t('questionsN', { n: page.total })}</span>}
        </div>
        {isAdmin && <a className="btn primary" href="#/bank/questions/new">+ {t('newQuestion')}</a>}
      </div>

      <div className="toolbar filters">
        <input type="search" placeholder={t('search')} value={search} onChange={(e) => setSearch(e.target.value)} />
        <select value={query.get('type') ?? ''} onChange={(e) => setFilter('type', e.target.value)}>
          <option value="">{t('allTypes')}</option>
          <option value="mcq">{t('typeMcq')}</option>
          <option value="written">{t('typeWritten')}</option>
        </select>
        <MultiSelect
          label={t('navBankTopics')}
          allLabel={t('allTopicsFilter')}
          searchLabel={t('searchTopics')}
          items={topicItems}
          selected={topicIds}
          onChange={(ids) => setIds('topic', ids)}
        />
        <MultiSelect
          label={t('navSources')}
          allLabel={t('allSourcesFilter')}
          searchLabel={t('searchSources')}
          items={sourceItems}
          selected={sourceIds}
          onChange={(ids) => setIds('source', ids)}
        />
        {isAdmin && (
          <select value={query.get('status') ?? ''} onChange={(e) => setFilter('status', e.target.value)}>
            <option value="">{t('statusActive')}</option>
            <option value="archived">{t('statusArchived')}</option>
          </select>
        )}
      </div>
      {chips.length > 0 && (
        <div className="filter-chips">
          {chips.map((chip) => (
            <button
              key={`${chip.key}-${chip.id}`}
              type="button"
              className="chip removable"
              onClick={() => setIds(chip.key, chip.ids.filter((x) => x !== chip.id))}
            >
              {chip.label} <span aria-hidden="true">✕</span>
            </button>
          ))}
          <button type="button" className="link small" onClick={() => navigate('/bank/questions', {
            search: query.get('search'), type: query.get('type'), status: query.get('status'),
          })}>
            {t('clearFilters')}
          </button>
        </div>
      )}

      {error ? <LoadError onRetry={reload} /> : !page ? <Loading /> : page.items.length === 0 ? (
        <div className="empty"><p>{t('noQuestions')}</p></div>
      ) : (
        <>
          <ul className="question-rows">
            {page.items.map((q) => (
              <li key={q.id}>
                <a className="card question-row" href={`#/bank/questions/${q.id}`}>
                  <div className="question-row-head">
                    <span className="muted small mono">#{q.id}</span>
                    <span className={`badge type-${q.type}`}>{t(q.type === 'mcq' ? 'typeMcq' : 'typeWritten')}</span>
                    {q.archived && <span className="badge expired">{t('statusArchived')}</span>}
                    <span className="muted small push-right">{t('sourcesN', { n: q.sourceCount })}</span>
                  </div>
                  <p className="question-row-prompt">{q.prompt}</p>
                  {q.topics.length > 0 && (
                    <div className="chips">
                      {q.topics.slice(0, 4).map((name) => <span key={name} className="chip">{name}</span>)}
                      {q.topics.length > 4 && <span className="chip">+{num(q.topics.length - 4)}</span>}
                    </div>
                  )}
                </a>
              </li>
            ))}
          </ul>
          <Pagination page={page.page} pageSize={page.pageSize} total={page.total} onPage={(p) => setFilter('page', p)} />
        </>
      )}
    </section>
  );
}
