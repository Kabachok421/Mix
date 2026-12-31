import React from 'react';
import { motion, type MotionValue } from 'motion/react';

const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

// Коробка архива: крышка приподнимается, стрелка падает внутрь (или вылетает при возврате).
// progress 0…1 ведёт анимацию за пальцем
export function ArchiveBox({ lid, arrow, out = false }: { lid?: MotionValue<number>; arrow?: MotionValue<number>; out?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="w-6 h-6 overflow-visible" aria-hidden>
      <path d="M5 10v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8" {...line} />
      <motion.rect x="3" y="6" width="18" height="4" rx="1.5" style={{ y: lid }} {...line} />
      <motion.path d={out ? 'M12 17v-5m-2.5 2.5L12 12l2.5 2.5' : 'M12 12v5m-2.5-2.5L12 17l2.5-2.5'} style={{ y: arrow }} {...line} />
    </svg>
  );
}

export function Bookmark() {
  return (
    <svg viewBox="0 0 24 24" className="w-6 h-6" aria-hidden>
      <path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z" {...line} />
      <path d="M12 7.2l.9 1.8 2 .3-1.45 1.4.35 2L12 11.75l-1.8.95.35-2L9.1 9.3l2-.3z" fill="currentColor" />
    </svg>
  );
}

// Строка списка с круглым значком. Значок «подпрыгивает» при каждом переходе (меняется play)
export function IconRow({ icon, color, label, note, active, play, onClick }: {
  icon: React.ReactNode;
  color: string;
  label: string;
  note?: React.ReactNode;
  active?: boolean;
  play: number;
  onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick} className="relative shrink-0 w-full flex items-center gap-4 px-4 py-2.5 text-left hover:bg-black/[0.03] dark:hover:bg-white/[0.04]">
      {active && <ActiveMark />}
      <motion.span
        key={play}
        initial={play ? { scale: 0.5, rotate: -25 } : false}
        animate={{ scale: 1, rotate: 0 }}
        transition={{ type: 'spring', stiffness: 420, damping: 12 }}
        className={`relative w-12 h-12 rounded-full flex items-center justify-center text-white shrink-0 ${color}`}
      >
        {icon}
        {play > 0 && (
          <motion.span aria-hidden initial={{ scale: 1, opacity: 0.7 }} animate={{ scale: 1.8, opacity: 0 }} transition={{ duration: 0.6 }} className={`absolute inset-0 rounded-full ${color}`} />
        )}
      </motion.span>
      <span className="relative flex-1 text-sm font-medium text-[#1a1a1a] dark:text-white">{label}</span>
      {note !== undefined && <span className="relative text-xs text-gray-400">{note}</span>}
    </button>
  );
}

// Подсветка выбранного чата: переезжает от строки к строке
export function ActiveMark() {
  return (
    <motion.span
      layoutId="chat-active"
      transition={{ type: 'spring', stiffness: 500, damping: 38 }}
      className="absolute inset-x-2 inset-y-1 rounded-2xl bg-black/[0.06] dark:bg-white/[0.09] pointer-events-none"
    >
      <span className="absolute left-0 top-3 bottom-3 w-1 rounded-full" style={{ background: 'var(--mix-accent)' }} />
    </motion.span>
  );
}
