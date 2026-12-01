import BackButton from '../components/BackButton';
import { useApp } from '../context/AppContext';
import {
  DEFAULT_NAV_TABS, NAV_MAX_SLOTS, moreSections, moveNavTab, navItems, toggleNavTab,
} from '../utils/navTabs';

// Настройка нижнего меню: какие разделы внизу и в каком порядке (слева
// направо, вокруг центральной кнопки). Остальные — в «Ещё». Меню внизу экрана
// меняется сразу — это и есть предпросмотр.
export default function NavSettings() {
  const { navTabs, setNavTabsPref, busy } = useApp();
  const shown = navItems(navTabs);
  const rest = moreSections(navTabs);
  const full = shown.length >= NAV_MAX_SLOTS;
  const isDefault = navTabs.join(',') === DEFAULT_NAV_TABS.join(',');
  const set = (next) => setNavTabsPref(next);

  return (
    <div className="page">
      <header className="page__header page__header--with-back">
        <BackButton fallback="/settings" />
        <h1>Нижнее меню</h1>
      </header>

      <section>
        <h2 className="section-title">Внизу · {shown.length} из {NAV_MAX_SLOTS}</h2>
        <ul className="tpl-list nav-list">
          {shown.map((s, i) => (
            <li key={s.id} className="tpl-row nav-row">
              <span className="nav-row__name">{s.icon} {s.label}</span>
              <button
                className="link-btn-inline nav-row__action"
                disabled={busy || shown.length <= 1}
                onClick={() => set(toggleNavTab(navTabs, s.id))}
              >
                Убрать
              </button>
              <span className="tpl-row__move">
                <button aria-label="Левее" disabled={busy || i === 0} onClick={() => set(moveNavTab(navTabs, s.id, -1))}>↑</button>
                <button aria-label="Правее" disabled={busy || i === shown.length - 1} onClick={() => set(moveNavTab(navTabs, s.id, 1))}>↓</button>
              </span>
            </li>
          ))}
        </ul>
        <p className="muted hint">
          Порядок — слева направо: ↑ сдвигает раздел левее, ↓ — правее. Кнопка «Главная»
          посередине и «Ещё» всегда на месте.
        </p>
      </section>

      <section>
        <h2 className="section-title">В «Ещё»</h2>
        <ul className="tpl-list nav-list">
          {rest.map((s) => (
            <li key={s.id} className="tpl-row nav-row">
              <span className="nav-row__name">{s.icon} {s.label}</span>
              <button
                className="link-btn-inline nav-row__action"
                disabled={busy || full}
                onClick={() => set(toggleNavTab(navTabs, s.id))}
              >
                + Вниз
              </button>
            </li>
          ))}
        </ul>
        <p className="muted hint">
          {full
            ? `Внизу помещается не больше ${NAV_MAX_SLOTS} разделов — уберите один, чтобы поставить другой.`
            : 'Разделы, которых нет внизу, открываются из «Ещё».'}
        </p>
        {shown.length <= 1 && (
          <p className="muted hint">Внизу должен остаться хотя бы один раздел.</p>
        )}
      </section>

      {!isDefault && (
        <button className="btn btn--block" disabled={busy} onClick={() => set(DEFAULT_NAV_TABS)}>
          ↩️ Как было по умолчанию
        </button>
      )}
    </div>
  );
}
