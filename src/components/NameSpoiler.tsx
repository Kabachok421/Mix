import React, { useEffect, useRef } from 'react';
import { cn } from '../lib/utils';

// Облачко мелких частиц цвета текста. Ширина всегда одна: по ней нельзя угадать длину имени.
export function NameSpoiler({ className }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const g = canvas.getContext('2d')!;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dots = Array.from({ length: 170 }, () => ({
      x: Math.random(),
      y: Math.random(),
      vx: (Math.random() - 0.5) * 0.12,
      vy: (Math.random() - 0.5) * 0.5,
      r: 0.5 + Math.random() * 0.7,
      p: Math.random() * Math.PI * 2,
    }));
    let frame = 0;
    let prev = 0;
    const draw = (now: number) => {
      if (!still) frame = requestAnimationFrame(draw);
      if (prev && now - prev < 33) return; // 30 кадров в секунду достаточно
      const dt = prev ? Math.min(0.1, (now - prev) / 1000) : 0;
      prev = now;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const dpr = Math.min(3, devicePixelRatio || 1);
      if (canvas.width !== Math.round(w * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      g.fillStyle = getComputedStyle(canvas).color;
      for (const d of dots) {
        d.x = (d.x + d.vx * dt + 1) % 1;
        d.y = (d.y + d.vy * dt + 1) % 1;
        // К краям частицы тают, поэтому у облачка нет резких границ
        const edge = Math.min(1, d.x * 8, (1 - d.x) * 8, d.y * 4, (1 - d.y) * 4);
        g.globalAlpha = edge * (0.45 + 0.55 * Math.abs(Math.sin(now / 600 + d.p)));
        g.beginPath();
        g.arc(d.x * w, d.y * h, d.r, 0, Math.PI * 2);
        g.fill();
      }
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <span className={cn('inline-block align-middle select-none', className)} title="Имя скрыто" role="img" aria-label="Имя скрыто">
      <canvas ref={ref} className="block w-24 h-[1.15em]" />
    </span>
  );
}
