import { useRef } from 'react';
import CategoryIcon from './CategoryIcon';
import { formatAmount } from '../utils/currencies';
import { templateCurrency } from '../utils/templates';
import { DEFAULT_ICON } from '../api/defaults';

// Полоса шаблонов операций: одна строка чипов, листается вбок. Тап — onTap
// (открыть форму по шаблону), удержание / правый клик — onHold (меню шаблона;
// не передан — удержание не обрабатывается). Сумма — в валюте шаблона или его
// кошелька; доход помечен «+».
export default function TemplateStrip({ templates, categories, wallets, onTap, onHold, className = '' }) {
  const timer = useRef(null);
  const held = useRef(false);
  const catOf = new Map(categories.map((c) => [c.name, c]));
  const start = (t) => {
    held.current = false;
    if (!onHold) return;
    timer.current = setTimeout(() => { held.current = true; onHold(t); }, 450);
  };
  const stop = () => clearTimeout(timer.current);
  return (
    <section className={`tpl-strip ${className}`} aria-label="Шаблоны">
      {templates.map((t) => {
        const cat = catOf.get(t.category);
        const cur = templateCurrency(t, wallets);
        return (
          <button
            type="button"
            key={t.id}
            className={`tpl-chip${t.type === 'income' ? ' tpl-chip--income' : ''}`}
            data-id={t.id}
            style={cat?.color ? { '--tpl-color': cat.color } : undefined}
            onPointerDown={() => start(t)}
            onPointerUp={stop}
            onPointerLeave={stop}
            onPointerCancel={stop}
            onContextMenu={(e) => {
              if (!onHold) return;
              e.preventDefault(); stop(); held.current = true; onHold(t);
            }}
            onClick={() => { if (!held.current) onTap(t); held.current = false; }}
          >
            <span className="tpl-chip__icon"><CategoryIcon icon={cat?.icon || DEFAULT_ICON} color={cat?.color} /></span>
            <span className="tpl-chip__name">{t.name}</span>
            {t.amount > 0 && (
              <span className="tpl-chip__amount">
                {t.type === 'income' ? '+' : ''}{cur ? formatAmount(t.amount, cur) : t.amount}
              </span>
            )}
          </button>
        );
      })}
    </section>
  );
}
