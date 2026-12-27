// Arquivos de uma pasta arrastada para a página. Fica fora do leitor de PDF porque os itens do arraste
// só valem durante o evento: precisam ser lidos antes de qualquer import dinâmico.
export const MAX_DROPPED_FILES = 3000;

/** Arquivos de uma pasta arrastada para a página (DataTransferItem.webkitGetAsEntry). */
export async function filesFromDataTransfer(dataTransfer) {
  const items = Array.from(dataTransfer?.items || []);
  const entries = items.map(item => item.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return Array.from(dataTransfer?.files || []);
  const files = [];
  const readEntries = reader => new Promise((resolve, reject) => reader.readEntries(resolve, reject));
  const visit = async (entry, path) => {
    if (files.length > MAX_DROPPED_FILES) return;
    if (entry.isFile) {
      const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
      try { Object.defineProperty(file, 'relativePath', { value: `${path}${file.name}` }); } catch { /* somente leitura */ }
      files.push(file);
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      for (let batch = await readEntries(reader); batch.length; batch = await readEntries(reader)) {
        for (const child of batch) await visit(child, `${path}${entry.name}/`);
      }
    }
  };
  for (const entry of entries) await visit(entry, '');
  return files;
}
