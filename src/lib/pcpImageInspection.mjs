export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export function imageContentType(file, buffer) {
  if (!file.size || file.size > MAX_IMAGE_BYTES || !buffer.byteLength || buffer.byteLength > MAX_IMAGE_BYTES) throw new Error('Imagem vazia ou maior que 10 MB.');
  const ext = String(file.name || '').trim().replace(/^"|"$/g, '').replace(/\\/g, '/').split('/').pop().trim().toUpperCase().split('.').pop();
  const b = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 32));
  const ascii = (start, end) => String.fromCharCode(...b.subarray(start, end));
  const types = {
    BMP: b.length >= 26 && ascii(0, 2) === 'BM' ? 'image/bmp' : null,
    PNG: [137,80,78,71,13,10,26,10].every((v,i) => b[i] === v) ? 'image/png' : null,
    JPG: b[0] === 255 && b[1] === 216 && b[2] === 255 ? 'image/jpeg' : null,
    JPEG: b[0] === 255 && b[1] === 216 && b[2] === 255 ? 'image/jpeg' : null,
    WEBP: ascii(0,4) === 'RIFF' && ascii(8,12) === 'WEBP' ? 'image/webp' : null,
  };
  if (!types[ext]) throw new Error('O conteúdo não corresponde ao formato da imagem.');
  return types[ext];
}

export async function inspectImageBuffer(file, buffer) {
  const contentType = imageContentType(file, buffer);
  const hash = await crypto.subtle.digest('SHA-256', buffer);
  return { contentType, sha256: [...new Uint8Array(hash)].map(v => v.toString(16).padStart(2,'0')).join('') };
}

export async function inspectImageFile(file) {
  if (!file.size || file.size > MAX_IMAGE_BYTES) throw new Error('Imagem vazia ou maior que 10 MB.');
  return inspectImageBuffer(file, await file.arrayBuffer());
}
