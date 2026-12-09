import { useMemo, useState } from 'react';
import { l, num, pct, useT } from '@/app/i18n';
import { numF, useLabConfig } from '@/app/labconfig';
import { DEFAULT_STORAGE, simulateRead, sweepFiles, type StorageConfig } from '@/engine/storage';
import { Callout, DataTable, Legend, NumField, Rich, Stat, Stats } from '@/ui/basic';
import { LineChart, StackBar, Timeline, type Seg } from '@/ui/charts';
import { KV, LabFrame } from '@/ui/LabFrame';
import { ui } from '@/content/common';

const SCHEMA = {
  totalGB: numF(1, 256, 16, true),
  filesExp: numF(0, 12, 6, true),
  concurrency: numF(1, 128, 16, true),
  latencyMs: numF(0, 500, 50, true),
  streamMBps: numF(10, 1000, 100, true),
  bandwidthMBps: numF(50, 5000, 800, true),
  failPct: numF(0, 30, 2),
  seed: numF(1, 999, 7, true),
};

const LANES = 8;
const MAX_SEG_EVENTS = 300;

const c = {
  title: l('文件布局实验：同样的数据，切成多少个文件？', 'File-layout experiment: the same data, cut into how many files?'),
  intro: l('数据总量不变，只改变文件数量 F 和读取并发 C。观察请求开销、有效吞吐与重试粒度如何此消彼长。', 'The data volume is fixed; only the number of files F and the read concurrency C change. Watch request overhead, effective throughput and retry granularity trade against each other.'),
  total: l('数据总量', 'Data volume'),
  files: l('文件数量 F = 2^k', 'Number of files F = 2^k'),
  filesHint: l('F = {f} 个文件，每个 {size}', 'F = {f} files of {size} each'),
  conc: l('读取并发 C（streams）', 'Read concurrency C (streams)'),
  lat: l('每次请求的固定延迟', 'Fixed latency per request'),
  stream: l('单 stream 吞吐上限', 'Per-stream throughput cap'),
  bw: l('总带宽上限', 'Total bandwidth cap'),
  fail: l('单次 GET 失败概率', 'Failure probability per GET'),
  sThroughput: l('有效吞吐', 'Effective throughput'),
  sCeil: l('上限 {x} MB/s', 'ceiling {x} MB/s'),
  sWall: l('Wall time', 'Wall time'),
  sOverhead: l('请求开销占比', 'Request-overhead share'),
  sOverheadNote: l('占 stream 忙碌时间', 'of busy stream time'),
  sReq: l('请求数', 'Requests'),
  sReqNote: l('{get} GET + {list} LIST', '{get} GET + {list} LIST'),
  sRetry: l('重试粒度', 'Retry unit'),
  sRetryNote: l('一次失败最多重读', 'most a single failure re-reads'),
  sReread: l('本次重读', 'Re-read this run'),
  sRereadNote: l('{n} 次失败；期望 {e}', '{n} failures; expected {e}'),
  sShuffle: l('Shard 级 shuffle 单元', 'Shard-level shuffle units'),
  stackTitle: l('Stream 时间去向（stream·秒）', 'Where stream time goes (stream-seconds)'),
  pOverhead: l('请求延迟（无数据）', 'Request latency (no payload)'),
  pUseful: l('有效传输', 'Useful transfer'),
  pWasted: l('失败后作废的传输', 'Transfer discarded by failures'),
  pIdle: l('空闲（尾部不齐）', 'Idle (uneven tail)'),
  chartTitle: l('把同一配置扫过 F = 1 … 4096', 'The same configuration swept over F = 1 … 4096'),
  chartX: l('log2(F)', 'log2(F)'),
  chartY: l('有效吞吐（MB/s）', 'Effective throughput (MB/s)'),
  chartAria: l('有效吞吐随文件数量变化的折线图；竖线为当前 F', 'Line chart of effective throughput against file count; the vertical line is the current F'),
  serEff: l('有效吞吐（含 LIST、延迟与重试）', 'Effective throughput (LIST, latency and retries included)'),
  serNoFail: l('同配置、失败概率 = 0', 'Same configuration, failure probability = 0'),
  ceil: l('带宽 / stream 上限', 'bandwidth / stream ceiling'),
  tlTitle: l('前 {n} 条 stream 的时间线（点击一段查看）', 'Timeline of the first {n} streams (click a segment)'),
  tlAria: l('每条 stream 一行的读取时间线', 'Read timeline with one row per stream'),
  tlTrunc: l('只画出最早的 {n} 次请求；统计数字覆盖全部请求。', 'Only the earliest {n} requests are drawn; the statistics cover all of them.'),
  lgLat: l('▲ 请求延迟', '▲ request latency'),
  tableCap: l('扫描结果（图的文字版）', 'Sweep results (text version of the chart)'),
  hFiles: l('F', 'F'),
  hSize: l('单文件', 'File size'),
  hEff: l('有效吞吐 MB/s', 'Effective MB/s'),
  hOver: l('请求开销', 'Request overhead'),
  hWall: l('Wall time s', 'Wall time s'),
  hGet: l('GET', 'GETs'),
  hFail: l('失败', 'Failures'),
  hReread: l('重读', 'Re-read'),
  none: l('点击时间线上的任一段', 'Click any segment of the timeline'),
  iWhat: l('片段', 'Segment'),
  iLat: l('请求延迟', 'request latency'),
  iOk: l('传输成功', 'transfer, completed'),
  iFail: l('传输中断，整文件重读', 'transfer cut off; whole file re-read'),
  rSmall: l('**小文件主导**：{f} 个 {size} 的文件，每个 GET 先付 {lat} ms 再传 {xfer} ms 数据，请求开销占 stream 忙碌时间的 {over}。有效吞吐只有 {eff} MB/s，而带宽 / stream 上限是 {ceil} MB/s。此时加带宽没有用，减少请求数才有用。', '**Small files dominate**: {f} files of {size}; each GET pays {lat} ms before moving {xfer} ms of data, so request overhead takes {over} of busy stream time. Effective throughput is only {eff} MB/s against a bandwidth / stream ceiling of {ceil} MB/s. More bandwidth would not help here; fewer requests would.'),
  rFew: l('**文件太少**：只有 {f} 个文件，{c} 条 stream 里只能用上 {s} 条，上限降到 {ceil} MB/s（有效 {eff} MB/s）。同时一次失败最多要重读 {size}，shard 级 shuffle 也只有 {f} 个可交换的单元。', '**Too few files**: with only {f} files, just {s} of the {c} streams can be used, so the ceiling drops to {ceil} MB/s (effective {eff} MB/s). One failure can re-read up to {size}, and a shard-level shuffle has only {f} units to permute.'),
  rMid: l('**中间地带**：{f} 个 {size} 的文件，请求开销占 {over}，有效吞吐 {eff} MB/s，接近上限 {ceil} MB/s。每条 stream 的速率是 min(单 stream 上限, 带宽 / stream 数) = {r} MB/s。', '**Middle ground**: {f} files of {size}; request overhead is {over} and effective throughput {eff} MB/s, close to the {ceil} MB/s ceiling. Each stream runs at min(per-stream cap, bandwidth / streams) = {r} MB/s.'),
  rRetry: l('重试：本次 {n} 次失败，重读 {re}（数据量的 {rp}）。在“每次 GET 独立以概率 p 失败”的假设下，期望重读量 {exp} 与 F 无关；变化的是粒度——文件越大，单次失败越贵（平均 {half}），结果越不稳定。', 'Retries: {n} failures this run re-read {re} ({rp} of the data). Under the assumption that each GET fails independently with probability p, the expected re-read volume {exp} does not depend on F; what changes is granularity: the larger the file, the more one failure costs ({half} on average) and the less predictable the run.'),
  rBest: l('本次扫描中吞吐最高的是 F = {bf}（{bsize}，{beff} MB/s）。这是这个模型在这组参数下的结果，不是通用的“最佳文件大小”。', 'In this sweep the highest throughput is at F = {bf} ({bsize}, {beff} MB/s). That is this model\'s answer for these parameters, not a universal "best file size".'),
  a1: l('这是可解释的简化模型，**不是** Parquet 扫描或任何真实对象存储的模拟器：没有压缩解码、列裁剪、row group、range read、限流、热点或缓存。', 'This is an explainable simplification, **not** a simulator of Parquet scans or of any real object store: no decompression, column pruning, row groups, ranged reads, throttling, hot spots or caches.'),
  a2: l('文件等大；S = min(C, F) 条 stream 各得固定份额 r = min(单 stream 上限, 总带宽 / S)。某条 stream 在等请求延迟时，别的 stream 不会借用它的带宽，所以结果偏保守。', 'Files are equal in size; S = min(C, F) streams each get a fixed share r = min(per-stream cap, bandwidth / S). While one stream waits on a request the others do not borrow its bandwidth, so results are conservative.'),
  a3: l('每次 GET 以相同概率独立失败，失败点在文件内均匀分布，失败后由同一 stream 立即整文件重读（不退避、不续传）。真实系统里长传输往往更容易失败，range read 也能把重试粒度与文件大小解耦——这里都没有建模。', 'Every GET fails independently with the same probability, the failure point is uniform inside the file, and the same stream re-reads the whole file at once (no back-off, no resume). In real systems long transfers tend to fail more often, and ranged reads decouple the retry unit from file size; neither is modelled.'),
  a4: l('LIST 每页 1000 个 key，串行分页，每页付一次请求延迟。单位：1 MB = 10^6 bytes，1 GB = 10^9 bytes。', 'LIST returns 1000 keys per page, pages are sequential and each costs one request latency. Units: 1 MB = 10^6 bytes, 1 GB = 10^9 bytes.'),
};

