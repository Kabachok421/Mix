// Донастройка проекта Android, который создаёт `npx cap add android`: вход через Google, разрешения, иконка, версия.
// Запускается в сборке на GitHub (см. .github/workflows/release.yml). Если что-то в шаблоне изменилось, скрипт останавливается
// с понятным сообщением, а не собирает приложение наполовину.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const androidDir = process.env.ANDROID_DIR || path.resolve(here, '..', 'android');
const appDir = path.join(androidDir, 'app');
const mainDir = path.join(appDir, 'src', 'main');

const fail = (msg) => {
  console.error('ОШИБКА настройки Android: ' + msg);
  process.exit(1);
};
const read = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : fail(`нет файла ${path.relative(androidDir, p)}`));
const write = (p, s) => fs.writeFileSync(p, s, 'utf8');

// 1. google-services.json (нужен для входа через Google): берём из секрета GitHub
const gs = process.env.GOOGLE_SERVICES_JSON;
if (!gs || !gs.trim()) fail('не задан секрет GOOGLE_SERVICES_JSON (файл google-services.json из Firebase)');
try {
  const j = JSON.parse(gs);
  if (!j.client || !j.client.length) throw new Error('в файле нет приложений');
  const hasAndroidOauth = JSON.stringify(j).includes('"client_type": 1') || JSON.stringify(j).includes('"client_type":1');
  if (!hasAndroidOauth) console.warn('ВНИМАНИЕ: в google-services.json нет Android-ключа (client_type 1). Добавьте SHA-1 в настройках Android-приложения в Firebase и скачайте файл заново, иначе вход через Google не заработает.');
} catch (e) {
  fail('google-services.json повреждён: ' + e.message);
}
write(path.join(appDir, 'google-services.json'), gs);

