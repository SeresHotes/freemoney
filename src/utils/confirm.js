// Вопрос с подтверждением — вместо window.confirm. Показывает его единственный на
// приложение ConfirmDialog, здесь только связь с ним: спросить можно откуда угодно.
//
//   if (!(await confirmDialog({ title: 'Удалить перевод?' }))) return;
//
//   title        — сам вопрос;
//   text         — подробности под ним (необязательно, переносы строк сохраняются);
//   confirmLabel — подпись кнопки согласия;
//   tone         — 'danger' (удаление, красная) | 'primary' (обратимое: архив).
//
// Ответ: true — согласие; отмена, тап мимо, Esc и системный «назад» — false.
let ask = null;

export function setConfirmHost(fn) {
  ask = fn;
}

export function confirmDialog({ title, text = '', confirmLabel = 'Удалить', tone = 'danger' }) {
  return ask ? ask({ title, text, confirmLabel, tone }) : Promise.resolve(false);
}

// Архивация метки (категория, тег, кошелёк): question — «Перенести … в архив?».
export function confirmArchive(question, text = 'Из списков пропадёт, операции останутся. Вернуть можно в любой момент.') {
  return confirmDialog({ title: question, text, confirmLabel: 'В архив', tone: 'primary' });
}
