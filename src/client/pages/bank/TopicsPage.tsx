import { useMemo, useState, type FormEvent } from 'react';
import { TOPIC_CATEGORIES, type BankTopic, type TopicCategory } from '../../../shared/types';
import { api, ApiError } from '../../api';
import { LoadError, Loading, useLoad } from '../../common';
import { Modal, PageSizeSelect, Pagination, usePagedList } from '../../components';
import { useConfirm } from '../../confirm';
import { useI18n } from '../../i18n';
import { href } from '../../router';

export const slugify = (value: string) =>
  value.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

export function TopicsPage({ isAdmin }: { isAdmin: boolean }) {
  const { t, num } = useI18n();
  const ask = useConfirm();
  const { data: topics, error, reload } = useLoad(api.bank.topics);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<TopicCategory | ''>('');
  const [editing, setEditing] = useState<BankTopic | 'new' | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (topics ?? []).filter((x) =>
      (!category || x.category === category) && (!q || x.name.toLowerCase().includes(q) || x.slug.includes(q)));
  }, [topics, search, category]);
  const paged = usePagedList(visible, `${category}|${search}`);

  if (error) return <LoadError onRetry={reload} />;
  if (!topics) return <Loading />;

  const remove = async (topic: BankTopic) => {
    if (!await ask({ message: t('deleteTopicConfirm', { name: topic.name }), tone: 'danger' })) return;
    setMessage(null);
    try {
      await api.bank.deleteTopic(topic.id);
      reload();
    } catch (e) {
      setMessage(e instanceof ApiError && e.code === 'topic_in_use'
        ? t('topicInUse', { n: Number(e.body.exams) })
        : t('genericError'));
    }
  };

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>{t('navBankTopics')}</h1>
          <span className="muted small">{num(topics.length)}</span>
        </div>
        {isAdmin && <button type="button" className="btn primary" onClick={() => setEditing('new')}>+ {t('newTopic')}</button>}
      </div>
      {message && <div className="notice error">{message}</div>}

      <div className="toolbar">
        <input type="search" placeholder={t('search')} value={search} onChange={(e) => setSearch(e.target.value)} />
        <select value={category} onChange={(e) => setCategory(e.target.value as TopicCategory | '')}>
          <option value="">{t('allCategories')}</option>
          {TOPIC_CATEGORIES.map((c) => <option key={c} value={c}>{t(`category_${c}`)}</option>)}
        </select>
        <PageSizeSelect value={paged.pageSize} onChange={paged.setPageSize} />
      </div>

      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{t('name')}</th>
              <th>{t('category')}</th>
              <th className="num">{t('colQuestions')}</th>
              <th className="num">{t('colMcq')}</th>
              {isAdmin && <th aria-label="actions" />}
            </tr>
          </thead>
          <tbody>
            {paged.pageItems.map((topic) => (
              <tr key={topic.id}>
                <td>
                  <a href={href('/bank/questions', { topic: topic.id })} className="row-title">{topic.name}</a>
                  <span className="muted small mono">{topic.slug}</span>
                </td>
                <td><span className={`badge category-${topic.category}`}>{t(`category_${topic.category}`)}</span></td>
                <td className="num">{num(topic.questionCount)}</td>
                <td className="num">{num(topic.mcqCount)}</td>
                {isAdmin && (
                  <td className="row-actions">
                    <button type="button" className="btn ghost small" onClick={() => setEditing(topic)}>{t('edit')}</button>
                    <button type="button" className="btn ghost small danger" onClick={() => remove(topic)}>{t('delete')}</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination page={paged.page} pageSize={paged.pageSize} total={visible.length} onPage={paged.setPage} />

      {editing && (
        <TopicForm
          topic={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </section>
  );
}

function TopicForm({ topic, onClose, onSaved }: { topic: BankTopic | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [name, setName] = useState(topic?.name ?? '');
  const [slug, setSlug] = useState(topic?.slug ?? '');
  const [category, setCategory] = useState<TopicCategory>(topic?.category ?? 'custom');
  const [slugTouched, setSlugTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const shownSlug = topic || slugTouched ? slug : slugify(name);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      if (topic) await api.bank.updateTopic(topic.id, { slug: topic.slug, name, category });
      else await api.bank.createTopic({ slug: shownSlug, name, category });
      onSaved();
    } catch (e) {
      setMessage(e instanceof ApiError && e.code === 'duplicate' ? t('duplicateTopic') : t('invalidForm'));
      setSaving(false);
    }
  };

  return (
    <Modal title={topic ? t('editTopic') : t('newTopic')} onClose={onClose}>
      <form className="modal-form" onSubmit={submit}>
        <label className="field">
          <span>{t('name')}</span>
          <input type="text" required maxLength={120} value={name} autoFocus onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('category')}</span>
          <select value={category} onChange={(e) => setCategory(e.target.value as TopicCategory)}>
            {TOPIC_CATEGORIES.map((c) => <option key={c} value={c}>{t(`category_${c}`)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('slug')}</span>
          <input
            type="text"
            className="mono"
            required
            pattern="[a-z0-9]+(-[a-z0-9]+)*"
            maxLength={80}
            value={shownSlug}
            disabled={topic !== null}
            onChange={(e) => {
              setSlugTouched(true);
              setSlug(e.target.value);
            }}
          />
          <small className="muted">{topic ? t('slugLocked') : t('slugHint')}</small>
        </label>
        {message && <div className="notice error">{message}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>{t('cancel')}</button>
          <button type="submit" className="btn primary" disabled={saving}>{saving ? t('saving') : t('save')}</button>
        </div>
      </form>
    </Modal>
  );
}