// 2. variables.gradle: подключаем вход через Google в плагине
const varsPath = path.join(androidDir, 'variables.gradle');
let vars = read(varsPath);
if (!/rgcfaIncludeGoogle\s*=/.test(vars)) {
  if (!/ext\s*\{/.test(vars)) fail('в variables.gradle нет блока ext');
  vars = vars.replace(/ext\s*\{/, 'ext {\n    rgcfaIncludeGoogle = true');
}
write(varsPath, vars);

// 3. AndroidManifest.xml: микрофон и камера для голосовых и звонков, уведомления, работа клавиатуры
const manPath = path.join(mainDir, 'AndroidManifest.xml');
let man = read(manPath);
const perms = [
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.CAMERA',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.FOREGROUND_SERVICE', // работа в фоне
  'android.permission.FOREGROUND_SERVICE_SPECIAL_USE',
  'android.permission.FOREGROUND_SERVICE_MICROPHONE',
  'android.permission.VIBRATE', // попадание снежка
  'android.permission.REQUEST_INSTALL_PACKAGES', // установка скачанных обновлений приложения
];
const add = perms.filter((p) => !man.includes(`"${p}"`)).map((p) => `    <uses-permission android:name="${p}" />`);
// Android 10 и старше: запись скачанных файлов в «Документы»
if (!man.includes('"android.permission.WRITE_EXTERNAL_STORAGE"')) {
  add.push('    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="29" />');
}
if (!man.includes('"android.permission.READ_EXTERNAL_STORAGE"')) {
  add.push('    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />');
}
if (!/android:requestLegacyExternalStorage=/.test(man)) {
  man = man.replace(/<application\b/, '<application\n        android:requestLegacyExternalStorage="true"');
}
const features = ['android.hardware.camera', 'android.hardware.microphone']
  .filter((f) => !man.includes(`"${f}"`))
  .map((f) => `    <uses-feature android:name="${f}" android:required="false" />`);
if (add.length || features.length) {
  if (!man.includes('</manifest>')) fail('в AndroidManifest.xml нет </manifest>');
  man = man.replace('</manifest>', [...add, ...features].join('\n') + '\n</manifest>');
}
if (!/android:windowSoftInputMode=/.test(man)) {
  if (!/<activity\b/.test(man)) fail('в AndroidManifest.xml нет <activity>');
  man = man.replace(/<activity\b/, '<activity\n            android:windowSoftInputMode="adjustResize"');
}
if (!man.includes('.MixService')) {
  if (!man.includes('</application>')) fail('в AndroidManifest.xml нет </application>');
  man = man.replace(
    '</application>',
    `    <service android:name=".MixService" android:exported="false" android:foregroundServiceType="specialUse|microphone">
            <property android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE" android:value="Receiving messages and files without a push server" />
        </service>
    </application>`
  );
}
if (!man.includes('.MixPushService')) {
  man = man.replace(
    '</application>',
    `    <service android:name=".MixPushService" android:exported="false">
            <intent-filter>
                <action android:name="com.google.firebase.MESSAGING_EVENT" />
            </intent-filter>
        </service>
    </application>`
  );
}
write(manPath, man);

// «Поделиться в Mix» и вход по отпечатку
let shareMan = read(manPath);
if (!shareMan.includes('android.intent.action.SEND')) {
  if (!shareMan.includes('</activity>')) fail('в AndroidManifest.xml нет </activity>');
  write(manPath, shareMan.replace('</activity>', `    <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <action android:name="android.intent.action.SEND_MULTIPLE" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="*/*" />
            </intent-filter>
        </activity>`));
}
const bioGradle = path.join(appDir, 'build.gradle');
const bio = read(bioGradle);
if (!bio.includes('androidx.biometric')) {
  write(bioGradle, bio.replace(/^dependencies\s*\{/m, "dependencies {\n    implementation 'androidx.biometric:biometric:1.1.0'"));
}

// Приём push-уведомлений (Firebase Cloud Messaging)
const appGradle = path.join(appDir, 'build.gradle');
let gradle = read(appGradle);
if (!gradle.includes('firebase-messaging')) {
  if (!/^dependencies\s*\{/m.test(gradle)) fail('в app/build.gradle нет блока dependencies');
  gradle = gradle.replace(
    /^dependencies\s*\{/m,
    "dependencies {\n    implementation platform('com.google.firebase:firebase-bom:33.7.0')\n    implementation 'com.google.firebase:firebase-messaging'"
  );
  write(appGradle, gradle);
}

// 4. Версия приложения
gradle = read(appGradle);
const versionName = process.env.VERSION_NAME || '1.0.0';
const versionCode = process.env.VERSION_CODE || '1';
if (!/versionCode\s+\d+/.test(gradle) || !/versionName\s+"[^"]*"/.test(gradle)) fail('в app/build.gradle не нашлись versionCode и versionName');
gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`).replace(/versionName\s+"[^"]*"/, `versionName "${versionName}"`);
write(appGradle, gradle);

// 5. Иконка: убираем стандартные и кладём свои
const resDir = path.join(mainDir, 'res');
for (const d of fs.readdirSync(resDir)) {
  if (!d.startsWith('mipmap')) continue;
  for (const f of fs.readdirSync(path.join(resDir, d))) {
    if (/^ic_launcher/.test(f)) fs.rmSync(path.join(resDir, d, f));
  }
}
const ownRes = path.join(here, 'res');
const copyDir = (from, to) => {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, e.name);
    const dst = path.join(to, e.name);
    if (e.isDirectory()) copyDir(src, dst);
    else fs.copyFileSync(src, dst);
  }
};
copyDir(ownRes, resDir);

// 6. Установка обновлений: маленький плагин ApkInstaller, регистрация в MainActivity и доступ к папке кэша для установщика
const javaRoot = path.join(mainDir, 'java');
const findFile = (dir, name) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      const r = findFile(full, name);
      if (r) return r;
    } else if (e.name === name) return full;
  }
  return null;
};
const mainActivity = fs.existsSync(javaRoot) ? findFile(javaRoot, 'MainActivity.java') : null;
if (!mainActivity) fail('в проекте не нашёлся MainActivity.java');
const pkg = /package\s+([\w.]+)\s*;/.exec(read(mainActivity));
if (!pkg) fail('в MainActivity.java не нашлась строка package');
const javaDir = path.dirname(mainActivity);
for (const name of ['ApkInstallerPlugin.java', 'MixNativePlugin.java', 'MixService.java', 'MixPushService.java']) {
  write(path.join(javaDir, name), read(path.join(here, name)).replace(/__PACKAGE__/g, pkg[1]));
}
write(
  mainActivity,
  `package ${pkg[1]};

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ApkInstallerPlugin.class);
        registerPlugin(MixNativePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
`
);
const xmlDir = path.join(resDir, 'xml');
fs.mkdirSync(xmlDir, { recursive: true });
const fpPath = path.join(xmlDir, 'file_paths.xml');
let fp = fs.existsSync(fpPath) ? read(fpPath) : '<?xml version="1.0" encoding="utf-8"?>\n<paths xmlns:android="http://schemas.android.com/apk/res/android">\n</paths>\n';
if (!/<cache-path\b/.test(fp)) {
  if (!fp.includes('</paths>')) fail('в file_paths.xml нет </paths>');
  fp = fp.replace('</paths>', '    <cache-path name="mix_cache" path="." />\n</paths>');
}
write(fpPath, fp);

console.log(`Android настроен: версия ${versionName} (${versionCode}), разрешения, иконка, вход через Google.`);
