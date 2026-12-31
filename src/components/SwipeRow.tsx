import React, { useRef } from 'react';
import { motion, useMotionValue, useMotionValueEvent, useTransform, animate } from 'motion/react';
import { ActiveMark, ArchiveBox } from './ListIcons';

const MAX = 72; // дальше чат не уезжает
const THRESHOLD = 56; // с этого места действие сработает

// Свайп влево по чату: в архив или обратно
export function SwipeRow({ archived, active, onSwipe, onContextMenu, children }: {
  archived: boolean;
  active: boolean;
  onSwipe: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
  children: React.ReactNode;
  key?: string;
}) {
  const x = useMotionValue(0);
  const scale = useTransform(x, [-MAX, -20, 0], [1, 0.6, 0.4]);
  const lid = useTransform(x, [-THRESHOLD, -20], [-3, 0]);
  const arrow = useTransform(x, [-THRESHOLD, -10], archived ? [-5, 0] : [0, -8]);
  const bounce = useMotionValue(0);
  const ready = useRef(false);
  const moved = useRef(false);

  // Дотянули до порога: значок подпрыгивает
  useMotionValueEvent(x, 'change', (v) => {
    const now = v <= -THRESHOLD;
    if (now && !ready.current) {
      void animate(bounce, [0, -7, 2, 0], { duration: 0.4 });
      navigator.vibrate?.(15);
    }
    ready.current = now;
  });

  return (
    <motion.div layout="position" className="relative shrink-0 overflow-hidden" onContextMenu={onContextMenu}>
      <div aria-label={archived ? 'Вернуть из архива' : 'В архив'} className="absolute inset-y-0 right-0 flex items-center justify-center bg-gradient-to-br from-indigo-500 to-sky-500 text-white" style={{ width: MAX }}>
        <motion.span style={{ scale, y: bounce }}>
          <ArchiveBox lid={lid} arrow={arrow} out={archived} />
        </motion.span>
      </div>
      <motion.div
        className="relative bg-white dark:bg-[#111111]"
        style={{ x, touchAction: 'pan-y' }}
        drag="x"
        dragDirectionLock
        dragConstraints={{ left: -MAX, right: 0 }}
        dragElastic={0}
        dragMomentum={false}
        dragSnapToOrigin
        onPointerDown={() => (moved.current = false)}
        onDragStart={() => (moved.current = true)}
        onDragEnd={(_, info) => info.offset.x <= -THRESHOLD && onSwipe()} // x к этому моменту уже возвращается на место
        onClickCapture={(e) => moved.current && e.stopPropagation()} // после свайпа чат не открывается
      >
        {active && <ActiveMark />}
        <div className="relative">{children}</div>
      </motion.div>
    </motion.div>
  );
}
