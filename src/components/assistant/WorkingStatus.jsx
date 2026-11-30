import { useEffect, useState } from 'react';
import ThinkingDots from './ThinkingDots';

/** Indicador de trabalho com o tempo decorrido, para mostrar que não travou. */
export default function WorkingStatus({ text }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className="flex items-center gap-2"><ThinkingDots /><span>{text}</span>{seconds > 0 && <span aria-hidden="true" className="tabular-nums text-xs opacity-70">{seconds} s</span>}</span>;
}
