/** Numeric geometry only: never inject SVG markup or interpret material text as dimensions. */
export function positiveDrawingMeasure(value) {
  if (!['number', 'string'].includes(typeof value) || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

export function pieceDrawingVector(vector) {
  if (!vector || !Number.isFinite(vector.width) || !Number.isFinite(vector.height) ||
      vector.width <= 0 || vector.height <= 0 || vector.width > 4096 || vector.height > 4096 ||
      !Array.isArray(vector.rects) || !vector.rects.length || vector.rects.length > 30000) return null;
  const path = [];
  for (const rectangle of vector.rects) {
    if (!Array.isArray(rectangle) || rectangle.length !== 4 || !rectangle.every(Number.isFinite)) return null;
    const [x, y, width, height] = rectangle;
    if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > vector.width || y + height > vector.height) return null;
    path.push(`M${x} ${y}h${width}v${height}h${-width}z`);
  }
  return { width: vector.width, height: vector.height, path: path.join('') };
}

export function pieceDrawingSchematic(piece) {
  const length = positiveDrawingMeasure(piece?.length), width = positiveDrawingMeasure(piece?.width);
  if (!length || !width) return null;
  const scale = Math.min(320 / length, 180 / width);
  const w = length * scale, h = width * scale;
  return { x: 65 + (320 - w) / 2, y: 42 + (180 - h) / 2, width: w, height: h };
}
