import { inspectDiagram } from './pcpDiagram.mjs';

self.onmessage = async ({ data }) => {
  const { id, file, rows } = data;
  try { self.postMessage({ id, analysis: await inspectDiagram(file, rows) }); }
  catch (error) { self.postMessage({ id, error: { message: error.message, code: error.code } }); }
};
