import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import SectionHeader from '../components/SectionHeader';
import CategoryIcon from '../components/CategoryIcon';
import SwipeRow from '../components/SwipeRow';
import { useApp } from '../context/AppContext';

// Активные категории — группами по виду вместо пометки в каждой строке.
const KIND_GROUPS = [['expense', 'Расходы'], ['income', 'Доходы'], ['both', 'Расходы и доходы']];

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

  // Свайп по строке: «В архив» / «Восстановить» с плашкой «Отменить».
  const setArchived = async (c, archived) => {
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

      {KIND_GROUPS.map(([kind, title]) => {
        const list = active.filter((c) => (c.kind || 'both') === kind);
        if (!list.length) return null;
        return (
          <section key={kind}>
            <h2 className="section-title">{title}</h2>
            <ul className="cat-list">
              {list.map((c) => (
                <SwipeRow
                  key={c.id}
                  className="cat-item cat-item--clickable"
                  onClick={() => edit(c)}
                  actions={[opsAction(c), { label: 'В архив', icon: '🗄️', tone: 'neutral', onAction: () => setArchived(c, true) }]}
                  full
                >
                  <div className="cat-item__main">
                    <CategoryIcon icon={c.icon} color={c.color} className="cat-item__icon" />
                    <span className="cat-item__name">{c.name}</span>
                  </div>
                </SwipeRow>
              ))}
            </ul>
          </section>
        );
      })}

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
                  full
                >
                  <div className="cat-item__main">
                    <CategoryIcon icon={c.icon} color={c.color} className="cat-item__icon" />
                    <span className="cat-item__name">{c.name}</span>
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
