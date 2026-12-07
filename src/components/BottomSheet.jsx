import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';

const CLOSE_PX = 80; // стянул ниже — закрыть
const FLICK_PX = 25; // или быстро смахнул хотя бы на столько
const FLICK_MS = 250;
const CLOSE_MS = 220; // анимация закрытия, как в .wallet-sheet--closing

// Шторка снизу поверх экрана: закрывается только пользователем — тапом по ручке,
// тапом мимо, свайпом вниз за шапку или системным «назад».
// Открытая шторка — отдельный шаг истории (state.sheet), и закрытие в любом случае —
// шаг назад: шторка уезжает вниз, и только потом вызывается onClose (родитель её
// убирает). Закрыть из кода — ref.current.close(), а не размонтированием. Переход на
// другой экран из шторки — navigate(..., { replace: true }), если возвращаться в неё
// не нужно (иначе в истории останется её пустой шаг).
// full — на весь экран, с большой ручкой из трёх полосок; header — содержимое, за которое тоже можно тянуть.
// Рисуется порталом в <body>: внутри прокручиваемой .app__main iOS Safari держит
// шторку в слое этой области, и значки нижнего меню оказывались поверх неё.
const BottomSheet = forwardRef(function BottomSheet({ title, onClose, full = false, header = null, children }, ref) {
  const navigate = useNavigate();
  const location = useLocation();
  const [dragY, setDragY] = useState(0);
  const [closing, setClosing] = useState(false);
  const start = useRef(null); // { y, at }
  const backSent = useRef(false); // шаг назад уже сделан — второй раз не надо
  const url = useRef(null); // адрес экрана, пока шторка открыта
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Шаг истории. Уже есть — экран открыт сразу со шторкой (вернулись в неё);
  // история, а не location, — чтобы повторный эффект StrictMode не добавил второй.
  useEffect(() => {
    if (window.history.state?.usr?.sheet) return;
    navigate(location.pathname + location.search, { state: { ...location.state, sheet: true } });
  }, []);

  const inHistory = Boolean(location.state?.sheet);
  const here = location.pathname + location.search;
  useLayoutEffect(() => {
    if (inHistory) {
      url.current = here;
      backSent.current = false;
      setClosing(false);
    } else if (url.current) {
      // шаг шторки снят; период, выбранный в ней, переносим на сам экран
      if (url.current !== here) navigate(url.current, { replace: true, state: location.state });
      url.current = null;
      setClosing(true);
    }
  }, [inHistory, here]);

  useEffect(() => {
    if (!closing) return undefined;
    const timer = setTimeout(() => onCloseRef.current(), CLOSE_MS);
    return () => clearTimeout(timer);
  }, [closing]);

  const close = () => {
    if (backSent.current || closing) return;
    backSent.current = true;
    navigate(-1);
  };
  useImperativeHandle(ref, () => ({ close }));

  const onTouchEnd = (e) => {
    const s = start.current;
    start.current = null;
    if (!s) return;
    const dy = e.changedTouches[0].clientY - s.y;
    if (dy > CLOSE_PX || (dy > FLICK_PX && Date.now() - s.at < FLICK_MS)) close();
    else setDragY(0);
  };
  const dragStyle = dragY && !closing ? { transform: `translateY(${dragY}px)`, transition: 'none' } : undefined;
  return createPortal(
    <div className={`wallet-sheet${closing ? ' wallet-sheet--closing' : ''}`} onClick={close}>
      <div
        className={`wallet-sheet__box${full ? ' wallet-sheet__box--full' : ''}`}
        style={dragStyle}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="wallet-sheet__grab"
          onTouchStart={(e) => { start.current = { y: e.touches[0].clientY, at: Date.now() }; }}
          onTouchMove={(e) => {
            if (start.current) setDragY(Math.max(0, e.touches[0].clientY - start.current.y));
          }}
          onTouchEnd={onTouchEnd}
          onTouchCancel={() => { start.current = null; setDragY(0); }}
        >
          <button type="button" className="wallet-sheet__handle" aria-label="Закрыть" onClick={close} />
          <div className="wallet-sheet__head">{title}</div>
          {header}
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
});

export default BottomSheet;
