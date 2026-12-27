import { analyzeVacationBatch } from './peopleVacationBatchAnalysis';
self.onmessage = event => {
  try { self.postMessage({ result: analyzeVacationBatch(event.data) }); }
  catch (error) { self.postMessage({ error: error.message || 'Não foi possível analisar o planejamento.' }); }
};
