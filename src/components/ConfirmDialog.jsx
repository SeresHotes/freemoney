import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { setConfirmHost } from '../utils/confirm';

const CLOSE_MS = 180; // анимация закрытия, как в .confirm--closing

// Окно подтверждения — одно на всё приложение; вызывается через confirmDialog
// (src/utils/confirm.js), параметры описаны там.
//
// Как и шторки, окно — отдельный шаг истории (state.confirm), поэтому системный
// «назад» — это отмена. Ответ отдаётся, только когда шаг уже снят: вызвавший экран
// может сразу делать свой navigate(-1). Остальное состояние шага (открытая шторка,
// детали главной) сохраняется — окно может открываться и поверх шторки.
export default function ConfirmDialog() {
  const navigate = useNavigate();
  const location = useLocation();
  const [req, setReq] = useState(null); // параметры вопроса
  const [closing, setClosing] = useState(false);
  const pending = useRef(null); // { resolve, answer, pushed, sent } — вопрос без ответа
  const dialog = useRef(null);
  const inHistory = Boolean(location.state?.confirm);

  const open = (opts) => {
    if (pending.current) return Promise.resolve(false); // двойное нажатие
    return new Promise((resolve) => {
      pending.current = { resolve, answer: false, pushed: false, sent: false };
      setClosing(false);
      setReq(opts);
      navigate(location.pathname + location.search, { state: { ...location.state, confirm: true } });
    });
  };
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    setConfirmHost((opts) => openRef.current(opts));
    return () => setConfirmHost(null);
  }, []);

  useEffect(() => {
    const p = pending.current;
    if (inHistory) {
      if (p) p.pushed = true;
      else navigate(-1); // шаг остался от перезагрузки страницы или «вперёд»
    } else if (p?.pushed) {
      pending.current = null;
      setClosing(true);
      p.resolve(p.answer);
    }
  }, [inHistory]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    if (!req) return;
    if (!dialog.current.open) dialog.current.showModal();
    dialog.current.focus(); // на само окно: иначе у «Отмены» сразу рамка фокуса
  }, [req]);

  useEffect(() => {
    if (!closing) return undefined;
    const timer = setTimeout(() => { setReq(null); setClosing(false); }, CLOSE_MS);
    return () => clearTimeout(timer);
  }, [closing]);

  const respond = (answer) => {
    const p = pending.current;
    if (!p?.pushed || p.sent) return;
    p.sent = true;
    p.answer = answer;
    navigate(-1);
  };

  if (!req) return null;
  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      className={`confirm${closing ? ' confirm--closing' : ''}`}
      role="alertdialog"
      aria-labelledby="confirm-title"
      aria-describedby={req.text ? 'confirm-text' : undefined}
      onCancel={(e) => { e.preventDefault(); respond(false); }}
      onClose={() => respond(false)}
      onClick={(e) => { if (e.target === e.currentTarget) respond(false); }}
    >
      <div className="confirm__box">
        <h2 id="confirm-title" className="confirm__title">{req.title}</h2>
        {req.text && <p id="confirm-text" className="confirm__text">{req.text}</p>}
        <div className="confirm__actions">
          <button type="button" className="btn" onClick={() => respond(false)}>Отмена</button>
          <button type="button" className={`btn confirm__ok--${req.tone}`} onClick={() => respond(true)}>{req.confirmLabel}</button>
        </div>
      </div>
    </dialog>
  );
}
