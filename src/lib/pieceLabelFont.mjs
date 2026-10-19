export const PIECE_LABEL_FONT = 'ArialBlack';
export const PIECE_LABEL_FONT_CSS = 'LeoFlow Arial Black, Arial Black, Arial, sans-serif';

// Keep the actual typeface in the document. A CSS font name alone does not
// change jsPDF's built-in Helvetica or preserve the font on the print station.
export async function registerPieceLabelFont(doc) {
  // Fetch the font only when generating labels, never during dashboard load.
  const { default: arialBlack } = await import('../assets/fonts/AriBlk.TTF?inline');
  if (!arialBlack.startsWith('data:') || !arialBlack.includes(';base64,')) {
    throw new Error('Não foi possível carregar Arial Black para a etiqueta.');
  }
  doc.addFileToVFS('AriBlk.TTF', arialBlack.split(',')[1]);
  doc.addFont('AriBlk.TTF', PIECE_LABEL_FONT, 'bold');
  doc.setFont(PIECE_LABEL_FONT, 'bold');
}

export function appendPieceLabelFont(documentRef, svg, metrics) {
  const arialBlack = `data:font/ttf;base64,${metrics.getFileFromVFS('AriBlk.TTF')}`;
  const style = documentRef.createElementNS('http://www.w3.org/2000/svg', 'style');
  style.textContent = `@font-face{font-family:"LeoFlow Arial Black";src:url("${arialBlack}") format("truetype");font-style:normal;font-weight:900}`;
  svg.appendChild(style);
}
