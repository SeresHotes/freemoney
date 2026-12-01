import { useRef, useState } from 'react';

// Шторка снизу поверх экрана: закрывается только пользователем — ✕, тапом
// мимо или свайпом вниз за шапку.
export default function BottomSheet({ title, onClose, children }) {
  const [dragY, setDragY] = useState(0);
  const startY = useRef(null);
  return (
    <div className="wallet-sheet" onClick={onClose}>
      <div
        className="wallet-sheet__box"
        style={dragY ? { transform: `translateY(${dragY}px)`, transition: 'none' } : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="wallet-sheet__grab"
          onTouchStart={(e) => { startY.current = e.touches[0].clientY; }}
          onTouchMove={(e) => {
            if (startY.current != null) setDragY(Math.max(0, e.touches[0].clientY - startY.current));
          }}
          onTouchEnd={() => {
            startY.current = null;
            if (dragY > 80) onClose();
            else setDragY(0);
          }}
        >
          <span className="wallet-sheet__handle" />
          <div className="wallet-sheet__head">
            <span>{title}</span>
            <button className="wallet-sheet__close" aria-label="Закрыть" onClick={onClose}>✕</button>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}
