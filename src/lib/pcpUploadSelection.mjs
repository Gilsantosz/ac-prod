export const PCP_PLAN_ACCEPT = '.xlsx,.xls,.csv,.tsv,.txt,.html,.htm,.xml';
export const PCP_UPLOAD_ACCEPT = `${PCP_PLAN_ACCEPT},.bmp,.png,.jpg,.jpeg,.webp`;

export function splitPcpUploadFiles(files) {
  const result = { plans: [], images: [], unsupported: [] };
  for (const file of files) {
    if (/\.(xlsx?|csv|tsv|txt|html?|xml)$/i.test(file.name)) result.plans.push(file);
    else if (/\.(bmp|png|jpe?g|webp)$/i.test(file.name)) result.images.push(file);
    else result.unsupported.push(file);
  }
  return result;
}

export function mergePcpImageFiles(current, incoming) {
  const key = file => JSON.stringify([file.webkitRelativePath || file.name, file.size, file.lastModified]);
  const unique = new Map(current.map(file => [key(file), file]));
  for (const file of incoming) if (!unique.has(key(file))) unique.set(key(file), file);
  return [...unique.values()];
}
