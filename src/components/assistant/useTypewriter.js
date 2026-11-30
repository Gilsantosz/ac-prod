import { useEffect, useRef, useState } from 'react';

const TICK = 30; // ms
const MAX_TICKS = 100; // respostas longas terminam em até ~3 s
// Desligado nos testes automatizados, que ligam explicitamente quando precisam.
export const typingEffect = { enabled: import.meta.env?.MODE !== 'test' };
const canAnimate = () => typingEffect.enabled && typeof window.matchMedia === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)')?.matches;

/** Revela a resposta recém-chegada aos poucos, como texto sendo escrito. */
export function useTypewriter(text, active, onGrow) {
  const full = String(text ?? '');
  const [length, setLength] = useState(() => (active && canAnimate() ? 0 : full.length));
  const grow = useRef(onGrow);
  grow.current = onGrow;
  const done = length >= full.length;
  useEffect(() => {
    if (done) return undefined;
    const step = Math.max(3, Math.ceil(full.length / MAX_TICKS));
    const timer = setInterval(() => setLength((current) => {
      let next = current + step;
      const space = full.indexOf(' ', next); // termina na palavra inteira
      if (space !== -1 && space - next < 20) next = space;
      return Math.min(full.length, next);
    }), TICK);
    return () => clearInterval(timer);
  }, [done, full]);
  useEffect(() => { grow.current?.(); }, [length]);
  return { shown: done ? full : full.slice(0, length), done };
}
