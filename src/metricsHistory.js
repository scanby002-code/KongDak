// Time-based in-memory metrics history recorder for main process (no disk persistence, bounded memory).
const RANGE_CONFIG = {
  realtime: { windowMs: 30 * 1000, bucketMs: 0, gapBreakMs: 12 * 1000 },
  '1m': { windowMs: 60 * 1000, bucketMs: 0, gapBreakMs: 12 * 1000 },
  '10m': { windowMs: 10 * 60 * 1000, bucketMs: 10 * 1000, gapBreakMs: 15 * 1000 },
  '30m': { windowMs: 30 * 60 * 1000, bucketMs: 30 * 1000, gapBreakMs: 45 * 1000 },
  '1h': { windowMs: 60 * 60 * 1000, bucketMs: 60 * 1000, gapBreakMs: 90 * 1000 }
};

function defaultMonoNowMs() {
  return Number(process.hrtime.bigint() / 1000000n);
}

function createMetricsHistory(opts = {}) {
  const monoNowFn = typeof opts.monoNowFn === 'function' ? opts.monoNowFn : defaultMonoNowMs;
  const wallNowFn = typeof opts.wallNowFn === 'function' ? opts.wallNowFn : Date.now;

  let sleepShiftMs = 0;
  let suspendMono = null;
  let suspendWall = null;
  let pendingBreakAfterSuspend = false;
  let lastRawSampleT = null;

  const raw = []; // kept for ~72s to serve realtime (30s) and 1m (60s)
  const m10 = []; // 10s averaged buckets for 10m
  const m30 = []; // 30s averaged buckets for 30m
  const h1 = [];  // 60s averaged buckets for 1h

  function nowMonoMs() {
    return monoNowFn() + sleepShiftMs;
  }

  function markSuspend() {
    suspendMono = monoNowFn();
    suspendWall = wallNowFn();
    pendingBreakAfterSuspend = true;
  }

  function markResume() {
    if (suspendMono !== null && suspendWall !== null) {
      const monoJump = Math.max(0, monoNowFn() - suspendMono);
      const wallJump = Math.max(0, wallNowFn() - suspendWall);
      if (wallJump > monoJump + 2000) {
        sleepShiftMs += (wallJump - monoJump);
      }
    }
    suspendMono = null;
    suspendWall = null;
    pendingBreakAfterSuspend = true;
  }

  function upsertBucket(arr, bucketMs, maxWindowMs, sample) {
    const bStart = Math.floor(sample.t / bucketMs) * bucketMs;
    const last = arr.length > 0 ? arr[arr.length - 1] : null;
    if (last && last.bStart === bStart && !sample.breakBefore) {
      last.count += 1;
      last.cpuSum += sample.cpu;
      last.ramSum += sample.ram;
      last.downSum += sample.down;
      last.upSum += sample.up;
      last.t = sample.t;
      last.cpu = Math.round(last.cpuSum / last.count);
      last.ram = Math.round(last.ramSum / last.count);
      last.down = Math.round(last.downSum / last.count);
      last.up = Math.round(last.upSum / last.count);
    } else {
      arr.push({
        bStart,
        t: sample.t,
        count: 1,
        cpuSum: sample.cpu,
        ramSum: sample.ram,
        downSum: sample.down,
        upSum: sample.up,
        cpu: sample.cpu,
        ram: sample.ram,
        down: sample.down,
        up: sample.up,
        breakBefore: !!sample.breakBefore
      });
    }
    const cutoff = sample.t - maxWindowMs - bucketMs;
    while (arr.length > 0 && arr[0].t < cutoff) {
      arr.shift();
    }
  }

  function recordSample({ cpu, ram, down, up }) {
    const t = nowMonoMs();
    const breakBefore = pendingBreakAfterSuspend || (lastRawSampleT !== null && (t - lastRawSampleT) > 12000);
    pendingBreakAfterSuspend = false;
    lastRawSampleT = t;

    const cleanSample = {
      t,
      cpu: Math.max(0, Math.min(100, Number(cpu) || 0)),
      ram: Math.max(0, Math.min(100, Number(ram) || 0)),
      down: Math.max(0, Number(down) || 0),
      up: Math.max(0, Number(up) || 0),
      breakBefore
    };

    raw.push(cleanSample);
    const rawCutoff = t - 72000;
    while (raw.length > 0 && raw[0].t < rawCutoff) {
      raw.shift();
    }

    upsertBucket(m10, RANGE_CONFIG['10m'].bucketMs, RANGE_CONFIG['10m'].windowMs, cleanSample);
    upsertBucket(m30, RANGE_CONFIG['30m'].bucketMs, RANGE_CONFIG['30m'].windowMs, cleanSample);
    upsertBucket(h1, RANGE_CONFIG['1h'].bucketMs, RANGE_CONFIG['1h'].windowMs, cleanSample);

    return cleanSample;
  }

  function cloneBuckets(arr) {
    return arr.map(b => ({
      bStart: b.bStart,
      t: b.t,
      count: b.count,
      cpuSum: b.cpuSum,
      ramSum: b.ramSum,
      downSum: b.downSum,
      upSum: b.upSum,
      cpu: b.cpu,
      ram: b.ram,
      down: b.down,
      up: b.up,
      breakBefore: !!b.breakBefore
    }));
  }

  function getSnapshot() {
    return {
      now: nowMonoMs(),
      raw: raw.map(s => ({ ...s })),
      m10: cloneBuckets(m10),
      m30: cloneBuckets(m30),
      h1: cloneBuckets(h1)
    };
  }

  return {
    nowMonoMs,
    markSuspend,
    markResume,
    recordSample,
    getSnapshot,
    RANGE_CONFIG
  };
}

module.exports = {
  RANGE_CONFIG,
  createMetricsHistory
};
