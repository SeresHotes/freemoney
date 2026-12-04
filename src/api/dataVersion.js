// Версия данных приложения. Растёт, когда меняется формат или смысл хранимых
// данных так, что прежняя версия приложения прочитала бы их неверно (новая
// колонка, другой знак суммы, новый тип операции). Записывается во все места,
// где лежат данные: лист _Meta Google-таблицы, _meta IndexedDB, файлы
// устройства, бэкап.
//
// Правило: версия приложения всегда ≥ версии данных. Данные новее приложения
// не загружаются — ни из таблицы, ни из локального хранилища, ни из бэкапа:
// приложение сначала должно обновиться (см. DataTooNewScreen).
// История:
//   1 — версия введена (формат на момент её появления).
//   2 — у расхода/дохода свободный знак (расход > 0 — возврат). Данные версии < 2
//       приводятся по типу разово: normalizeLegacyTx (IndexedDB, device-файлы, бэкап).
//   3 — бюджеты: лист/стор Budgets и поле budget у операции. Старая версия сочла бы
//       выбранный руками бюджет незнакомым и не показала бы бюджеты вовсе.
//   4 — конверт бюджета принадлежит одному месяцу (month, amount, rollover, carryFrom
//       вместо limits и rolloverFrom); версия 3 была только на dev-канале.
export const DATA_VERSION = 4;

// С этой версии знак расхода/дохода свободный (см. utils/model.js).
export const FREE_SIGN_DATA_VERSION = 2;

// Откуда пришли данные — для текста ошибки.
const SOURCE_LABELS = {
  sheet: 'Google-таблица',
  local: 'Данные на этом устройстве',
  device: 'Файлы на устройстве',
  backup: 'Файл резервной копии',
};

export class DataTooNewError extends Error {
  constructor(found, source, supported = DATA_VERSION) {
    // found = null — версия неизвестна, но точно новее (напр., база IndexedDB
    // более новой структуры).
    const what = found == null ? 'данные новее этой версии приложения' : `версия данных ${found}, приложение поддерживает до ${supported}`;
    super(`${SOURCE_LABELS[source] || 'Данные'}: ${what}. Обновите приложение.`);
    this.name = 'DataTooNewError';
    this.found = found;
    this.source = source;
    this.supported = supported;
  }
}

// Проверить версию данных из источника. Пустая/нечисловая = 0 (данные до
// появления версии — старше любого приложения). Возвращает число.
export function checkDataVersion(found, source, supported = DATA_VERSION) {
  const v = Number(found) || 0;
  if (v > supported) throw new DataTooNewError(v, source, supported);
  return v;
}
