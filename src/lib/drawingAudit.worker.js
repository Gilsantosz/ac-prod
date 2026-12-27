// Confere um desenho por mensagem, fora da tela, para a conferência em lote não travar o navegador.
import { auditDrawing } from './drawingAudit.mjs';

self.onmessage = ({ data }) => {
  const { id, bytes, item } = data || {};
  const started = performance.now();
  let result;
  try { result = auditDrawing(bytes, item); }
  catch (error) { result = { counts: [[`erro: ${String(error?.message || error).slice(0, 80)}`, String(item?.code || '?'), 1]], detail: null }; }
  self.postMessage({ id, ...result, ms: performance.now() - started });
};
