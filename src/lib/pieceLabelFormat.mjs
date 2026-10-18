/** Physical artwork size. Never scale it to A4 or rotate it in the driver. */
export const PIECE_LABEL_FORMAT = Object.freeze({
  width: 105,
  height: 90,
  orientation: 'landscape',
  label: '105 × 90 mm',
});

/** Match the direction in which the same stock is loaded, without scaling. */
export function pieceLabelPageFormat(feedOrientation = 'wide') {
  if (!['wide', 'tall'].includes(feedOrientation)) throw new Error('Confira a posição do papel na impressora de etiquetas.');
  return feedOrientation === 'tall'
    ? { width: PIECE_LABEL_FORMAT.height, height: PIECE_LABEL_FORMAT.width, orientation: 'portrait', label: '90 × 105 mm' }
    : PIECE_LABEL_FORMAT;
}
