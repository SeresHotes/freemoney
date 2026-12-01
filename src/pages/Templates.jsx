import { useNavigate } from 'react-router-dom';
import BackButton from '../components/BackButton';
import CategoryIcon from '../components/CategoryIcon';
import { useApp } from '../context/AppContext';
import { formatAmount } from '../utils/currencies';
import { templateCurrency } from '../utils/templates';
import { DEFAULT_ICON } from '../api/defaults';

// Список шаблонов операций. Порядок здесь = порядок чипов на главной и в форме;
// меняется стрелками ↑/↓. Тап по строке — правка шаблона.
export default function Templates() {
  const { templates, categories, wallets, moveTemplate } = useApp();
  const navigate = useNavigate();
  const catOf = new Map(categories.map((c) => [c.name, c]));
  return (
    <div className="page">
      <header className="page__header page__header--with-back">
        <BackButton fallback="/settings" />
        <h1>Шаблоны</h1>
      </header>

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
              {templates.map((t, i) => {
                const cat = catOf.get(t.category);
                const cur = templateCurrency(t, wallets);
                const meta = [
                  t.type === 'income' ? 'Доход' : 'Расход',
                  t.category || 'без категории',
                  t.wallet || 'любой кошелёк',
                  t.tags.length ? `#${t.tags.join(' #')}` : '',
                ].filter(Boolean).join(' · ');
                return (
                  <li key={t.id} className="tpl-row">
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
                    <span className="tpl-row__move">
                      <button aria-label="Выше" disabled={i === 0} onClick={() => moveTemplate(t.id, -1)}>↑</button>
                      <button aria-label="Ниже" disabled={i === templates.length - 1} onClick={() => moveTemplate(t.id, 1)}>↓</button>
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="muted hint">
              Тап по чипу шаблона открывает форму операции уже заполненной — останется проверить и нажать
              «Сохранить». Удержание чипа на главной — меню шаблона.
            </p>
          </>
        )}
      </section>
    </div>
  );
}
