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
let input = '';
if (isCli) {
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => (input += c));
}

// Выпуск с учётом уже вышедших релизов. Тот же тег или название: тег и название остаются,
// растёт только третье число версии (1.4.0 -> 1.4.1), чтобы приложения увидели обновление.
export function planRelease(releases, reqTag = '', reqTitle = '') {
  const tag = reqTag.trim().replace(/^v/, '');
  if (tag && !/^\d+\.\d+(\.0)?$/.test(tag)) throw new Error('Тег должен быть вида 1.5');
  const fresh = nextVersion(releases.map((r) => r.tag_name));
  const [major, minor] = (tag || fresh.version).split('.').map(Number);
  const wanted = tag ? `v${major}.${minor}.0` : '';
  const old = releases.find((r) => r.tag_name === wanted) || (!tag && reqTitle && releases.find((r) => r.name === reqTitle.trim()));
  const [a, b] = old ? old.tag_name.replace(/^v/, '').split('.').map(Number) : [major, minor];
  const revs = (old?.assets || []).map((n) => /^Mix-(?:Setup-)?\d+\.\d+(?:\.(\d+))?\.(?:exe|apk)$/.exec(n)).filter(Boolean).map((m) => Number(m[1] || 0));
  const rev = old ? Math.max(0, ...revs) + 1 : 0;
  const display = rev ? `${a}.${b}.${rev}` : `${a}.${b}`;
  const higher = releases.some((r) => {
    const m = /^v?(\d+)\.(\d+)/.exec(r.tag_name);
    return !r.prerelease && m && (+m[1] - a || +m[2] - b) > 0;
  });
  return { version: `${a}.${b}.${rev}`, display, code: a * 10000 + b * 100 + rev, tag: old ? old.tag_name : `v${a}.${b}.0`, exists: !!old, title: old ? old.name : reqTitle.trim() || `Mix ${display}`, latest: !higher };
}

if (isCli) {
  process.stdin.on('end', () => {
    const list = input.split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
    for (const [k, v] of Object.entries(planRelease(list, process.env.REQ_TAG, process.env.REQ_TITLE))) console.log(`${k}=${String(v).replace(/[\r\n]/g, ' ')}`);
  });
}
