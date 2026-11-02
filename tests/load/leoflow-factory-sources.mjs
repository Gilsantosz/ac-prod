import { prepareExternalCsv } from '../../src/lib/externalCsvProcessing.mjs';
import { digest } from './leoflow-load-core.mjs';

// This is a bounded local plan. Storage/database admission happens separately,
// after the lower gates and the current-plan budget have been checked.
export function factorySourcePlan({ durationMs = 1800000, producerPeriodMs = 1800000, volume = 3500, machines = 100 } = {}) {
  const singleBurst200 = machines === 200 && durationMs === 900000 && producerPeriodMs === 1800000;
  if (![1800000, 3600000].includes(producerPeriodMs) || !Number.isSafeInteger(durationMs)
    || ![100, 200].includes(machines) || !singleBurst200 && (machines !== 100 || durationMs < 1800000 || durationMs > 7200000) || volume !== 3500) {
    throw new Error('Factory sources require3500 pieces:100 machines/30–120 minutes or the explicit200-machine single burst/15minutes.');
  }
  const arrivals = Math.ceil(durationMs / producerPeriodMs);
  return { format: 'leoflow-factory-source-plan-v1', machineTopology: 'producers-within-readers',
    machines, ...(singleBurst200 ? { measurementProfile: 'simultaneous-200-15m-v1' } : {}), pcp: 3, csv: 7, volume, durationMs, producerPeriodMs, arrivalsPerMachine: arrivals,
    pcpFiles: 3 * arrivals, csvFiles: 7 * arrivals, csvSeedBatches: 7,
    seedPieces: 7 * volume, nominalPcpPieces: 3 * arrivals * volume,
    maximumPhysicalPieces: (7 + 3 * arrivals) * volume,
    sourceArchiveMeasurementRequired: true, remoteCalls: 0, bindingRequired: true, capacityCertified: false };
}

// Each CSV is a real new declaration for the SAME composition: the missing
// set shrinks as packaging progresses. No repeated hash or no-op replay.
export function factoryCsvVersions(source, arrivals) {
  if (source?.volume !== 3500 || source.normalized?.length !== 3500 || !Number.isInteger(arrivals) || arrivals < 1 || arrivals > 4) {
    throw new Error('A complete3500-piece source and1–4 factory arrivals are required.');
  }
  const all = source.csvs.all_missing.bytes.toString('utf8').split('\r\n');
  const header = all.shift();
  if (all.pop() !== '' || all.length !== source.volume) throw new Error('Original CSV composition is incomplete.');
  const originalUids = source.normalized.map(row => row.physicalBarcode);
  if (new Set(originalUids).size !== source.volume) throw new Error('Source physical identities must be independent.');
  return Array.from({ length: arrivals }, (_, sequence) => {
    const remaining = 350 - sequence * 50;
    const bytes = Buffer.from(`${header}\r\n${all.slice(-remaining).join('\r\n')}\r\n`);
    const parsed = prepareExternalCsv(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    if (parsed.validation.invalidCount || parsed.validation.rowCount !== remaining || parsed.validation.quantity !== remaining) {
      throw new Error('The real CSV parser rejected a factory update.');
    }
    return { sequence, fileName: `factory-update-${sequence + 1}.csv`, bytes,
      base64: bytes.toString('base64'), sha256: digest(bytes), mapping: parsed.mapping,
      expected: { original_pieces: source.volume, declared_missing_quantity: remaining,
        external_completions: source.volume - remaining, open_replacements: remaining,
        original_uids: originalUids, missing_uids: originalUids.slice(-remaining),
        operator_production_entries_delta: 0, operator_stage_readings_delta: 0, shipping_inferred: 0 } };
  });
}
