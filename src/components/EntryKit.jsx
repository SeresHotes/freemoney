// Общие детали форм операций (расход/доход, перевод, долг, проценты,
// корректировка): страница с клавиатурой-калькулятором внизу, строки-суммы,
// виджет другой валюты с замком курса, кнопка кошелька, поле даты, шторки.
// Состояние полей — hooks/useEntryPad.js.
import { useState } from 'react';
import BackButton, { useGoBack } from './BackButton';
import CategoryIcon from './CategoryIcon';
import CalcPad from './CalcPad';
import { formatAmount } from '../utils/currencies';
import { daysAgoIso, shortDay, todayIso } from '../utils/format';
import { groupDigits, padAmount, toPad } from '../utils/calcPad';
import { lockedCalcField, parsePositive } from '../utils/transferRate';

export const MUTED = '#94a3b8';

// Значки строк — эмодзи, рисуются выбранным стилем иконок (CategoryIcon).
export const RowIcon = ({ icon, color = MUTED }) => <CategoryIcon icon={icon} color={color} className="entry-ic" />;

// «Сегодня, 14:30» / «Вчера, 09:05» / «26 нояб., 18:00» (другой год — с годом).
export function whenLabel(date, time) {
  const t = (time || '').slice(0, 5);
  let d;
  if (date === todayIso()) d = 'Сегодня';
  else if (date === daysAgoIso(1)) d = 'Вчера';
  else {
    d = shortDay(date);
    if (date.slice(0, 4) !== todayIso().slice(0, 4)) d += ` ${date.slice(0, 4)}`;
  }
  return t ? `${d}, ${t}` : d;
}

// Знак валюты для подписи курса: «1 € = 92 ₽».
export function symOf(cur) {
  try {
    return new Intl.NumberFormat('ru-RU', { style: 'currency', currency: cur })
      .formatToParts(0).find((p) => p.type === 'currency')?.value || cur;
  } catch {
    return cur;
  }
}

const rateFmt = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 4 });

// Быстрая клавиша калькулятора из чипа useBalanceChip: { title, label, value }.
export const quickKey = (chip, title = 'Весь баланс') => (chip
  ? { title, value: chip.value, label: `${chip.approx ? '≈ ' : ''}${formatAmount(Math.round(chip.value), chip.currency)}` }
  : null);

const isTextField = (el) => el?.matches?.('input:not([type=date]):not([type=time]), textarea');

// Страница формы: шапка («назад» + header), форма и клавиатура внизу (над
// нижним меню). Пока набирают текст (заметку, имя) — клавиатура спрятана, а на
// её месте «Отменить» (выйти без сохранения, как «назад») и «Сохранить».
// pad — пропсы CalcPad (useEntryPad().padProps), after — шторки вне формы.
export function EntryPage({ header, formRef, onSubmit, pad, children, after }) {
  const [typing, setTyping] = useState(false);
  return (
    <div className="page page--fill entry">
      <header className="page__header page__header--with-back entry-head">
        <BackButton />
        {header}
      </header>
      <form
        ref={formRef}
        className="form entry__form"
        onSubmit={onSubmit}
        onFocus={(e) => { if (isTextField(e.target)) setTyping(true); }}
        onBlur={(e) => { if (isTextField(e.target)) setTyping(false); }}
      >
        {children}
        {pad && (
          <div className="entry-dock">
            {typing ? <TypingBar formRef={formRef} disabled={pad.disabled} /> : <CalcPad {...pad} />}
          </div>
        )}
      </form>
      {after}
    </div>
  );
}

// Вместо калькулятора, пока набирают текст: «Отменить» и «Сохранить». Кнопки не забирают фокус (иначе
// поле теряет его, полоса исчезает и нажатие не доходит до кнопки).
function TypingBar({ formRef, disabled }) {
  const keep = (e) => e.preventDefault();
  const goBack = useGoBack();
  return (
    <div className="entry-typing">
      <button
        type="button"
        className="btn entry-typing__btn"
        onPointerDown={keep}
        onMouseDown={keep}
        onClick={goBack}
      >
        Отменить
      </button>
      <button
        type="button"
        className="btn btn--primary entry-typing__btn"
        onPointerDown={keep}
        onMouseDown={keep}
        onClick={() => formRef.current?.requestSubmit()}
        disabled={disabled}
      >
        ✓ Сохранить
      </button>
    </div>
  );
}

export const EntryTitle = ({ children }) => <h1 className="entry-title">{children}</h1>;

// Круглая кнопка шапки: ☆ (шаблон), 🗑 (удалить).
export function HeadButton({ label, onClick, disabled, children }) {
  return (
    <button type="button" className="entry-icon-btn" onClick={onClick} disabled={disabled} aria-label={label} title={label}>
      {children}
    </button>
  );
}
export const DeleteButton = ({ onClick, disabled, label = 'Удалить' }) => (
  <HeadButton label={label} onClick={onClick} disabled={disabled}>
    <CategoryIcon icon="🗑" color="#f87171" />
  </HeadButton>
);

