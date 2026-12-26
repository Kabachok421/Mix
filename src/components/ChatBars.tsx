import React, { useState } from 'react';
import { Copy, List, Pin as PinIcon, Trash2, X } from 'lucide-react';
import type { Pin } from '../services/chatExtras';

const panel = 'rounded-[20px] border border-black/5 dark:border-white/10 bg-white/90 dark:bg-[#141414]/90 backdrop-blur-xl shadow-md';
const iconButton = 'p-2 rounded-full shrink-0 text-gray-500 dark:text-gray-400 hover:bg-black/5 dark:hover:bg-white/10';

// Полоса закреплённых, как в Telegram: нажатие ведёт к сообщению и переключает на предыдущее
export function PinnedBar({ pins, onJump, onUnpin }: { pins: Pin[]; onJump: (id: string) => void; onUnpin: (id: string) => void }) {
  const [step, setStep] = useState(0); // 0 — самое новое
  const [open, setOpen] = useState(false);
  if (!pins.length) return null;
  const index = pins.length - 1 - (step % pins.length);
  const pin = pins[index];
  return (
    <div className={`absolute top-[84px] left-3 right-3 z-20 ${panel}`}>
      <div className="flex items-center gap-2 pl-3 pr-1 py-1">
        <span aria-hidden className="flex flex-col gap-0.5 h-9 w-[3px] shrink-0">
          {pins.slice(0, 8).map((p, i) => (
            <span key={p.id} className="flex-1 rounded-full" style={{ background: 'var(--mix-accent)', opacity: i === Math.min(index, 7) ? 1 : 0.3 }} />
          ))}
        </span>
        <button type="button" className="flex-1 min-w-0 text-left" onClick={() => { onJump(pin.id); setStep(step + 1); }}>
          <span className="block text-xs font-semibold truncate" style={{ color: 'var(--mix-accent)' }}>
            Закреплённое{pins.length > 1 ? ` ${index + 1} из ${pins.length}` : ''} · {pin.senderName}
          </span>
          <span className="block text-xs truncate text-gray-600 dark:text-gray-300">{pin.text}</span>
        </button>
        {pins.length > 1 ? (
          <button type="button" className={iconButton} aria-label="Все закреплённые" onClick={() => setOpen(!open)}>
            <List className="w-4 h-4" />
          </button>
        ) : (
          <button type="button" className={iconButton} aria-label="Открепить" onClick={() => onUnpin(pin.id)}>
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
      {open && pins.length > 1 && (
        <ul className="max-h-60 overflow-y-auto border-t border-black/5 dark:border-white/10">
          {pins.map((p) => (
            <li key={p.id} className="flex items-center gap-2 pl-3 pr-1 py-1">
              <button type="button" className="flex-1 min-w-0 text-left" onClick={() => { setOpen(false); onJump(p.id); }}>
                <span className="block text-xs font-semibold truncate dark:text-white">{p.senderName}</span>
                <span className="block text-xs truncate text-gray-500 dark:text-gray-400">{p.text}</span>
              </button>
              <button type="button" className={iconButton} aria-label="Открепить" onClick={() => onUnpin(p.id)}>
                <PinIcon className="w-4 h-4 rotate-45" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Панель выбранных сообщений поверх шапки чата
export function SelectionBar({ count, allMine, onCancel, onCopy, onDelete }: {
  count: number;
  allMine: boolean;
  onCancel: () => void;
  onCopy: () => void;
  onDelete: (forEveryone: boolean) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const action = 'w-full px-4 py-3 text-left text-sm text-red-500 hover:bg-red-500/10';
  return (
    <div className={`absolute top-3 left-3 right-3 z-30 ${panel}`}>
      <div className="flex items-center gap-2 px-2 py-3">
        <button type="button" className={iconButton} aria-label="Отменить выбор" onClick={onCancel}>
          <X className="w-5 h-5" />
        </button>
        <span className="flex-1 font-medium dark:text-white">Выбрано: {count}</span>
        <button type="button" className={iconButton} aria-label="Копировать" disabled={!count} onClick={onCopy}>
          <Copy className="w-5 h-5" />
        </button>
        <button type="button" className={iconButton} aria-label="Удалить" disabled={!count} onClick={() => setConfirm(!confirm)}>
          <Trash2 className="w-5 h-5" />
        </button>
      </div>
      {confirm && count > 0 && (
        <div className="border-t border-black/5 dark:border-white/10">
          <button type="button" className={action} onClick={() => onDelete(false)}>Удалить только у меня</button>
          {allMine && <button type="button" className={action} onClick={() => onDelete(true)}>Удалить у всех</button>}
        </div>
      )}
    </div>
  );
}
