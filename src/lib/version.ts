// Версии Mix: 1.0, 1.1, ... 1.9, 2.0, 2.1 и так далее. Внутри (в Windows и GitHub) хранятся как 1.1.0, а показываются как 1.1.
export interface Ver {
  major: number;
  minor: number;
  patch: number;
}

// Понимает 1.2, 1.2.0, v1.2.0 и старые 1.0.35. Всё остальное: null.
export function parseVersion(v: string | null | undefined): Ver | null {
  const m = /^v?(\d+)\.(\d+)(?:\.(\d+))?$/.exec(String(v ?? '').trim());
  return m ? { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3] ?? 0) } : null;
}

export function compareVersions(a: Ver, b: Ver): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}

// Новее ли candidate, чем installed (если что-то не разобралось, считаем, что нет)
export function isNewerVersion(candidate: string, installed: string): boolean {
  const c = parseVersion(candidate);
  const i = parseVersion(installed);
  return !!c && !!i && compareVersions(c, i) > 0;
}

// 1.2.0 -> 1.2, а старые версии вида 1.0.35 остаются как есть
export function formatVersion(v: string | undefined | null): string {
  const p = parseVersion(v);
  if (!p) return v ? String(v) : '';
  return p.patch === 0 ? `${p.major}.${p.minor}` : `${p.major}.${p.minor}.${p.patch}`;
}
