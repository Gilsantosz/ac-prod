import { inspectDiagram, inspectDrawing } from './pcpDiagram.mjs';

self.onmessage = async ({ data }) => {
  const { id, file, rows, includeVector } = data;
  try { self.postMessage({ id, analysis: await (includeVector ? inspectDrawing(file, rows) : inspectDiagram(file, rows)) }); }
  catch (error) { self.postMessage({ id, error: { message: error.message, code: error.code } }); }
};

