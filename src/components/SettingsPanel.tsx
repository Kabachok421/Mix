import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, ChevronLeft, ChevronRight, User as UserIcon, Palette, Bell, RefreshCw, Shield, Sun, Moon, Monitor } from 'lucide-react';
import SetupProfile from './SetupProfile';
import AdminPanel from './AdminPanel';
import { NotificationSettings } from './NotificationSettings';
import { AppearanceSettings } from './AppearanceSettings';
import { UpdateSettings } from './UpdateSettings';
import { BannerSettings } from './BannerSettings';
import { AppSettings } from './AppSettings';
import { useAuth } from '../hooks/useAuth';
import { Avatar } from './Avatar';
import { isAndroidApp } from '../lib/platform';
import { App as CapApp } from '@capacitor/app';
import { isSnowSeason, useSnowEnabled } from '../lib/snowSetting';
import { deleteAccount } from '../services/deleteAccount';
import { useUpdater } from '../hooks/useUpdater';
import { cn } from '../lib/utils';

type TabId = 'profile' | 'appearance' | 'notifications' | 'updates' | 'app' | 'admin';
type ThemeId = 'light' | 'dark' | 'ocean';

interface SettingsPanelProps {
  theme: string;
  setTheme: (t: ThemeId) => void;
  isAdmin: boolean;
  onClose: () => void;
  onOpenChangelog: () => void;
  initialTab?: 'profile' | 'appearance' | 'notifications';
}

// Направление смены раздела задаёт, с какой стороны выезжает новое содержимое
const contentVariants = {
  enter: (dir: number) => ({ opacity: 0, x: dir * 28, scale: 0.985 }),
  center: { opacity: 1, x: 0, scale: 1 },
  exit: (dir: number) => ({ opacity: 0, x: dir * -28, scale: 0.985 }),
};

const THEMES: { id: ThemeId; label: string }[] = [
  { id: 'light', label: 'Светлая' },
  { id: 'dark', label: 'Тёмная' },
  { id: 'ocean', label: 'Ocean' },
];

// Телефон (приложение, браузер на Android или просто узкий экран): разделы списком сверху вниз, как в Telegram
const isPhone = () => /Android|iPhone/i.test(navigator.userAgent) || window.matchMedia('(max-width: 767px)').matches;

