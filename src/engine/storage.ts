/**
 * File-layout read model: the same data volume split into F equal files and read by C parallel streams.
 *
 * This is a deliberately small, explainable model of request overhead, throughput caps and retry
 * granularity. It is NOT a simulator of Parquet scans, of any object store, or of any file system.
 *
 * Variables and units
 *   totalGB        data volume, GB (1 GB = 1e9 bytes, 1 MB = 1e6 bytes)
 *   files          F, number of equal-sized files (objects)
 *   concurrency    C, number of reader streams the client may open
 *   latencyMs      fixed cost of one request before its first payload byte arrives, ms
 *   streamMBps     throughput cap of one stream, MB/s
 *   bandwidthMBps  cap on the sum of all streams, MB/s
 *   failureProb    probability that one GET attempt fails; the failure point is uniform inside the file
 *   listPageSize   keys returned by one LIST request
 *   seed           seed of the failure draws
 *
 * Mechanism
 *   1. LIST: ceil(F / listPageSize) sequential requests, each costing latencyMs.
 *   2. S = min(C, F) streams. Each stream gets a static share r = min(streamMBps, bandwidthMBps / S),
 *      so the bandwidth cap holds at every instant.
 *   3. Files are taken in index order by the stream that becomes free first. One attempt = latency
 *      (no payload) + transfer at r. A failed attempt stops after a uniform fraction of the file and
 *      the WHOLE file is requested again by the same stream (no ranged resume).
 *
 * Omitted on purpose: decompression and decoding CPU, column/row-group pruning, ranged or resumable
 * reads, hedged requests, throttling and back-off, hot-spotting on key prefixes, client or page caches,
 * failures that become more likely for longer transfers, variable file sizes, redistribution of unused
 * bandwidth while other streams wait on a request, and write-side costs.
 */
import { Rng, seedFrom } from './rng';

export interface StorageConfig {
  totalGB: number;
  files: number;
  concurrency: number;
  latencyMs: number;
  streamMBps: number;
  bandwidthMBps: number;
  failureProb: number;
  listPageSize: number;
  seed: number;
}

export const DEFAULT_STORAGE: StorageConfig = {
  totalGB: 16,
  files: 64,
  concurrency: 16,
  latencyMs: 50,
  streamMBps: 100,
  bandwidthMBps: 800,
  failureProb: 0.02,
  listPageSize: 1000,
  seed: 7,
};

/** Supported input range. Values outside are clamped by `clampStorage`. */
export const STORAGE_BOUNDS = {
  totalGB: [1, 1024],
  files: [1, 4096],
  concurrency: [1, 256],
  latencyMs: [0, 1000],
  streamMBps: [1, 2000],
  bandwidthMBps: [1, 20000],
  failureProb: [0, 0.5],
  listPageSize: [1, 10000],
  seed: [0, 0xffffffff],
} as const satisfies Record<keyof StorageConfig, readonly [number, number]>;

/** After this many failed attempts of one file the next attempt is forced to succeed, so the event count stays bounded. */
export const MAX_FAILED_ATTEMPTS = 12;
/** At most this many attempt events are returned for drawing; totals always cover every attempt. */
export const MAX_EVENTS = 5000;

export interface ReadEvent {
  file: number;
  /** 1-based attempt number for this file. */
  attempt: number;
  stream: number;
  /** Request sent, s. */
  t0: number;
  /** First payload byte (t0 + latency), s. */
  tData: number;
  /** Attempt finished or failed, s. */
  t1: number;
  /** Payload bytes moved by this attempt. */
  bytes: number;
  ok: boolean;
}

export interface StorageResult {
  config: StorageConfig;
  /** Bytes per file. */
  fileBytes: number;
  /** S = min(C, F). */
  streams: number;
  /** Static per-stream rate r, MB/s. */
  perStreamMBps: number;
  listRequests: number;
  /** LIST time before the first GET, s. */
  listS: number;
  /** GET attempts, including retries. */
  getRequests: number;
  failures: number;
  /** Payload bytes of successful attempts; always equals the data volume. */
  dataBytes: number;
  /** Payload bytes of failed attempts, read again later. */
  rereadBytes: number;
  /** dataBytes + rereadBytes. */
  transferredBytes: number;
  /** Stream-seconds spent in request latency (GET), in useful transfer, in transfer that was thrown away, and idle before the wall-clock end. */
  overheadStreamS: number;
  usefulStreamS: number;
  wastedStreamS: number;
  idleStreamS: number;
  /** (LIST time + GET latency stream-seconds) / (LIST time + all busy stream-seconds). */
  overheadShare: number;
  /** Wall-clock time from the first LIST request to the last byte, s. */
  wallS: number;
  /** dataBytes / wallS, MB/s. */
  effectiveMBps: number;
  /** min(bandwidthMBps, S × streamMBps): throughput with zero latency and zero failures, MB/s. */
  ceilingMBps: number;
  /** Largest sum of stream rates in transfer at one instant, MB/s. Never above bandwidthMBps. */
  peakMBps: number;
  /** Bytes that one failure can force to be read again (= one file). */
  retryUnitBytes: number;
  /** Mean payload lost per failure under the uniform-failure-point assumption (= half a file). */
  expectedLossPerFailureBytes: number;
  /** Analytic expectation of rereadBytes: total × p / (2(1 − p)); independent of F in this model. */
  expectedRereadBytes: number;
  /** Units that a shard-level shuffle can permute (= F). */
  shuffleUnits: number;
  events: ReadEvent[];
  eventsTruncated: boolean;
}

