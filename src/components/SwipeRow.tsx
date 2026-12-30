import React, { useRef } from 'react';
import { motion, useMotionValue, useTransform } from 'motion/react';
import { Archive, ArchiveRestore } from 'lucide-react';

const THRESHOLD = 90; // на столько пикселей влево, чтобы действие сработало

// Свайп влево по чату, как в Telegram: в архив или обратно
export function SwipeRow({ archived, onSwipe, onContextMenu, children }: {
  archived: boolean;
  onSwipe: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
  children: React.ReactNode;
  key?: string;
}) {
  const x = useMotionValue(0);
  const opacity = useTransform(x, [-THRESHOLD, -10, 0], [1, 0.3, 0]);
  const moved = useRef(false);
  const Icon = archived ? ArchiveRestore : Archive;
  return (
    <div className="relative shrink-0 overflow-hidden" onContextMenu={onContextMenu}>
      <motion.div style={{ opacity }} className="absolute inset-y-0 right-0 w-full flex items-center justify-end gap-2 pr-4 bg-[#5A5A40] dark:bg-[#3b4059] text-white text-xs pointer-events-none">
        <Icon className="w-5 h-5" />
        {archived ? 'Вернуть' : 'В архив'}
      </motion.div>
      <motion.div
        className="relative bg-white dark:bg-[#111111]"
        style={{ x, touchAction: 'pan-y' }}
        drag="x"
        dragDirectionLock
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={{ left: 0.8, right: 0 }}
        onPointerDown={() => (moved.current = false)}
        onDragStart={() => (moved.current = true)}
        onDragEnd={(_, info) => info.offset.x < -THRESHOLD && onSwipe()}
        onClickCapture={(e) => moved.current && e.stopPropagation()} // после свайпа чат не открывается
      >
        {children}
      </motion.div>
    </div>
  );
}
