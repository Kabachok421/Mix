import { useEffect, useState } from 'react';

// Снег идёт зимой: декабрь и январь. Его можно выключить в «Внешнем виде».
export const isSnowSeason = () => [11, 0].includes(new Date().getMonth());

const KEY = 'mix_snow';
const EVENT = 'mix-snow-change';
const read = () => localStorage.getItem(KEY) !== 'off';

export function useSnowEnabled(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(read);
  useEffect(() => {
    const sync = () => setOn(read());
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, []);
  return [
    on,
    (next) => {
      localStorage.setItem(KEY, next ? 'on' : 'off');
      window.dispatchEvent(new Event(EVENT));
    },
  ];
}
