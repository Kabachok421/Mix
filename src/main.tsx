import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { AuthProvider } from './hooks/useAuth';
import { ThemeProvider } from './hooks/useTheme';
import { isAndroidApp } from './lib/platform';
import { installAndroidUpdater } from './services/androidUpdater';

// Служебный скрипт сайта (установка как приложение, уведомления на Android). В приложении Windows он не нужен.
if ('serviceWorker' in navigator && !(window as any).mixApp && !isAndroidApp() && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch((e) => console.warn('Service worker не запущен:', e));
  });
}

// Приложение Android: проверка и установка обновлений с GitHub (до отрисовки, чтобы экран «Обновления» сразу её видел)
installAndroidUpdater();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <AuthProvider>
        <App />
      </AuthProvider>
    </ThemeProvider>
  </StrictMode>,
);
