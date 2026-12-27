import { useEffect, useRef, useState } from 'react';
import { chosenLots, needsPlan, prepareLotPlan } from '@/lib/capacityLots';

// Um lote é tentado uma vez por sessão e por versão das peças: erro não vira repetição a cada atualização do painel.
const attempted = new Set();
const idle = () => new Promise((resolve) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(() => resolve(), { timeout: 1500 }) : setTimeout(resolve, 0)));

/**
 * Prepara, em segundo plano e um por vez, os lotes da conta que ainda não têm roteiro contado e plano de corte.
 * O cálculo roda num Web Worker; o banco só entrega as peças agrupadas e guarda o resumo.
 */
export function useLotPreparation({ board, scopeId, enabled, onPrepared }) {
  const [progress, setProgress] = useState(null);
  const callback = useRef(onPrepared);
  callback.current = onPrepared;
  const running = useRef(false);
  const pending = enabled ? chosenLots(board).filter(needsPlan).map((lot) => ({ id: lot.batch_id, key: `${scopeId}|${lot.batch_id}|${lot.pieces}|${JSON.stringify(board?.lots?.cut_settings ?? {})}` }))
    .filter((lot) => !attempted.has(lot.key)) : [];
  const signature = pending.map((lot) => lot.key).join();
  const queue = useRef(pending);
  queue.current = pending;

  useEffect(() => {
    if (!signature || running.current) return undefined;
    const controller = new AbortController();
    const lots = queue.current;
    running.current = true;
    (async () => {
      let saved = 0;
      for (let index = 0; index < lots.length && !controller.signal.aborted; index += 1) {
        setProgress({ done: index, total: lots.length });
        await idle();
        try { await prepareLotPlan(lots[index].id, { signal: controller.signal }); saved += 1; }
        catch (error) { if (controller.signal.aborted) break; console.warn('Lote não preparado para a Capacidade.', error?.message); }
        attempted.add(lots[index].key);
      }
      running.current = false;
      if (controller.signal.aborted) return;
      setProgress(null);
      if (saved) callback.current?.();
    })();
    return () => { controller.abort(); running.current = false; };
  }, [signature]);
  return progress;
}