// Сегментный переключатель в шапке («Расход / Доход», «Начислить / Списать»…):
// options — [[value, label, tone?]], tone — 'expense' | 'income' (цвет выбранного).
export function HeadSwitch({ value, onChange, options, label }) {
  return (
    <div className="type-switch entry-type" role="radiogroup" aria-label={label}>
      {options.map(([v, l, tone]) => (
        <button
          type="button"
          key={v}
          role="radio"
          aria-checked={value === v}
          className={`type-switch__btn${tone ? ` type-switch__btn--${tone}` : ''}${value === v ? ' type-switch__btn--active' : ''}`}
          onClick={() => onChange(v)}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

// Кошелёк строкой карточки: [значок] [подпись] Имя ▾ ··· баланс. onClick — шторка.
export function WalletButton({ name, currency, balance, prefix, icon = '💳', placeholder = 'Кошелёк', onClick }) {
  return (
    <button type="button" className={`entry-wallet${onClick ? '' : ' entry-wallet--static'}`} onClick={onClick} disabled={!onClick}>
      <RowIcon icon={icon} />
      {prefix && <span className="entry-wallet__prefix">{prefix}</span>}
      <span className="entry-wallet__name">{name || placeholder}</span>
      {onClick && <span className="entry-caret">▾</span>}
      {name && balance != null && <span className="entry-wallet__bal">{formatAmount(balance, currency)}</span>}
    </button>
  );
}

// Набранное значение поля калькулятора для показа.
function padText(p, fallback = '0') {
  if (p.isExpr) return groupDigits(toPad(padAmount(p.expr))) || '…';
  return groupDigits(p.expr) || fallback;
}

// Крупная сумма (одно поле): выражение мелко, результат крупно. right — справа
// (выбор валюты, подпись). active — подсветить, если полей несколько.
export function PadDisplay({ calc, field, right, label = 'Сумма', active = false }) {
  const p = calc.pads[field];
  return (
    <div className="entry-display">
      <button
        type="button"
        className={`entry-display__nums${active ? ' entry-display__nums--on' : ''}`}
        onClick={() => calc.pick(field)}
        aria-label={label}
        aria-live="polite"
      >
        <span className={`entry-display__expr${p.isExpr ? ' entry-display__expr--small' : ''}${p.expr ? '' : ' entry-display__expr--empty'}`}>{groupDigits(p.expr) || '0'}</span>
        {p.isExpr && <span className="entry-display__res">= {padAmount(p.expr) ? groupDigits(toPad(padAmount(p.expr))) : '…'}</span>}
      </button>
      {right}
    </div>
  );
}

// Строка-сумма: слева метка (валюта, «Было», «%»), справа число. Активная — с
// рамкой; auto — посчитается сама (серое, со знаком «=»).
export function PadRow({ calc, field, left, label, auto = false, format }) {
  const p = calc.pads[field];
  const on = calc.target === field;
  return (
    <div className={`pad-row${on ? ' pad-row--on' : ''}${auto ? ' pad-row--auto' : ''}`}>
      {left}
      <button type="button" className="pad-row__val" onClick={() => calc.pick(field)} aria-label={label} aria-pressed={on}>
        {p.isExpr && <span className="pad-row__expr">{groupDigits(p.expr)}</span>}
        <span>{auto && !on && <span className="pad-eq">=</span>}{format && !on && !p.isExpr ? format(p) : padText(p)}</span>
      </button>
    </div>
  );
}

// Метка слева в строке-сумме.
export const PadTag = ({ children, foreign = false }) => (
  <span className={`pad-tag pad-tag--label${foreign ? ' pad-tag--foreign' : ''}`}>{children}</span>
);

// Другая валюта: две одинаковые строки (out — сумма в первой валюте, in — во
// второй), между ними курс с замком (useRateLock), ⇄ (направление) и ↺
// (рыночный, только при ручном курсе). Под виджетом — одна строка о замке
// (hint={false} — без неё, как в переводе).
// top / bottom — { left, label } строк out / in; reverse — строка in сверху
// (долг «Получил»: сначала человек, потом кошелёк).
export function FxBlock({ calc, rf, lock, top, bottom, reverse = false, hint = true }) {
  const rateNum = parsePositive(rf.amounts.rate);
  const calcField = lockedCalcField(calc.target, lock.locked);
  const failed = Boolean(rf.rateError) && !rateNum;
  const rateOn = calc.target === 'rate';
  const rateShown = rateOn || !rateNum ? padText(calc.pads.rate) : rateFmt.format(rateNum);
  const rateText = rf.rateStatus === 'loading' && !rateNum
    ? 'Загружаю курс…'
    : failed ? 'Курс не загрузился' : `1 ${symOf(rf.rateBase)} = ${rateShown} ${symOf(rf.rateQuote)}`;
  const outRow = <PadRow calc={calc} field="out" left={top.left} label={top.label} auto={calcField === 'out'} />;
  const inRow = <PadRow calc={calc} field="in" left={bottom.left} label={bottom.label} auto={calcField === 'in'} />;
  return (
    <div className="fx">
      {reverse ? inRow : outRow}
      <div className="fx-mid">
        <span className="fx-mid__line" />
        <button
          type="button"
          className={`fx-rate${rateOn ? ' fx-rate--on' : ''}${calcField === 'rate' ? ' fx-rate--auto' : ''}${failed ? ' fx-rate--error' : ''}`}
          onClick={() => { calc.pick('rate'); lock.setLocked(true); }}
          aria-label={`Курс: ${rf.rateQuote} за 1 ${rf.rateBase}`}
          aria-pressed={rateOn}
        >
          {calcField === 'rate' && !rateOn && <span className="pad-eq">=</span>}{rateText}
        </button>
        <button
          type="button"
          className={`fx-btn fx-lock${lock.locked ? ' fx-lock--on' : ''}`}
          onClick={lock.toggle}
          aria-pressed={lock.locked}
          aria-label={lock.locked ? 'Курс закреплён' : 'Курс не закреплён'}
          title={lock.locked ? 'Курс закреплён' : 'Курс не закреплён'}
        >
          <CategoryIcon icon={lock.locked ? '🔒' : '🔓'} color={lock.locked ? '#60a5fa' : MUTED} />
        </button>
        <button type="button" className="fx-btn" onClick={rf.flip} aria-label="Перевернуть курс" title="Перевернуть курс">⇄</button>
        {rf.amounts.mode === 'manual' && (
          <button type="button" className="fx-btn fx-btn--accent" onClick={() => lock.restore(calc.target)} disabled={rf.rateStatus === 'loading'} aria-label="Вернуть рыночный курс" title="Вернуть рыночный курс">↺</button>
        )}
        <span className="fx-mid__line" />
      </div>
      {reverse ? outRow : inRow}
      {hint && <p className="fx-hint">{lock.locked ? 'Курс закреплён — суммы считаются друг из друга' : 'Курс считается из двух сумм'}</p>}
    </div>
  );
}

// Поле-кнопка (открывает шторку): иконка, текст, ▾.
export function FieldButton({ icon, hash = false, text, empty = false, onClick, wide = false }) {
  return (
    <button type="button" className={`entry-field${wide ? '' : ' entry-field--sm'}${empty ? ' entry-field--empty' : ''}`} onClick={onClick}>
      {hash ? <span className="entry-hash">#</span> : icon && <RowIcon icon={icon} />}
      <span className="entry-field__text">{text}</span>
      <span className="entry-caret">▾</span>
    </button>
  );
}

export const WhenButton = ({ date, time, onClick, wide }) => (
  <FieldButton icon="📅" text={whenLabel(date, time)} onClick={onClick} wide={wide} />
);

export function NoteInput({ value, onChange, placeholder = 'Заметка' }) {
  return (
    <input
      className="field__input entry-note"
      type="text"
      placeholder={placeholder}
      aria-label={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      enterKeyHint="done"
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }}
    />
  );
}

// Список выбора в шторке: [{ key, name, note, on }], onPick(key).
export function PickList({ items, onPick }) {
  return (
    <ul className="entry-list">
      {items.map((it) => (
        <li key={it.key}>
          <button type="button" className={`entry-list__row${it.on ? ' entry-list__row--on' : ''}`} onClick={() => onPick(it.key)}>
            <span>{it.name}</span>
            {it.note && <span className={it.noteClass || 'muted'}>{it.note}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

// Шторка даты: «Сегодня / Вчера / Позавчера» (выбор закрывает) и поля даты/времени.
export function DateSheetBody({ date, time, setDate, setTime, close }) {
  return (
    <div className="entry-date">
      <div className="tag-picker">
        {['Сегодня', 'Вчера', 'Позавчера'].map((label, i) => (
          <button
            type="button"
            key={label}
            className={`tag-chip tag-chip--pick${date === daysAgoIso(i) ? ' tag-chip--active' : ''}`}
            onClick={() => { setDate(daysAgoIso(i)); close(); }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="datetime-row">
        <input className="field__input" type="date" aria-label="Дата" value={date} onChange={(e) => setDate(e.target.value)} />
        <input className="field__input datetime-row__time" type="time" aria-label="Время" value={(time || '').slice(0, 5)} onChange={(e) => setTime(e.target.value)} />
      </div>
    </div>
  );
}
