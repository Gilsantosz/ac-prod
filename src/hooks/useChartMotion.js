import { useEffect, useState } from 'react';

/** Recharts animates in JavaScript, so CSS alone cannot honor reduced motion. */
export default function useChartMotion() {
  const [reduced, setReduced] = useState(() => typeof window === 'undefined' || (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? true));
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return;
    const update = () => setReduced(query.matches);
    update();
    if (query.addEventListener) {
      query.addEventListener('change', update);
      return () => query.removeEventListener?.('change', update);
    }
    query.addListener?.(update);
    return () => query.removeListener?.(update);
  }, []);
  return import.meta.env.MODE !== 'test' && !reduced;
}
