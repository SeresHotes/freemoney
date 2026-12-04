import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import SectionHeader from '../components/SectionHeader';
import CategoryIcon from '../components/CategoryIcon';
import SwipeRow from '../components/SwipeRow';
import { useApp } from '../context/AppContext';
import { confirmArchive } from '../utils/confirm';

const KIND_LABELS = { expense: 'Расход', income: 'Доход', both: 'Оба' };

export default function Categories() {
  const { categories, setCategoryArchived, showUndo } = useApp();
  const navigate = useNavigate();
  const [showArchived, setShowArchived] = useState(false);

  const { active, archived } = useMemo(
    () => ({
      active: categories.filter((c) => !c.archived),
      archived: categories.filter((c) => c.archived),
    }),
    [categories],
  );

  // Свайп по строке: «В архив» / «Восстановить» с плашкой «Отменить»;
  // архив — после подтверждения.
  const setArchived = async (c, archived) => {
    if (archived && !(await confirmArchive(`Перенести категорию «${c.name}» в архив?`))) return;
    await setCategoryArchived(c.id, archived);
    showUndo(`Категория «${c.name}» ${archived ? 'в архиве' : 'восстановлена'}`, () => setCategoryArchived(c.id, !archived));
  };

  const edit = (c) => navigate(`/categories/${c.id}/edit`);
  // «📊 Операции» — список операций с фильтром по категории.
  const opsAction = (c) => ({
    label: 'Операции', icon: '📊', tone: 'info',
    onAction: () => navigate(`/transactions?category=${encodeURIComponent(c.name)}`),
  });

  return (
    <div className="page">
      <SectionHeader id="categories" title="Категории" />

      <button className="btn btn--block btn--primary" onClick={() => navigate('/categories/new')}>
        ➕ Добавить категорию
      </button>

      <section>
        <h2 className="section-title">Активные ({active.length})</h2>
        <ul className="cat-list">
          {active.map((c) => (
            <SwipeRow
              key={c.id}
              className="cat-item cat-item--clickable"
              onClick={() => edit(c)}
              actions={[opsAction(c), { label: 'В архив', icon: '🗄️', tone: 'neutral', onAction: () => setArchived(c, true) }]}
            >
              <div className="cat-item__main">
                <CategoryIcon icon={c.icon} color={c.color} className="cat-item__icon" />
                <span className="cat-item__name">{c.name}</span>
                <span className={`kind-badge kind-badge--${c.kind}`}>{KIND_LABELS[c.kind]}</span>
              </div>
            </SwipeRow>
          ))}
        </ul>
        <p className="muted hint">Нажмите на категорию, чтобы изменить её; смахните влево — «Операции» (список операций по категории) и «В архив».</p>
      </section>

      {archived.length > 0 && (
        <section>
          <button className="link-btn-inline" onClick={() => setShowArchived((v) => !v)}>
            {showArchived ? 'Скрыть архив' : `Показать архив (${archived.length})`}
          </button>
          {showArchived && (
            <ul className="cat-list cat-list--archived">
              {archived.map((c) => (
                <SwipeRow
                  key={c.id}
                  className="cat-item cat-item--archived cat-item--clickable"
                  onClick={() => edit(c)}
                  actions={[opsAction(c), { label: 'Восстановить', icon: '↩️', tone: 'accent', onAction: () => setArchived(c, false) }]}
                >
                  <div className="cat-item__main">
                    <CategoryIcon icon={c.icon} color={c.color} className="cat-item__icon" />
                    <span className="cat-item__name">{c.name}</span>
                    <span className={`kind-badge kind-badge--${c.kind}`}>{KIND_LABELS[c.kind]}</span>
                  </div>
                </SwipeRow>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
