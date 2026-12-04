import { useRef, useState } from 'react';

const CLOSE_PX = 80; // стянул ниже — закрыть
const FLICK_PX = 25; // или быстро смахнул хотя бы на столько
const FLICK_MS = 250;

// Шторка снизу поверх экрана: закрывается только пользователем — тапом по ручке
// или ✕, тапом мимо, свайпом вниз за шапку.
// full — почти на весь экран; header — содержимое, за которое тоже можно тянуть.
export default function BottomSheet({ title, onClose, full = false, header = null, children }) {
  const [dragY, setDragY] = useState(0);
  const start = useRef(null); // { y, at }
  const onTouchEnd = (e) => {
    const s = start.current;
    start.current = null;
    if (!s) return;
    const dy = e.changedTouches[0].clientY - s.y;
    if (dy > CLOSE_PX || (dy > FLICK_PX && Date.now() - s.at < FLICK_MS)) onClose();
    else setDragY(0);
  };
  return (
    <div className="wallet-sheet" onClick={onClose}>
      <div
        className={`wallet-sheet__box${full ? ' wallet-sheet__box--full' : ''}`}
        style={dragY ? { transform: `translateY(${dragY}px)`, transition: 'none' } : undefined}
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
          <button type="button" className="wallet-sheet__handle" aria-label="Закрыть" onClick={onClose} />
          <div className="wallet-sheet__head">
            <span>{title}</span>
            <button type="button" className="wallet-sheet__close" aria-label="Закрыть" onClick={onClose}>✕</button>
          </div>
          {header}
        </div>
        {children}
      </div>
    </div>
  );
}
