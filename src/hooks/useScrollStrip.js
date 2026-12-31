import { useEffect, useRef } from 'react';

/** Barra de abas que rola para o lado no celular: a aba aberta sempre aparece, e data-more diz ao estilo em que lado
 *  ainda há abas escondidas ("start", "end"). */
export function useScrollStrip(activeSelector, ...changes) {
  const ref = useRef(null);
  const onScroll = () => {
    const bar = ref.current;
    if (bar) bar.dataset.more = [bar.scrollLeft > 4 && 'start', bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 4 && 'end'].filter(Boolean).join(' ');
  };
  useEffect(() => {
    const bar = ref.current, active = bar?.querySelector(activeSelector);
    if (active && bar.scrollWidth > bar.clientWidth) bar.scrollLeft = active.offsetLeft - (bar.clientWidth - active.offsetWidth) / 2;
    onScroll();
  }, [activeSelector, ...changes]);
  return { ref, onScroll };
}
