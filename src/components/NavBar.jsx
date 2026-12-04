import { NavLink, useLocation } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { moreSections, navItems, splitAroundCenter } from '../utils/navTabs';

// «Главная» — посередине, большой круглой кнопкой (центр — самое удобное
// место под большой палец). Она и «Ещё» фиксированы; остальные слоты
// пользователь выбирает в настройках (utils/navTabs.js) и они делятся поровну
// по сторонам от центральной кнопки.
const HOME = { to: '/', label: 'Главная', icon: '🏠', end: true, home: true };
const MORE = { to: '/settings', label: 'Ещё', icon: '⚙️' };

function Item({ item, alsoActive = false, dot = false }) {
  return (
    <NavLink
      to={item.to}
      end={item.end}
      aria-label={dot ? `${item.label}: новый месяц без бюджета` : item.label}
      className={({ isActive }) =>
        `navbar__item${item.home ? ' navbar__item--home' : ''}${isActive || alsoActive ? ' navbar__item--active' : ''}`
      }
    >
      <span className="navbar__icon">{item.icon}{dot && <span className="nav-dot" />}</span>
      {!item.home && <span className="navbar__label">{item.label}</span>}
    </NavLink>
  );
}

export default function NavBar() {
  const { navTabs, budgetAlert } = useApp();
  const { pathname } = useLocation();
  // Раздел, открытый из «Ещё», подсвечивает «Ещё» — видно, где находишься.
  const inMore = moreSections(navTabs).some((s) => pathname === s.to || pathname.startsWith(`${s.to}/`));
  // Точка — на «Бюджете», а если он не внизу — на «Ещё», где лежит его ссылка.
  const dotTo = budgetAlert && (navTabs.includes('budgets') ? '/budgets' : MORE.to);
  const [left, right] = splitAroundCenter([...navItems(navTabs), MORE]);
  return (
    <nav className="navbar">
      <div className="navbar__side">
        {left.map((item) => <Item key={item.to} item={item} alsoActive={item === MORE && inMore} dot={item.to === dotTo} />)}
      </div>
      <Item item={HOME} />
      <div className="navbar__side">
        {right.map((item) => <Item key={item.to} item={item} alsoActive={item === MORE && inMore} dot={item.to === dotTo} />)}
      </div>
    </nav>
  );
}
