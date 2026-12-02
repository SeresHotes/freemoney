import { useEffect } from 'react';
import { useApp } from '../context/AppContext';

// Плашка «Шаблон удалён · Отменить» над нижним меню. Живёт на уровне
// приложения (не страницы), поэтому переживает возврат к списку после удаления.
// Сама исчезает через UNDO_MS; новая плашка заменяет прежнюю.
export const UNDO_MS = 5000;

export default function UndoToast() {
  const { undoToast, dismissUndo } = useApp();

  useEffect(() => {
    if (!undoToast) return undefined;
    const timer = setTimeout(() => dismissUndo(undoToast.id), UNDO_MS);
    return () => clearTimeout(timer);
  }, [undoToast, dismissUndo]);

  if (!undoToast) return null;

  const onUndo = () => {
    dismissUndo(undoToast.id);
    undoToast.undo();
  };

  return (
    <div className="update-toast undo-toast" role="status" aria-live="polite">
      <span className="update-toast__text">{undoToast.text}</span>
      <div className="update-toast__actions">
        <button className="update-toast__btn update-toast__btn--primary" onClick={onUndo}>
          Отменить
        </button>
      </div>
    </div>
  );
}
