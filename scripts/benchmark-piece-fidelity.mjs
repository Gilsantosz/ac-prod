#!/usr/bin/env node
/**
 * Capacity-test only. Two waves of 100 concurrent public guide RPC requests.
 * This measures HTTP/SQL guide delivery, not WebGL FPS, raw-file parsing/upload,
 * 100 distinct accounts, or a database cache flushed by the operator.
 * Keep all credentials in environment variables; output contains no URLs/tokens.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

const STAGING_URL = 'https://smnsihksrhzbkhcbdjfu.supabase.co';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const round = value => Math.round(value * 100) / 100;

export function summarize(samples, elapsedMs) {
  const successes = samples.filter(sample => sample.ok);
  const latencies = successes.map(sample => sample.durationMs).sort((a, b) => a - b);
  const percentile = fraction => latencies.length ? round(latencies[Math.max(0, Math.ceil(latencies.length * fraction) - 1)]) : null;
  const errors = {};
  for (const sample of samples.filter(sample => !sample.ok)) errors[sample.error] = (errors[sample.error] || 0) + 1;
  return {
    requested: samples.length, successful: successes.length, failed: samples.length - successes.length,
    elapsed_ms: round(elapsedMs), latency_ms: {
      min: latencies.length ? round(latencies[0]) : null, p50: percentile(0.5),
      p95: percentile(0.95), p99: percentile(0.99), max: latencies.length ? round(latencies.at(-1)) : null,
    },
    response_bytes: successes.reduce((sum, sample) => sum + sample.bytes, 0),
    errors,
  };
}

export function validateGuide(document, expectedParts = 8) {
  if (!document || document.validated !== true || !Array.isArray(document.parts) || document.parts.length < expectedParts) return 'guide_contract';
  const docs = document.technical_by_piece;
  if (!docs || typeof docs !== 'object') return 'missing_technical_documents';
  for (const part of document.parts) {
    const technical = docs[part?.piece?.id];
    if (technical?.validation?.validated !== true || technical?.frame?.confirmed !== true) return 'unvalidated_technical_document';
    if (technical.material?.state !== 'validated' || technical.grain?.state !== 'validated') return 'unvalidated_material_or_grain';
    if (!Array.isArray(technical.operations) || !technical.operations.length) return 'missing_confirmed_operations';
    for (const operation of technical.operations) {
      if (operation.state !== 'validated' || operation.confirmed?.face !== true || !operation.face) return 'unconfirmed_operation';
      if (operation.type === 'hole' && (!Number.isFinite(operation.diameter) || operation.diameter <= 0 || !Number.isFinite(operation.depth) || operation.depth <= 0 || operation.confirmed?.position !== true || operation.confirmed?.diameter !== true || operation.confirmed?.depth !== true)) return 'invalid_confirmed_hole';
    }
  }
  return null;
}

function indexingObservation(receipt, startedAt, finishedAt, runId) {
  if (!receipt || receipt.environment !== 'capacity-test' || receipt.phase !== 'synthetic_metadata_index' || receipt.run_id !== runId) return { verified_overlap: false, reason: 'no_matching_index_receipt' };
  const processingStart = Date.parse(receipt.processing_started_at);
  const processingEnd = Date.parse(receipt.processing_completed_at);
  const start = Date.parse(startedAt), end = Date.parse(finishedAt);
  const overlaps = Number.isFinite(processingStart) && Number.isFinite(processingEnd) && processingStart <= end && processingEnd >= start && receipt.processed_jobs > 0;
  return {
    verified_overlap: overlaps,
    phase: 'synthetic_metadata_index',
    queued_jobs_before: Number.isInteger(receipt.queued_jobs_before) ? receipt.queued_jobs_before : null,
    processed_jobs: Number.isInteger(receipt.processed_jobs) ? receipt.processed_jobs : null,
    queued_jobs_after: Number.isInteger(receipt.queued_jobs_after) ? receipt.queued_jobs_after : null,
    processing_started_at: Number.isFinite(processingStart) ? new Date(processingStart).toISOString() : null,
    processing_completed_at: Number.isFinite(processingEnd) ? new Date(processingEnd).toISOString() : null,
    reason: overlaps ? null : 'index_processing_outside_http_window_or_not_observed',
  };
}

export async function runBenchmark(config, dependencies = {}) {
  const fetchRequest = dependencies.fetch || fetch;
  const sleep = dependencies.delay || delay;
  const timer = dependencies.now || (() => performance.now());
  const date = dependencies.date || (() => new Date().toISOString());
  if (config.url !== STAGING_URL && !dependencies.allowLocalFixture) throw new Error('Only the established capacity-test environment is allowed.');
  if (!config.anonKey || !/^[a-f0-9]{64}$/.test(config.token || '')) throw new Error('A public anon key and a synthetic fixture guide token are required.');
  if (!/^[a-f0-9-]{36}$/.test(config.runId || '')) throw new Error('The synthetic fixture run UUID is required.');
  if (!Number.isInteger(config.expectedParts) || config.expectedParts < 8 || config.expectedParts > 300) throw new Error('Expected parts must be an integer from 8 to 300.');
  const concurrency = 100;
  const timeoutMs = config.timeoutMs ?? 20000;
  const warmDelayMs = config.warmDelayMs ?? 10000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60000 || !Number.isInteger(warmDelayMs) || warmDelayMs < 0 || warmDelayMs > 60000) throw new Error('Request timeout or warm-wave interval is outside the allowed bounds.');
  const startedAt = date();
  const endpoint = `${config.url}/rest/v1/rpc/assembly_guide_v1`;
  const body = JSON.stringify({ p_token: config.token, p_code: config.traceCode || null });
  const headers = { apikey: config.anonKey, Authorization: `Bearer ${config.anonKey}`, 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' };
  const request = async () => {
    const started = timer();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchRequest(endpoint, { method: 'POST', headers, body, signal: controller.signal, cache: 'no-store', redirect: 'error' });
      if (!response.ok) return { ok: false, error: `http_${response.status}`, durationMs: timer() - started };
      const text = await response.text();
      const bytes = new TextEncoder().encode(text).byteLength;
      if (bytes > 4 * 1024 * 1024) return { ok: false, error: 'response_size_limit', durationMs: timer() - started };
      let document;
      try { document = JSON.parse(text); } catch { return { ok: false, error: 'response_not_json', durationMs: timer() - started }; }
      const error = validateGuide(document, config.expectedParts);
      if (error) return { ok: false, error, durationMs: timer() - started };
      return { ok: true, bytes, durationMs: timer() - started };
    } catch (error) {
      return { ok: false, error: controller.signal.aborted || error?.name === 'AbortError' ? 'request_timeout' : 'network_error', durationMs: timer() - started };
    } finally { clearTimeout(timeout); }
  };
  const waves = [];
  for (const name of ['cold_client', 'warm_repeat']) {
    if (waves.length) await sleep(warmDelayMs);
    const start = timer();
    const samples = await Promise.all(Array.from({ length: concurrency }, request));
    waves.push({ name, started_at: date(), ...summarize(samples, timer() - start) });
  }
  const finishedAt = date();
  let receipt = null;
  if (config.indexingReceiptPath) {
    try { receipt = JSON.parse(await readFile(config.indexingReceiptPath, 'utf8')); } catch { /* Lack of evidence is reported, never counted as overlap. */ }
  } else if (dependencies.indexingReceipt) receipt = dependencies.indexingReceipt;
  const indexing = indexingObservation(receipt, startedAt, finishedAt, config.runId);
  return {
    schema_version: 1, environment: 'capacity-test', fixture_run_id: config.runId,
    started_at: startedAt, finished_at: finishedAt, concurrency, expected_minimum_parts: config.expectedParts,
    scope: '200 public guide HTTP requests in two waves; synthetic confirmed eight-part assembly',
    cache_method: 'No local result reuse; first client wave then repeat. Database/CDN caches were not flushed or proven cold.',
    database_cache_state: 'uncontrolled', client_result_cache: 'disabled',
    waves, indexing,
    guide_http_gate_passed: waves.every(wave => wave.failed === 0),
    guide_during_metadata_index_gate_passed: waves.every(wave => wave.failed === 0) && indexing.verified_overlap,
    exclusions: ['WebGL rendering/FPS', 'raw binary parsing/upload throughput', '100 distinct signed-in accounts', 'production capacity'],
  };
}

