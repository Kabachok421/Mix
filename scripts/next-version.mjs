// Номер следующей версии по уже вышедшим релизам: считаются только удачные, то есть реально опубликованные.
// Упавшие сборки релиз не создают, поэтому номер не тратят.
// Порядок: 1.0, 1.1, ... 1.9, 2.0, 2.1 ... Внутри версия хранится как 1.1.0 (так нужно Windows и GitHub).
//
// Запуск: список тегов релизов подаётся построчно на вход, результат выводится строками ключ=значение.

import { pathToFileURL } from 'node:url';

const TAG = /^v?(\d+)\.(\d+)(?:\.(\d+))?$/;
const isGreater = (a, b) => (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0;

export function nextVersion(tags) {
  let best = null;
  for (const t of tags) {
    const m = TAG.exec(String(t).trim());
    if (!m) continue; // посторонние теги пропускаем
    const v = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
    if (!best || isGreater(v, best)) best = v;
  }
  let major = 1;
  let minor = 0;
  if (best) {
    major = best[0];
    minor = best[1] + 1;
    if (minor > 9) {
      major += 1;
      minor = 0;
    }
  }
  return {
    version: `${major}.${minor}.0`, // для Windows, тега релиза и сравнения версий
    display: `${major}.${minor}`, // то, что видит пользователь и что стоит в имени APK
    code: major * 100 + minor, // versionCode Android: всегда растёт
  };
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isCli) {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => (input += c));
  process.stdin.on('end', () => {
    const r = nextVersion(input.split(/\r?\n/).filter(Boolean));
    console.log(`version=${r.version}`);
    console.log(`display=${r.display}`);
    console.log(`code=${r.code}`);
  });
}
