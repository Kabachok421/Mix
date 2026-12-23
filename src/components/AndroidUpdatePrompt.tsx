import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Download, Loader2, RotateCw, Smartphone } from 'lucide-react';
import { useUpdater } from '../hooks/useUpdater';
import { isAndroidApp } from '../lib/platform';
import { formatBytes } from '../lib/fileUtils';

const primary =
  'px-4 py-2 rounded-xl text-sm font-medium text-white bg-gradient-to-br from-indigo-500 to-purple-500 hover:brightness-110 flex items-center gap-2';

// Предложение обновиться в приложении для Android. После «Обновить» новая версия скачивается и сразу открывается установка.
// «Позже» прячет предложение до следующей версии или перезапуска.
export function AndroidUpdatePrompt() {
  const updater = useUpdater();
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  const s = updater.state;

  const relevant =
    isAndroidApp() && !!s && (s.phase === 'available' || s.phase === 'downloading' || s.phase === 'downloaded' || (s.phase === 'error' && !!s.version));
  const visible = relevant && dismissedVersion !== s!.version;

  return (
    <AnimatePresence>
      {visible && s && (
        <motion.div
          initial={{ opacity: 0, y: 40 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 40 }}
          transition={{ type: 'spring', stiffness: 380, damping: 32 }}
          className="fixed left-3 right-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-[260] mx-auto max-w-md"
        >
          <div className="glass-panel relative isolate rounded-3xl p-4 text-gray-900 dark:text-gray-100">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-500 flex items-center justify-center shrink-0 text-white">
                <Smartphone className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">
                  {s.phase === 'downloaded' ? `Mix ${s.version} готов к установке` : `Доступно обновление Mix ${s.version}`}
                </p>
                <p className="text-xs opacity-70 mt-0.5">
                  {s.phase === 'available' && 'Новая версия скачается и сразу откроется установка.'}
                  {s.phase === 'downloading' && 'Скачивание. После него откроется установка.'}
                  {s.phase === 'downloaded' && 'Нажмите «Установить», если окно установки не открылось.'}
                  {s.phase === 'error' && 'Скачать не получилось.'}
                </p>
                {s.message && <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">{s.message}</p>}
              </div>
            </div>

            {s.phase === 'downloading' && (
              <div className="mt-3 space-y-1">
                <div className="h-1.5 rounded-full bg-black/10 dark:bg-white/15 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-purple-500 transition-[width] duration-300"
                    style={{ width: `${Math.max(3, s.percent ?? 0)}%` }}
                  />
                </div>
                <p className="text-[11px] opacity-70 tabular-nums flex items-center gap-1.5">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  {s.percent ?? 0}%{s.speed ? ` · ${formatBytes(s.speed)}/с` : ''}
                </p>
              </div>
            )}

            <div className="mt-3 flex gap-2 justify-end">
              {s.phase !== 'downloading' && (
                <button type="button" onClick={() => setDismissedVersion(s.version ?? null)} className="px-4 py-2 rounded-xl text-sm hover:bg-black/5 dark:hover:bg-white/10">
                  Позже
                </button>
              )}
              {(s.phase === 'available' || s.phase === 'error') && (
                <button type="button" onClick={updater.download} className={primary}>
                  <Download className="w-4 h-4" />
                  {s.phase === 'error' ? 'Повторить' : 'Обновить'}
                </button>
              )}
              {s.phase === 'downloaded' && (
                <button type="button" onClick={updater.restart} className={primary}>
                  <RotateCw className="w-4 h-4" />
                  Установить
                </button>
              )}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
