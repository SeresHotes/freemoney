import { useNavigate } from 'react-router-dom';
import SectionHeader from '../components/SectionHeader';
import CategoryIcon from '../components/CategoryIcon';
import SwipeRow from '../components/SwipeRow';
import { useApp } from '../context/AppContext';
import { formatAmount } from '../utils/currencies';
import { templateCurrency } from '../utils/templates';
import { DEFAULT_ICON } from '../api/defaults';
import { moveItem, useDragSort } from '../hooks/useDragSort';
import { confirmDialog } from '../utils/confirm';

// Список шаблонов операций. Порядок здесь = порядок чипов на главной и в форме;
// меняется перетаскиванием за ручку ⠿ (с клавиатуры — стрелками на ручке).
// Тап по строке — правка шаблона; свайп влево — «Удалить» (с подтверждением и плашкой «Отменить»).
export default function Templates() {
  const { templates, categories, wallets, placeTemplateAt, deleteTemplate } = useApp();
  const navigate = useNavigate();
  const catOf = new Map(categories.map((c) => [c.name, c]));
  const ids = templates.map((t) => t.id);
  // Строки с учётом перетаскивания: перетаскиваемая стоит на месте цели.
  const arrange = (d) => (d ? moveItem(ids, ids.indexOf(d.id), d.target) : ids);
  const { drag, rowRef, handleProps } = useDragSort({
    rowKeys: arrange,
    startTarget: (id) => ids.indexOf(id),
    targetFor: (above) => above.length,
    onDrop: (id, target) => { if (target !== ids.indexOf(id)) placeTemplateAt(id, target); },
    onStep: (id, dir) => {
      const to = ids.indexOf(id) + dir;
      if (to >= 0 && to < ids.length) placeTemplateAt(id, to);
    },
  });
  const remove = async (t) => {
    if (await confirmDialog({ title: `Удалить шаблон «${t.name}»?` })) await deleteTemplate(t.id);
  };
  const byId = new Map(templates.map((t) => [t.id, t]));
  return (
    <div className="page">
      <SectionHeader id="templates" title="Шаблоны" />

      <button className="btn btn--block btn--primary" onClick={() => navigate('/templates/new')}>+ Новый шаблон</button>

      <section>
        {templates.length === 0 ? (
          <p className="muted hint">
            Шаблон — заготовка расхода или дохода: кошелёк, валюта, сумма, категория, теги — любые из
            этих полей (остальные заполните при вводе). Шаблоны появятся чипами на главной и в форме
            операции. Создать шаблон можно здесь или кнопкой «Сохранить как шаблон» в форме операции.
          </p>
        ) : (
          <>
            <ul className="tpl-list">
              {arrange(drag).map((id) => {
                const t = byId.get(id);
                const cat = catOf.get(t.category);
                const cur = templateCurrency(t, wallets);
                const meta = [
                  t.type === 'income' ? 'Доход' : 'Расход',
                  t.category || 'без категории',
                  t.wallet || 'любой кошелёк',
                  t.tags.length ? `#${t.tags.join(' #')}` : '',
                ].filter(Boolean).join(' · ');
                return (
                  <SwipeRow
                    key={t.id}
                    rowRef={rowRef(t.id)}
                    rowClassName={drag?.id === t.id ? 'drag-row--active' : ''}
                    className="tpl-row"
                    actions={[{ label: 'Удалить', icon: '🗑️', tone: 'danger', onAction: () => remove(t) }]}
                  >
                    <button
                      {...handleProps(t.id)}
                      className="drag-handle"
                      aria-label={`Переместить «${t.name}» (стрелки вверх и вниз)`}
                    >
                      ⠿
                    </button>
                    <button className="tpl-row__main" onClick={() => navigate(`/templates/${encodeURIComponent(t.id)}/edit`)}>
                      <span className="tpl-row__icon"><CategoryIcon icon={cat?.icon || DEFAULT_ICON} color={cat?.color} /></span>
                      <span className="tpl-row__info">
                        <span className="tpl-row__name">{t.name}</span>
                        <span className="muted tpl-row__meta">{meta}</span>
                      </span>
                      <span className={`tpl-row__amount${t.amount ? '' : ' muted'}`}>
                        {t.amount ? `${t.type === 'income' ? '+' : ''}${cur ? formatAmount(t.amount, cur) : t.amount}` : 'без суммы'}
                      </span>
                    </button>
                  </SwipeRow>
                );
              })}
            </ul>
            <p className="muted hint">
              Порядок чипов — как в этом списке: перетащите строку за ⠿, смахните влево — «Удалить». Тап по чипу шаблона открывает форму операции уже заполненной — останется проверить и нажать
              «Сохранить». Удержание чипа на главной — меню шаблона.
            </p>
          </>
        )}
      </section>
    </div>
  );
}
