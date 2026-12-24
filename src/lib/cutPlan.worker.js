import { planLot } from './cutPlanEngine.mjs';

// Plano de corte fora da tela: a página continua respondendo enquanto as chapas são montadas.
self.onmessage = (event) => {
  const { requestId, rows, settings } = event.data;
  try { self.postMessage({ requestId, result: planLot(rows, settings) }); }
  catch (error) { self.postMessage({ requestId, error: error?.message || 'Não foi possível montar o plano de corte.' }); }
};