async function main() {
  const report = await runBenchmark({
    url: String(process.env.FIDELITY_SUPABASE_URL || '').replace(/\/$/, ''),
    anonKey: process.env.FIDELITY_PUBLIC_ANON_KEY,
    token: process.env.FIDELITY_GUIDE_TOKEN,
    runId: process.env.FIDELITY_FIXTURE_RUN_ID,
    traceCode: process.env.FIDELITY_TRACE_CODE,
    expectedParts: Number(process.env.FIDELITY_EXPECTED_PARTS || 8),
    timeoutMs: Number(process.env.FIDELITY_TIMEOUT_MS || 20000),
    warmDelayMs: Number(process.env.FIDELITY_WARM_DELAY_MS || 10000),
    indexingReceiptPath: process.env.FIDELITY_INDEXING_RECEIPT,
  });
  const json = `${JSON.stringify(report, null, 2)}\n`;
  if (process.env.FIDELITY_OUTPUT_PATH) await writeFile(process.env.FIDELITY_OUTPUT_PATH, json, { mode: 0o600 });
  process.stdout.write(json);
  if (!report.guide_during_metadata_index_gate_passed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    // Do not log fetch URLs, request headers, credential-bearing config or raw bodies.
    process.stderr.write('Fidelity benchmark could not start; verify the capacity-test fixture and environment variables.\n');
    process.exitCode = 1;
  });
}