const clamp = (x: number, [lo, hi]: readonly [number, number], int = false) => {
  const v = Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : lo;
  return int ? Math.round(v) : v;
};

/** Force every input into its supported range. */
export function clampStorage(c: StorageConfig): StorageConfig {
  const B = STORAGE_BOUNDS;
  return {
    totalGB: clamp(c.totalGB, B.totalGB),
    files: clamp(c.files, B.files, true),
    concurrency: clamp(c.concurrency, B.concurrency, true),
    latencyMs: clamp(c.latencyMs, B.latencyMs),
    streamMBps: clamp(c.streamMBps, B.streamMBps),
    bandwidthMBps: clamp(c.bandwidthMBps, B.bandwidthMBps),
    failureProb: clamp(c.failureProb, B.failureProb),
    listPageSize: clamp(c.listPageSize, B.listPageSize, true),
    seed: clamp(c.seed, B.seed, true),
  };
}

export function simulateRead(input: StorageConfig = DEFAULT_STORAGE): StorageResult {
  const config = clampStorage(input);
  const { files: F, failureProb: p } = config;
  const totalBytes = config.totalGB * 1e9;
  const fileBytes = totalBytes / F;
  const streams = Math.min(config.concurrency, F);
  const perStreamMBps = Math.min(config.streamMBps, config.bandwidthMBps / streams);
  const rate = perStreamMBps * 1e6; // bytes/s
  const lat = config.latencyMs / 1000;
  const listRequests = Math.ceil(F / config.listPageSize);
  const listS = listRequests * lat;

  // Failure draws happen in (file, attempt) order, independent of scheduling.
  const rng = new Rng(seedFrom(config.seed, 'storage'));
  const free = new Array<number>(streams).fill(listS);
  const events: ReadEvent[] = [];
  let getRequests = 0;
  let failures = 0;
  let rereadBytes = 0;
  let overheadStreamS = 0;
  let usefulStreamS = 0;
  let wastedStreamS = 0;
  // Transfer intervals for the peak-bandwidth sweep: +1 at tData, −1 at t1.
  const edges: [number, number][] = [];

  for (let f = 0; f < F; f++) {
    let s = 0;
    for (let i = 1; i < streams; i++) if (free[i] < free[s]) s = i;
    let t = free[s];
    for (let attempt = 1; ; attempt++) {
      const fails = attempt <= MAX_FAILED_ATTEMPTS && p > 0 && rng.next() < p;
      const bytes = fails ? rng.next() * fileBytes : fileBytes;
      const tData = t + lat;
      const t1 = tData + bytes / rate;
      getRequests++;
      overheadStreamS += lat;
      if (fails) {
        failures++;
        rereadBytes += bytes;
        wastedStreamS += bytes / rate;
      } else usefulStreamS += bytes / rate;
      if (t1 > tData) edges.push([tData, 1], [t1, -1]);
      if (events.length < MAX_EVENTS) events.push({ file: f, attempt, stream: s, t0: t, tData, t1, bytes, ok: !fails });
      t = t1;
      if (!fails) break;
    }
    free[s] = t;
  }

  const wallS = Math.max(...free);
  edges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let active = 0;
  let peak = 0;
  for (const [, d] of edges) {
    active += d;
    if (active > peak) peak = active;
  }
  const busy = overheadStreamS + usefulStreamS + wastedStreamS;
  const dataBytes = fileBytes * F;
  return {
    config,
    fileBytes,
    streams,
    perStreamMBps,
    listRequests,
    listS,
    getRequests,
    failures,
    dataBytes,
    rereadBytes,
    transferredBytes: dataBytes + rereadBytes,
    overheadStreamS,
    usefulStreamS,
    wastedStreamS,
    idleStreamS: Math.max(0, streams * (wallS - listS) - busy),
    overheadShare: listS + busy > 0 ? (listS + overheadStreamS) / (listS + busy) : 0,
    wallS,
    effectiveMBps: wallS > 0 ? dataBytes / 1e6 / wallS : 0,
    ceilingMBps: Math.min(config.bandwidthMBps, streams * config.streamMBps),
    peakMBps: peak * perStreamMBps,
    retryUnitBytes: fileBytes,
    expectedLossPerFailureBytes: fileBytes / 2,
    expectedRereadBytes: p < 1 ? (totalBytes * p) / (2 * (1 - p)) : Infinity,
    shuffleUnits: F,
    events,
    eventsTruncated: getRequests > events.length,
  };
}

export interface SweepPoint {
  files: number;
  fileMB: number;
  effectiveMBps: number;
  overheadShare: number;
  wallS: number;
  getRequests: number;
  failures: number;
  rereadMB: number;
}

/** The same configuration evaluated at several file counts (default: powers of two from 1 to 4096). */
export function sweepFiles(config: StorageConfig = DEFAULT_STORAGE, fileCounts: number[] = Array.from({ length: 13 }, (_, i) => 2 ** i)): SweepPoint[] {
  return fileCounts.slice(0, 64).map((files) => {
    const r = simulateRead({ ...config, files });
    return { files: r.config.files, fileMB: r.fileBytes / 1e6, effectiveMBps: r.effectiveMBps, overheadShare: r.overheadShare, wallS: r.wallS, getRequests: r.getRequests, failures: r.failures, rereadMB: r.rereadBytes / 1e6 };
  });
}
