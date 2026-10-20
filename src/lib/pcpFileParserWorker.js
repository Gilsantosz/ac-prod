import { parsePcpFileBuffer } from './pcpFileParser';

self.onmessage = async ({ data: { buffer, extension } }) => {
  try {
    self.postMessage({ rawRows: await parsePcpFileBuffer(buffer, extension) });
  } catch (error) {
    self.postMessage({ error: error.message || 'Não foi possível ler o arquivo PCP.' });
  }
};
