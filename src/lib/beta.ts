// Бета-версии: выключено — только релиз с пометкой Latest, включено — любой, в том числе Pre-release.
const KEY = 'mix_beta';
export const isBeta = () => localStorage.getItem(KEY) === 'on';
const tellDesktop = () => (window as any).mixUpdater?.setBeta?.(isBeta());
export function setBeta(on: boolean) {
  localStorage.setItem(KEY, on ? 'on' : 'off');
  tellDesktop();
}
tellDesktop();
