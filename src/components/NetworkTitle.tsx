import React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useConnection, type Connection } from '../hooks/useConnection';

const LABELS: Record<Exclude<Connection, 'online'>, string> = {
  waiting: 'Ожидание сети',
  connecting: 'Соединение',
  updating: 'Обновление',
};

// Вместо обычного заголовка показывает состояние связи. Буквы всплывают по одной, затем по точкам бежит волна.
export function NetworkTitle({ children }: { children: React.ReactNode }) {
  const status = useConnection();
  const still = useReducedMotion();

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.span
        key={status}
        role="status"
        className="block min-w-0"
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -8 }}
        transition={{ duration: 0.18 }}
      >
        {status === 'online' ? (
          children
        ) : (
          <span className="inline-flex whitespace-nowrap" aria-label={LABELS[status]}>
            {[...LABELS[status]].map((ch, i) => (
              <motion.span
                key={i}
                aria-hidden
                className="inline-block whitespace-pre"
                initial={still ? false : { opacity: 0, y: '0.5em', filter: 'blur(4px)' }}
                animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                transition={{ delay: i * 0.035, duration: 0.25 }}
              >
                {ch}
              </motion.span>
            ))}
            {[0, 1, 2].map((i) => (
              <motion.span
                key={`dot${i}`}
                aria-hidden
                className="inline-block"
                animate={still ? undefined : { y: ['0em', '-0.3em', '0em'], opacity: [0.35, 1, 0.35] }}
                transition={{ repeat: Infinity, duration: 0.9, delay: i * 0.15 }}
              >
                .
              </motion.span>
            ))}
          </span>
        )}
      </motion.span>
    </AnimatePresence>
  );
}