export default function SettingsPanel({ theme, setTheme, isAdmin, onClose, onOpenChangelog, initialTab }: SettingsPanelProps) {
  const updater = useUpdater();
  // В приложении: номер установленной версии. В браузере номера нет, остаётся только «Что нового».
  const versionLabel = updater.supported && updater.state?.currentVersion ? `Mix ${updater.state.currentVersion}` : 'Что нового';
  const [tab, setTab] = useState<TabId>(initialTab ?? 'profile');
  const [dir, setDir] = useState(1);
  const scrollRef = useRef<HTMLDivElement>(null);
  const { profile } = useAuth();
  const [snow, setSnow] = useSnowEnabled();
  const [phone] = useState(isPhone);
  // На телефоне сначала показываем список разделов
  const [inList, setInList] = useState(() => isPhone() && (!initialTab || initialTab === 'profile'));
  const showList = phone && inList;

  // Системная кнопка «Назад»: из раздела в список, из списка закрыть настройки
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!isAndroidApp()) return;
    const listener = CapApp.addListener('backButton', () => {
      if (inList) closeRef.current();
      else setInList(true);
    });
    return () => void listener.then((h) => h.remove());
  }, [inList]);

  const tabs: { id: TabId; label: string; icon: React.ElementType }[] = [
    { id: 'profile', label: 'Профиль', icon: UserIcon },
    { id: 'appearance', label: 'Внешний вид', icon: Palette },
    { id: 'notifications', label: 'Уведомления', icon: Bell },
    { id: 'updates', label: 'Обновления', icon: RefreshCw },
    ...(typeof window !== 'undefined' && window.mixApp ? [{ id: 'app' as TabId, label: 'Приложение', icon: Monitor }] : []),
    ...(isAdmin ? [{ id: 'admin' as TabId, label: 'Админ-панель', icon: Shield }] : []),
  ];

  const selectTab = (id: TabId) => {
    if (id === tab) return;
    const from = tabs.findIndex((t) => t.id === tab);
    const to = tabs.findIndex((t) => t.id === id);
    setDir(to > from ? 1 : -1);
    setTab(id);
  };

  // Новый раздел всегда открывается с начала
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [tab]);

  const phase = updater.state?.phase;
  const updateBadge = phase === 'available' || phase === 'downloaded';

  const current = tabs.find((t) => t.id === tab);

  return (
    <div className={cn('flex flex-col', phone ? 'h-[100dvh] md:h-[88vh]' : 'h-[min(680px,88vh)]')}>
      <div className={cn('border-b border-black/5 dark:border-white/10 flex items-center gap-2 shrink-0', phone ? 'px-3 py-3' : 'px-6 py-5')}>
        {phone && !showList && (
          <button type="button" onClick={() => setInList(true)} aria-label="Назад" className="p-2 rounded-full active:bg-black/5 dark:active:bg-white/10 dark:text-white">
            <ChevronLeft className="w-6 h-6" />
          </button>
        )}
        <h3 className={cn('text-xl font-serif dark:text-white flex-1 truncate', phone && showList && 'pl-3')}>
          {phone && !showList ? current?.label : 'Настройки'}
        </h3>
        <button
          onClick={onClose}
          aria-label="Закрыть"
          className="p-2 hover:bg-black/5 dark:hover:bg-white/10 rounded-full text-gray-400"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {showList ? (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
          <button
            type="button"
            onClick={() => { setTab('profile'); setInList(false); }}
            className="w-full flex items-center gap-4 p-3 rounded-2xl text-left active:bg-black/5 dark:active:bg-white/10"
          >
            <Avatar src={profile?.photoURL} alt={profile?.displayName || profile?.username} className="w-14 h-14" />
            <span className="min-w-0 flex-1">
              <span className="block text-base font-medium truncate dark:text-white">{profile?.displayName || profile?.username}</span>
              <span className="block text-sm text-gray-500 dark:text-gray-400 truncate">{profile?.username && `@${profile.username}`}</span>
            </span>
            <ChevronRight className="w-5 h-5 text-gray-400 shrink-0" />
          </button>
          <nav className="rounded-2xl bg-black/[0.04] dark:bg-white/[0.06] divide-y divide-black/5 dark:divide-white/5 overflow-hidden">
            {tabs.map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => { setTab(t.id); setInList(false); }}
                  className="w-full flex items-center gap-4 px-4 py-4 text-left active:bg-black/5 dark:active:bg-white/10"
                >
                  <Icon className="w-5 h-5 shrink-0" style={{ color: 'var(--mix-accent)' }} />
                  <span className="flex-1 text-[15px] dark:text-white">{t.label}</span>
                  {t.id === 'updates' && updateBadge && <span className="w-2 h-2 rounded-full bg-blue-500" aria-label="Есть обновление" />}
                  <ChevronRight className="w-4 h-4 text-gray-400 shrink-0" />
                </button>
              );
            })}
          </nav>
          <button type="button" onClick={onOpenChangelog} className="w-full py-3 text-xs text-gray-500 dark:text-gray-400">
            {versionLabel}
          </button>
        </div>
      ) : (
      <div className="flex flex-col md:flex-row flex-1 min-h-0">
        {/* Навигация на компьютере: колонкой слева */}
        {!phone && (
        <nav className="shrink-0 flex md:flex-col gap-1 overflow-x-auto md:overflow-visible px-4 py-3 md:p-4 md:w-56 border-b md:border-b-0 md:border-r border-black/5 dark:border-white/10">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = t.id === tab;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => selectTab(t.id)}
                className={cn(
                  'relative shrink-0 flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-sm font-medium whitespace-nowrap transition-colors',
                  active ? 'text-gray-900 dark:text-white' : 'text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'
                )}
              >
                {active && (
                  <motion.span
                    layoutId="settings-tab-pill"
                    className="absolute inset-0 rounded-xl bg-black/[0.06] dark:bg-white/10 ring-1 ring-black/5 dark:ring-white/10"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                  />
                )}
                <motion.span
                  className="relative z-10 flex"
                  animate={{ scale: active ? 1.12 : 1, rotate: active ? -6 : 0 }}
                  transition={{ type: 'spring', stiffness: 400, damping: 18 }}
                >
                  <Icon className="w-4 h-4" />
                </motion.span>
                <span className="relative z-10">{t.label}</span>
                {t.id === 'updates' && updateBadge && (
                  <span className="relative z-10 w-2 h-2 rounded-full bg-blue-500 ml-auto" aria-label="Есть обновление" />
                )}
              </button>
            );
          })}

          <button
            type="button"
            onClick={onOpenChangelog}
            title="Нажмите, чтобы посмотреть историю обновлений"
            className="hidden md:block mt-auto pt-6 text-[10px] text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 uppercase tracking-widest text-left transition-colors px-3.5"
          >
            {versionLabel}
          </button>
        </nav>
        )}

        {/* Содержимое раздела */}
        <div ref={scrollRef} className="flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden p-6">
          <AnimatePresence mode="wait" initial={false} custom={dir}>
            <motion.div
              key={tab}
              custom={dir}
              variants={contentVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            >
              {tab === 'profile' && (
                <>
                  <h4 className="text-sm font-medium mb-6 dark:text-white">Редактировать профиль</h4>
                  <div className="max-w-md space-y-6">
                    <BannerSettings />
                    <SetupProfile onComplete={onClose} fullPage={false} />
                  </div>
                  <button
                    type="button"
                    className="mt-6 w-full py-3 rounded-2xl text-sm font-medium text-red-500 border border-red-500/30"
                    onClick={() => {
                      if (prompt('Аккаунт будет удалён навсегда. Впишите УДАЛИТЬ для подтверждения') !== 'УДАЛИТЬ') return;
                      deleteAccount().catch((e) => alert(e.message));
                    }}
                  >
                    Удалить аккаунт
                  </button>
                </>
              )}

              {tab === 'appearance' && (
                <div className="space-y-8 max-w-md">
                  <div className="space-y-4">
                    <h4 className="text-sm font-medium dark:text-white">Тема оформления</h4>
                    <div className="grid grid-cols-3 gap-3">
                      {THEMES.map((th) => (
                        <button
                          key={th.id}
                          type="button"
                          onClick={() => setTheme(th.id)}
                          className={cn(
                            'flex flex-col items-center justify-center gap-2 p-3 rounded-2xl border transition-all text-center',
                            theme === th.id
                              ? th.id === 'light'
                                ? 'border-[#5A5A40] bg-gray-50'
                                : th.id === 'dark'
                                  ? 'border-gray-400 bg-gray-800 text-white'
                                  : 'border-cyan-400 bg-[#041f2e] text-white shadow-[0_0_10px_rgba(0,255,255,0.2)]'
                              : 'border-gray-200 dark:border-[#333] hover:bg-gray-100 dark:hover:bg-[#1a1a1a]'
                          )}
                        >
                          {th.id === 'light' && <Sun className="w-5 h-5 text-orange-500" />}
                          {th.id === 'dark' && <Moon className="w-5 h-5 text-blue-400" />}
                          {th.id === 'ocean' && (
                            <div className="w-5 h-5 rounded-full bg-gradient-to-br from-cyan-400 to-blue-600 shadow-[0_0_8px_rgba(0,255,255,0.5)]" />
                          )}
                          <span className="text-xs md:text-sm font-medium dark:text-gray-300">{th.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  {isSnowSeason() && (
                    <label className="flex items-center justify-between gap-3 p-3 rounded-2xl border border-gray-200 dark:border-[#333] cursor-pointer">
                      <span className="text-sm font-medium dark:text-white">Новогодний снег</span>
                      <input type="checkbox" className="sr-only peer" checked={snow} onChange={(e) => setSnow(e.target.checked)} />
                      <span
                        aria-hidden
                        className={cn(
                          'relative h-6 w-11 shrink-0 rounded-full transition-colors after:absolute after:top-0.5 after:left-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow-md after:transition-transform',
                          snow ? 'bg-[#5A5A40] dark:bg-[#A0A080] after:translate-x-5' : 'bg-gray-300 dark:bg-gray-700'
                        )}
                      />
                    </label>
                  )}
                  <AppearanceSettings />
                </div>
              )}

              {tab === 'notifications' && (
                <div className="max-w-md">
                  <NotificationSettings />
                </div>
              )}

              {tab === 'updates' && (
                <UpdateSettings updater={updater} onOpenChangelog={onOpenChangelog} />
              )}

              {tab === 'app' && <AppSettings />}

              {tab === 'admin' && isAdmin && <AdminPanel />}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
      )}

      {/* В узком окне на компьютере версия внизу */}
      {!phone && (
      <div className="md:hidden px-6 pb-4 pt-2 border-t border-black/5 dark:border-white/10 shrink-0">
        <button
          type="button"
          onClick={onOpenChangelog}
          className="text-[10px] text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 uppercase tracking-widest w-full text-center"
        >
          {versionLabel}
        </button>
      </div>
      )}
    </div>
  );
}
