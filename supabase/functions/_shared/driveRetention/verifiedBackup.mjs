export const MAX_DRIVE_BACKUP_BYTES = 16 * 1024 * 1024;

export async function backupSha256(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
}

/** Catalog persistence happens only after the uploaded bytes are read back. */
export async function copyVerifiedBackup({ bytes, upload, readback, record }) {
  if (bytes.byteLength > MAX_DRIVE_BACKUP_BYTES) throw Error('BACKUP_TOO_LARGE');
  const expected = await backupSha256(bytes);
  const uploaded = await upload(bytes);
  if (!uploaded?.id) throw Error('DRIVE_UPLOAD_ID_MISSING');
  const restored = await readback(uploaded.id);
  if (restored.byteLength !== bytes.byteLength || await backupSha256(restored) !== expected) {
    throw Error('DRIVE_READBACK_MISMATCH');
  }
  await record(uploaded, { sha256: expected, size: bytes.byteLength });
  return uploaded;
}
