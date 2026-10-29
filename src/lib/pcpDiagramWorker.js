import { createPcpDiagramProcessor } from './pcpDiagramProcessor.mjs';

const processor = createPcpDiagramProcessor();

self.onmessage = async ({ data }) => {
  const { id } = data;
  try { self.postMessage({ id, analysis: await processor.process(data) }); }
  catch (error) { self.postMessage({ id, error: { message: error.message, code: error.code } }); }
};

