import BackButton from './BackButton';
import { useApp } from '../context/AppContext';

// Шапка раздела, который может стоять в нижнем меню (utils/navTabs.js).
// Кнопка «Назад» — только когда раздела внизу нет (открыт из «Ещё») или её
// просит сам экран (back): из нижнего меню возвращаться некуда.
export default function SectionHeader({ id, title, back = false, fallback = '/settings' }) {
  const { navTabs } = useApp();
  const withBack = back || !navTabs.includes(id);
  return (
    <header className={`page__header${withBack ? ' page__header--with-back' : ''}`}>
      {withBack && <BackButton fallback={fallback} />}
      <h1>{title}</h1>
    </header>
  );
}
