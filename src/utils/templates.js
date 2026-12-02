// Шаблоны операций: заготовка расхода/дохода, из которой форма операции
// открывается уже заполненной. У шаблона обязательны только имя и тип; любое
// другое поле может быть не задано — тогда форма берёт своё значение по
// умолчанию, а пользователь дозаполняет сам.
//
//   { id, name, type: 'expense'|'income',
//     wallet: ''        — кошелёк (имя) или '' = не задан,
//     currency: ''      — валюта ввода или '' = валюта кошелька,
//     amount: null|n>0  — ВЕЛИЧИНА суммы (знак даёт тип) или null = не задана,
//     category: '', tags: [], note: '', order, updatedAt, deleted }
//
// Шаблон ссылается на кошелёк/категорию/теги по имени (как и операции), поэтому
// переименование каскадится и сюда (см. localBackend.rename*).

export const TEMPLATE_TYPES = ['expense', 'income'];

// Привести запись к канонической форме (идемпотентно): пустые поля — '' / null / [].
export function normalizeTemplate(t) {
  const amount = t?.amount === '' || t?.amount == null ? null : Math.abs(Number(t.amount));
  return {
    ...t,
    id: t?.id || '',
    name: String(t?.name ?? '').trim(),
    type: TEMPLATE_TYPES.includes(t?.type) ? t.type : 'expense',
    wallet: t?.wallet || '',
    currency: t?.currency || '',
    amount: amount && Number.isFinite(amount) ? amount : null,
    category: t?.category || '',
    tags: Array.isArray(t?.tags) ? [...new Set(t.tags.map((x) => String(x).trim()).filter(Boolean))] : [],
    note: t?.note || '',
    order: Number(t?.order) || 0,
  };
}

// Шаблоны для показа: живые, по порядку (при равном порядке — по имени).
export function sortTemplates(list) {
  return (list || [])
    .filter((t) => !t.deleted)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name, 'ru'));
}

// Что шаблон подставляет в форму операции. Возвращает только ЗАДАННЫЕ и
// применимые поля (остальные — undefined, форма оставит свои значения):
//   - кошелёк — только активный (архивный/удалённый пропускаем);
//   - категория — только активная и подходящая типу операции;
//   - теги — только существующие неархивные (новые теги заводятся на странице «Теги»).
// ctx: { wallets, categories, tags } — как в AppContext.
export function templatePrefill(tpl, { wallets = [], categories = [], tags = [] } = {}) {
  const t = normalizeTemplate(tpl);
  const out = {};
  if (t.wallet && wallets.some((w) => w.name === t.wallet && !w.archived)) out.wallet = t.wallet;
  if (t.currency) out.currency = t.currency;
  if (t.amount) out.amount = String(t.amount);
  if (t.category && categories.some((c) => c.name === t.category && !c.archived && (c.kind === t.type || c.kind === 'both'))) {
    out.category = t.category;
  }
  if (t.tags.length) {
    const known = new Set(tags.filter((x) => !x.archived).map((x) => x.name));
    const picked = t.tags.filter((x) => known.has(x));
    if (picked.length) out.tags = picked;
  }
  if (t.note) out.note = t.note;
  return out;
}

// Валюта, в которой шаблон показывает сумму: своя или валюта его кошелька.
export function templateCurrency(tpl, wallets = []) {
  return tpl.currency || wallets.find((w) => w.name === tpl.wallet)?.currency || '';
}

// Все поля для операции заданы: применение откроет форму, где остаётся только «Сохранить».
export function isTemplateComplete(tpl) {
  return Boolean(tpl.wallet && tpl.amount && tpl.category);
}

// Шаблон из полей формы операции («Сохранить как шаблон»). pick — какие поля
// брать: { wallet, currency, amount, category, tags, note } → boolean.
export function templateFromForm(form, pick, { id, name, order = 0 } = {}) {
  return normalizeTemplate({
    id,
    name,
    type: form.type,
    wallet: pick.wallet ? form.wallet : '',
    // Сумма в шаблоне — в валюте ввода; без валюты она прочиталась бы в валюте
    // кошелька («12 EUR» стало бы «12 AMD»), поэтому чужая валюта едет вместе с
    // суммой. Курса и суммы в валюте кошелька в шаблоне нет: при применении курс
    // берётся рыночный на дату формы.
    currency: pick.currency || (pick.amount && form.walletCurrency && form.currency !== form.walletCurrency)
      ? form.currency : '',
    amount: pick.amount ? Number(String(form.amount ?? '').replace(',', '.')) || null : null,
    category: pick.category ? form.category : '',
    tags: pick.tags ? form.tags : [],
    note: pick.note ? String(form.note || '').trim() : '',
    order,
  });
}

// Переименовать ссылку во всех шаблонах. field: 'wallet' | 'category' | 'tags'.
// Возвращает только изменившиеся шаблоны (их нужно сохранить с новой меткой).
export function renameInTemplates(list, field, oldName, newName) {
  const changed = [];
  for (const t of list || []) {
    if (field === 'tags') {
      if (!(t.tags || []).includes(oldName)) continue;
      changed.push({ ...t, tags: [...new Set(t.tags.map((x) => (x === oldName ? newName : x)))] });
    } else if (t[field] === oldName) {
      changed.push({ ...t, [field]: newName });
    }
  }
  return changed;
}

// Поставить шаблон id на место index (среди живых, по порядку показа) и
// перенумеровать порядок подряд с нуля. Так же возвращается удалённый шаблон
// при «Отменить»: его кладут в список и ставят на прежнее место.
// Возвращает { list — новый порядок, changed — шаблоны, чей order изменился
// (их нужно сохранить) }.
export function placeTemplate(list, id, index) {
  const sorted = sortTemplates(list);
  const from = sorted.findIndex((t) => t.id === id);
  if (from < 0) return { list: sorted, changed: [] };
  const [moved] = sorted.splice(from, 1);
  sorted.splice(Math.max(0, Math.min(index, sorted.length)), 0, moved);
  const next = sorted.map((t, order) => (t.order === order ? t : { ...t, order }));
  const before = new Map((list || []).map((t) => [t.id, t]));
  return { list: next, changed: next.filter((t) => before.get(t.id) !== t) };
}
