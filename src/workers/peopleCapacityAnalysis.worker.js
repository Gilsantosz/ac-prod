import { buildPeopleCapacityPageAnalysis } from '../lib/peopleCapacityPageAnalysis';

self.onmessage = event => {
  const { id, input } = event.data;
  try { self.postMessage({ id, result: buildPeopleCapacityPageAnalysis(input) }); }
  catch (error) { self.postMessage({ id, error: error.message || 'Não foi possível calcular a capacidade.' }); }
};
