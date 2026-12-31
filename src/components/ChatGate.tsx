import React, { useEffect, useState } from 'react';
import { ChevronLeft, Fingerprint } from 'lucide-react';
import { motion } from 'motion/react';
import { isSaved } from '../services/features';
import { authenticate, isLocked } from '../lib/chatLock';

// Пока отпечаток не подтверждён, чат вообще не открывается: сообщения не читаются и не отмечаются
export function ChatGate({ chatId, onClose, children }: { chatId: string; onClose: () => void; children: React.ReactNode; key?: string }) {
  const [open, setOpen] = useState(() => !isLocked(chatId));
  const unlock = () => void authenticate().then((ok) => ok && setOpen(true));
  useEffect(() => {
    if (!open) unlock();
    // Свернули приложение: замок закрывается снова
    const relock = () => document.hidden && isLocked(chatId) && setOpen(false);
    document.addEventListener('visibilitychange', relock);
    return () => document.removeEventListener('visibilitychange', relock);
  }, [chatId]);
  if (open && isSaved(chatId)) {
    return (
      <motion.div initial={{ opacity: 0, x: 48, scale: 0.97 }} animate={{ opacity: 1, x: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 320, damping: 30 }} className="flex-1 flex flex-col min-h-0 min-w-0">
        {children}
      </motion.div>
    );
  }
  if (open) return <>{children}</>;
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-4 p-8 text-gray-500 dark:text-gray-400">
      <button type="button" onClick={onClose} className="absolute top-3 left-3 p-2" aria-label="Назад"><ChevronLeft className="w-6 h-6" /></button>
      <Fingerprint className="w-16 h-16" />
      <p className="text-sm">Чат защищён</p>
      <button type="button" onClick={unlock} className="px-6 py-3 rounded-full bg-blue-500 text-white text-sm">Открыть по отпечатку</button>
    </div>
  );
}
