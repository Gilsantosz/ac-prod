import { useEffect, useRef } from 'react';
import { useTypewriter } from './useTypewriter';

/** Entrega o texto aos poucos para `children(textoVisível, terminou)`. */
export default function TypedAnswer({ text, active, onGrow, onDone, children }) {
  const { shown, done } = useTypewriter(text, active, onGrow);
  const finish = useRef(onDone);
  finish.current = onDone;
  useEffect(() => { if (done && active) finish.current?.(); }, [done, active]);
  return children(shown, done);
}
