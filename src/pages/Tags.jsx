import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import SectionHeader from '../components/SectionHeader';
import SwipeRow from '../components/SwipeRow';
import { useApp } from '../context/AppContext';

export default function Tags() {
  const { tags, addTag, setTagArchived, renameTag, showUndo } = useApp();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null); // редактируемый тег
  const [editValue, setEditValue] = useState('');
  const [editError, setEditError] = useState(null);
  const [showArchived, setShowArchived] = useState(false);

  const byName = (a, b) => a.name.localeCompare(b.name, 'ru');
  const { active, archived } = useMemo(
    () => ({
      active: tags.filter((t) => !t.archived).sort(byName),
      archived: tags.filter((t) => t.archived).sort(byName),
    }),
    [tags],
  );

  const exists = (value) => tags.some((t) => t.name === value);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    const value = name.trim();
    if (!value) return;
    if (exists(value)) { setError('Такой тег уже есть'); return; }
    setBusy(true);
    try {
      await addTag(value);
      setName('');
    } catch {
      setError('Не удалось добавить');
    } finally {
      setBusy(false);
    }
  };

  // Архив и восстановление (кнопкой или свайпом) — с плашкой «Отменить».
  const setArchived = async (tag, value) => {
    setBusy(true);
    try {
      await setTagArchived(tag, value);
      showUndo(`Тег «${tag}» ${value ? 'в архиве' : 'восстановлен'}`, () => setTagArchived(tag, !value));
    } finally {
      setBusy(false);
    }
  };
  const archive = (tag) => setArchived(tag, true);
  const restore = (tag) => setArchived(tag, false);

  const startEdit = (tag) => { setEditing(tag); setEditValue(tag); setEditError(null); };
  const cancelEdit = () => { setEditing(null); setEditValue(''); setEditError(null); };

  const saveEdit = async () => {
    const value = editValue.trim();
    if (!value) { setEditError('Введите имя'); return; }
    if (value === editing) { cancelEdit(); return; }
    if (exists(value)) { setEditError('Такой тег уже есть'); return; }
    setBusy(true);
    try {
      await renameTag(editing, value);
      cancelEdit();
    } catch {
      setEditError('Не удалось переименовать');
    } finally {
      setBusy(false);
    }
  };

  const editKeyDown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); saveEdit(); }
    else if (e.key === 'Escape') { e.preventDefault(); cancelEdit(); }
  };

  return (
    <div className="page">
      <SectionHeader id="tags" title="Теги" />

      <form className="form form--inline" onSubmit={submit}>
        <input className="field__input" type="text" placeholder="Новый тег" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn btn--primary" type="submit" disabled={busy}>Добавить</button>
      </form>
      {error && <p className="form-error">{error}</p>}

      <section>
        <h2 className="section-title">Все теги ({active.length})</h2>
        {active.length === 0 ? (
          <p className="muted empty">Тегов пока нет. Создайте их здесь, а затем проставляйте в операциях.</p>
        ) : (
          <ul className="cat-list">
            {active.map(({ name: t }) => (
              editing === t ? (
                <li key={t} className="cat-item">
                  <input
                    className="field__input cat-item__edit"
                    type="text"
                    autoFocus
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    onKeyDown={editKeyDown}
                  />
                  <button className="link-btn cat-item__action" disabled={busy} onClick={saveEdit} title="Сохранить">✓</button>
                  <button className="link-btn cat-item__action" disabled={busy} onClick={cancelEdit} title="Отмена">✕</button>
                </li>
              ) : (
                <SwipeRow
                  key={t}
                  className="cat-item cat-item--clickable"
                  onClick={() => navigate(`/transactions?tag=${encodeURIComponent(t)}`)}
                  actions={[{ label: 'В архив', icon: '🗄️', tone: 'neutral', onAction: () => archive(t) }]}
                  full
                >
                  <span className="cat-item__name">{t}</span>
                  <button className="link-btn cat-item__action" disabled={busy} onClick={(e) => { e.stopPropagation(); startEdit(t); }} title="Переименовать">✏️</button>
                  <button className="link-btn cat-item__action" disabled={busy} onClick={(e) => { e.stopPropagation(); archive(t); }} title="В архив" aria-label="В архив">🗄️</button>
                </SwipeRow>
              )
            ))}
          </ul>
        )}
        {editError && <p className="form-error">{editError}</p>}
        <p className="muted hint">
          Переименование меняет тег во всех операциях. Архивация (🗄️ или свайп влево) убирает тег из подсказок при создании операции — уже проставленные теги в операциях остаются, а сам тег можно вернуть из архива.
        </p>
      </section>

      {archived.length > 0 && (
        <section>
          <button className="link-btn-inline" onClick={() => setShowArchived((v) => !v)}>
            {showArchived ? 'Скрыть архив' : `Показать архив (${archived.length})`}
          </button>
          {showArchived && (
            <ul className="cat-list cat-list--archived">
              {archived.map(({ name: t }) => (
                <SwipeRow
                  key={t}
                  className="cat-item cat-item--archived cat-item--clickable"
                  onClick={() => navigate(`/transactions?tag=${encodeURIComponent(t)}`)}
                  actions={[{ label: 'Восстановить', icon: '↩️', tone: 'accent', onAction: () => restore(t) }]}
                  full
                >
                  <span className="cat-item__name">{t}</span>
                  <button className="link-btn cat-item__action" disabled={busy} onClick={(e) => { e.stopPropagation(); restore(t); }} title="Восстановить из архива" aria-label="Восстановить из архива">↩️</button>
                </SwipeRow>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
