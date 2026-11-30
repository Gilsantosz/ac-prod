import { useCallback, useEffect, useRef, useState } from 'react';

const NEAR = 80; // px de folga para considerar que o usuário está no fim

/**
 * Rolagem de conversa: acompanha o fim enquanto o usuário está nele; se ele subir,
 * não puxa a tela e marca que há conteúdo novo abaixo. Enviar uma pergunta
 * sempre leva à última mensagem.
 */
export function useChatFollow({ messages, loading, enabled = true }) {
  const logRef = useRef(null);
  const endRef = useRef(null);
  const following = useRef(true);
  const [atEnd, setAtEnd] = useState(true);
  const [endVisible, setEndVisible] = useState(true);
  const [unseen, setUnseen] = useState(false);

  // A conversa rola de uma vez: uma animação geraria eventos intermediários que
  // pareceriam o usuário saindo do fim.
  const toEnd = useCallback(() => {
    const log = logRef.current;
    if (!log) return;
    if (log.scrollTo) log.scrollTo({ top: log.scrollHeight, behavior: 'auto' }); else log.scrollTop = log.scrollHeight;
    // Também traz a conversa para a área visível da página.
    log.scrollIntoView?.({ behavior: 'auto', block: 'nearest' });
  }, []);
  const jump = useCallback(() => { following.current = true; setAtEnd(true); setUnseen(false); toEnd(); }, [toEnd]);

  const onScroll = useCallback(() => {
    const log = logRef.current;
    if (!log) return;
    const near = log.scrollHeight - log.scrollTop - log.clientHeight <= NEAR;
    following.current = near; setAtEnd(near);
    if (near) setUnseen(false);
  }, []);
  // Texto sendo escrito aumenta a conversa: continua no fim sem animação, para não tremer.
  const grow = useCallback(() => { if (following.current) { const log = logRef.current; if (log) log.scrollTop = log.scrollHeight; } }, []);

  const last = messages[messages.length - 1];
  useEffect(() => {
    if (!enabled) return;
    if (last?.role === 'user') jump();
    else if (following.current) toEnd();
    else if (last?.role === 'assistant') setUnseen(true);
  }, [messages.length, last?.role, enabled, jump, toEnd]);
  useEffect(() => { if (enabled && loading && following.current) toEnd(); }, [loading, enabled, toEnd]);

  // A página pode estar rolada para longe do fim mesmo com a conversa no fim.
  useEffect(() => {
    const target = endRef.current;
    if (!enabled || !target || typeof IntersectionObserver !== 'function') return undefined;
    const observer = new IntersectionObserver(([entry]) => { setEndVisible(entry.isIntersecting); if (entry.isIntersecting && following.current) setUnseen(false); });
    observer.observe(target);
    return () => observer.disconnect();
  }, [enabled]);

  return { logRef, endRef, onScroll, grow, jump, away: !atEnd || !endVisible, unseen };
}
