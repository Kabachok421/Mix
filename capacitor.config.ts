import type { CapacitorConfig } from '@capacitor/cli';

// Приложение Mix для Android: весь мессенджер лежит внутри APK, сайт не нужен.
const config: CapacitorConfig = {
  appId: 'com.m3lts.mix',
  appName: 'Mix',
  webDir: 'dist',
  server: {
    androidScheme: 'https', // адрес внутри приложения https://localhost: он есть в разрешённых доменах Firebase по умолчанию
  },
  android: {
    adjustMarginsForEdgeToEdge: 'auto', // содержимое не заезжает под строку состояния и навигацию на Android 15+
  },
  plugins: {
    FirebaseAuthentication: {
      skipNativeAuth: true, // вход в Google делает приложение, а в Firebase входим обычным веб-способом
      providers: ['google.com'],
    },
  },
};

export default config;