const size = (b: number) => (b >= 1e9 ? `${num(b / 1e9, 2)} GB` : `${num(b / 1e6, b < 1e7 ? 2 : 1)} MB`);

export default function Storage() {
  const t = useT();
  const lab = useLabConfig('a.storage', '/labs/a/storage', SCHEMA);
  const { cfg, set } = lab;
  const [sel, setSel] = useState<string | null>(null);
  const files = 2 ** cfg.filesExp;
  const sc: StorageConfig = useMemo(
    () => ({ ...DEFAULT_STORAGE, totalGB: cfg.totalGB, files, concurrency: cfg.concurrency, latencyMs: cfg.latencyMs, streamMBps: cfg.streamMBps, bandwidthMBps: cfg.bandwidthMBps, failureProb: cfg.failPct / 100, seed: cfg.seed }),
    [cfg, files],
  );
  const r = useMemo(() => simulateRead(sc), [sc]);
  const sweep = useMemo(() => sweepFiles(sc), [sc]);
  const sweepClean = useMemo(() => sweepFiles({ ...sc, failureProb: 0 }), [sc]);
  const lanes = Math.min(r.streams, LANES);
  const shown = useMemo(() => r.events.filter((e) => e.stream < LANES).slice(0, MAX_SEG_EVENTS), [r]);
  const segs: Seg[] = useMemo(
    () =>
      shown.flatMap((e, i) => {
        const tag = `f${e.file}#${e.attempt}`;
        const out: Seg[] = [];
        if (e.tData > e.t0) out.push({ id: `${i}:lat`, lane: `s${e.stream}`, t0: e.t0, t1: e.tData, kind: 'control', title: `${tag} ${t(c.iLat)}: ${num(e.t0, 3)}–${num(e.tData, 3)} s` });
        out.push({ id: `${i}:xfer`, lane: `s${e.stream}`, t0: e.tData, t1: e.t1, kind: e.ok ? 'data' : 'fault', label: `f${e.file}`, title: `${tag} ${t(e.ok ? c.iOk : c.iFail)}: ${num(e.tData, 3)}–${num(e.t1, 3)} s` });
        return out;
      }),
    [shown, t],
  );
  const drawnAll = shown.length === r.events.filter((e) => e.stream < LANES).length && !r.eventsTruncated;
  const tMax = drawnAll ? r.wallS : Math.max(...shown.map((e) => e.t1), 1e-6);
  const selEv = sel ? shown[Number(sel.split(':')[0])] : undefined;
  const selPart = sel?.split(':')[1];
  const best = sweep.reduce((a, b) => (b.effectiveMBps > a.effectiveMBps ? b : a));
  const xferMs = (r.fileBytes / (r.perStreamMBps * 1e6)) * 1000;
  const vars = {
    f: num(files, 0),
    size: size(r.fileBytes),
    lat: cfg.latencyMs,
    xfer: num(xferMs, xferMs < 10 ? 1 : 0),
    over: pct(r.overheadShare),
    eff: num(r.effectiveMBps, 0),
    ceil: num(r.ceilingMBps, 0),
    c: cfg.concurrency,
    s: r.streams,
    r: num(r.perStreamMBps, 1),
    n: r.failures,
    re: size(r.rereadBytes),
    rp: pct(r.rereadBytes / r.dataBytes),
    exp: size(r.expectedRereadBytes),
    half: size(r.expectedLossPerFailureBytes),
    bf: num(best.files, 0),
    bsize: size(best.fileMB * 1e6),
    beff: num(best.effectiveMBps, 0),
  };
  const regime = r.streams < cfg.concurrency ? c.rFew : r.overheadShare >= 0.25 ? c.rSmall : c.rMid;
  return (
    <LabFrame
      id="a.storage"
      title={c.title}
      intro={c.intro}
      assumptions={[c.a1, c.a2, c.a3, c.a4]}
      config={lab}
      onReset={() => setSel(null)}
      controls={
        <>
          <NumField label={t(c.files)} value={cfg.filesExp} min={0} max={12} onChange={(v) => { set({ filesExp: v }); setSel(null); }} hint={t(c.filesHint, { f: num(files, 0), size: size(r.fileBytes) })} testId="st-files" />
          <NumField label={t(c.conc)} value={cfg.concurrency} min={1} max={128} onChange={(v) => { set({ concurrency: v }); setSel(null); }} testId="st-conc" />
          <NumField label={t(c.lat)} value={cfg.latencyMs} min={0} max={500} step={5} unit="ms" onChange={(v) => { set({ latencyMs: v }); setSel(null); }} testId="st-latency" />
          <NumField label={t(c.fail)} value={cfg.failPct} min={0} max={30} step={0.5} unit="%" onChange={(v) => { set({ failPct: v }); setSel(null); }} testId="st-fail" />
          <NumField label={t(c.total)} value={cfg.totalGB} min={1} max={256} unit="GB" onChange={(v) => { set({ totalGB: v }); setSel(null); }} testId="st-total" />
          <NumField label={t(c.stream)} value={cfg.streamMBps} min={10} max={1000} step={10} unit="MB/s" onChange={(v) => { set({ streamMBps: v }); setSel(null); }} testId="st-stream" />
          <NumField label={t(c.bw)} value={cfg.bandwidthMBps} min={50} max={5000} step={50} unit="MB/s" onChange={(v) => { set({ bandwidthMBps: v }); setSel(null); }} testId="st-bandwidth" />
          <NumField label={t(ui.seed)} value={cfg.seed} min={1} max={999} onChange={(v) => { set({ seed: v }); setSel(null); }} testId="st-seed" />
        </>
      }
      inspector={
        selEv ? (
          <KV
            rows={[
              [t(c.iWhat), t(selPart === 'lat' ? c.iLat : selEv.ok ? c.iOk : c.iFail)],
              ['file', `f${selEv.file} / ${num(files, 0)}`],
              ['attempt', String(selEv.attempt)],
              ['stream', `s${selEv.stream}`],
              ['request sent', `${num(selEv.t0, 3)} s`],
              ['first byte', `${num(selEv.tData, 3)} s`],
              ['end', `${num(selEv.t1, 3)} s`],
              ['bytes moved', `${size(selEv.bytes)} / ${size(r.fileBytes)}`],
              ['rate', `${num(r.perStreamMBps, 1)} MB/s`],
              ['outcome', selEv.ok ? 'ok' : 'failed → retry whole file'],
            ]}
          />
        ) : (
          <p className="muted">{t(c.none)}</p>
        )
      }
      result={
        <>
          <p data-testid="st-result">
            <Rich s={regime} vars={vars} />
          </p>
          <p>
            <Rich s={c.rRetry} vars={vars} />
          </p>
          <p>
            <Rich s={c.rBest} vars={vars} />
          </p>
        </>
      }
    >
      <Stats>
        <Stat label={t(c.sThroughput)} value={num(r.effectiveMBps, 0)} unit="MB/s" note={t(c.sCeil, { x: num(r.ceilingMBps, 0) })} testId="st-throughput" />
        <Stat label={t(c.sWall)} value={num(r.wallS, 1)} unit="s" testId="st-wall" />
        <Stat label={t(c.sOverhead)} value={pct(r.overheadShare)} note={t(c.sOverheadNote)} tone={r.overheadShare >= 0.25 ? 'warn' : undefined} testId="st-overhead" />
        <Stat label={t(c.sReq)} value={num(r.getRequests + r.listRequests, 0)} note={t(c.sReqNote, { get: num(r.getRequests, 0), list: r.listRequests })} testId="st-requests" />
        <Stat label={t(c.sRetry)} value={size(r.retryUnitBytes)} note={t(c.sRetryNote)} tone={r.retryUnitBytes >= 4e9 ? 'warn' : undefined} testId="st-retry-unit" />
        <Stat label={t(c.sReread)} value={size(r.rereadBytes)} note={t(c.sRereadNote, { n: r.failures, e: size(r.expectedRereadBytes) })} tone={r.failures > 0 ? 'warn' : undefined} testId="st-reread" />
        <Stat label={t(c.sShuffle)} value={num(r.shuffleUnits, 0)} testId="st-shuffle" />
      </Stats>
      <h4>{t(c.stackTitle)}</h4>
      <StackBar
        testId="st-stack"
        format={(v) => `${num(v, 1)} s`}
        parts={[
          { label: t(c.pOverhead), value: r.overheadStreamS + r.listS, kind: 'control' },
          { label: t(c.pUseful), value: r.usefulStreamS, kind: 'data' },
          { label: t(c.pWasted), value: r.wastedStreamS, kind: 'fault' },
          { label: t(c.pIdle), value: r.idleStreamS, kind: 'wait', hatch: true },
        ]}
      />
      <h4>{t(c.chartTitle)}</h4>
      <LineChart
        testId="st-chart"
        ariaLabel={t(c.chartAria)}
        xLabel={t(c.chartX)}
        yLabel={t(c.chartY)}
        cursorX={cfg.filesExp}
        hLines={[{ y: Math.min(cfg.bandwidthMBps, cfg.concurrency * cfg.streamMBps), label: t(c.ceil) }]}
        series={[
          { name: t(c.serEff), kind: 'data', points: sweep.map((p) => [Math.log2(p.files), p.effectiveMBps]) },
          { name: t(c.serNoFail), kind: 'control', dash: true, points: sweepClean.map((p) => [Math.log2(p.files), p.effectiveMBps]) },
        ]}
      />
      <h4>{t(c.tlTitle, { n: lanes })}</h4>
      <Legend kinds={['data', 'fault']} extra={<span className="kind k-control">{t(c.lgLat)}</span>} />
      <Timeline testId="st-timeline" ariaLabel={t(c.tlAria)} lanes={Array.from({ length: lanes }, (_, i) => ({ id: `s${i}`, label: `stream ${i}` }))} segs={segs} tMax={tMax} unit="s" selected={sel} onSelect={setSel} />
      {!drawnAll && <Callout>{t(c.tlTrunc, { n: shown.length })}</Callout>}
      <DataTable
        compact
        caption={t(c.tableCap)}
        head={[t(c.hFiles), t(c.hSize), t(c.hEff), t(c.hOver), t(c.hWall), t(c.hGet), t(c.hFail), t(c.hReread)]}
        rows={sweep.map((p) => [p.files === files ? <strong key="f">{`▶ ${num(p.files, 0)}`}</strong> : num(p.files, 0), size(p.fileMB * 1e6), num(p.effectiveMBps, 0), pct(p.overheadShare), num(p.wallS, 1), num(p.getRequests, 0), p.failures, size(p.rereadMB * 1e6)])}
      />
    </LabFrame>
  );
}
