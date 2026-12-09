import { useMemo } from 'react';
import { l, num, pct, useT } from '@/app/i18n';
import { enumF, numF, useLabConfig } from '@/app/labconfig';
import { gpuCost, mfu, modelFlopsPerToken, scalingCurve, trainFlops6PT, type ScalingInput } from '@/engine/capacity';
import { Callout, DataTable, NumField, Rich, Segmented, Stat, Stats } from '@/ui/basic';
import { LineChart, StackBar } from '@/ui/charts';
import { LabFrame } from '@/ui/LabFrame';

const SCHEMA = {
  mode: enumF(['strong', 'weak'] as const, 'strong'),
  gpus: numF(1, 64, 16, true),
  globalK: numF(8, 1024, 64),
  perDevK: numF(1, 64, 8),
  paramsB: numF(0.1, 70, 1),
  peakT: numF(10, 2000, 200),
  kernelEff: numF(0.05, 1, 0.5),
  fixedMs: numF(0, 200, 20),
  bytesPerParam: numF(1, 8, 4, true),
  bandwidthGB: numF(5, 400, 50),
  latencyMs: numF(0, 5, 0.5),
  overlap: numF(0, 1, 0.5),
  recompute: numF(0, 1, 0),
  trainB: numF(1, 10000, 100),
  price: numF(0, 100, 0),
};

const c = {
  title: l('容量与扩展：加 GPU 后吞吐为什么不按比例增加', 'Capacity and scaling: why throughput does not grow in proportion to GPUs'),
  intro: l('先说清固定的是什么：**strong scaling** 固定 global batch，**weak scaling** 固定每设备 batch。两者回答不同的问题，曲线不混在一起。step 时间由三个显式分量相加：计算、固定开销、暴露的通信。', 'First say what is held fixed: **strong scaling** fixes the global batch, **weak scaling** fixes the per-device batch. They answer different questions and their curves are never mixed. Step time is the sum of three explicit components: compute, fixed overhead and exposed communication.'),
  mode: l('扩展方式', 'Scaling mode'),
  strong: l('Strong：固定 global batch', 'Strong: fixed global batch'),
  weak: l('Weak：固定每设备 batch', 'Weak: fixed per-device batch'),
  gpus: l('GPU 数（DP replicas）', 'GPUs (DP replicas)'),
  globalK: l('Global batch（固定）', 'Global batch (fixed)'),
  perDevK: l('每设备 batch（固定）', 'Per-device batch (fixed)'),
  ktok: l('千 token / step', 'k tokens / step'),
  paramsB: l('参数量 P', 'Parameters P'),
  billion: l('十亿', 'billion'),
  peakT: l('Teaching GPU 标称峰值（训练所用精度）', 'Teaching GPU stated peak (at the training precision)'),
  kernelEff: l('计算阶段达到峰值的比例', 'Share of peak reached while computing'),
  kernelHint: l('计算时间/token = 6P ÷ (峰值 × 该比例)', 'compute time/token = 6P ÷ (peak × this share)'),
  fixedMs: l('每 step 固定开销（optimizer、启动等）', 'Fixed cost per step (optimizer, launch…)'),
  bytesPerParam: l('每参数同步的梯度字节', 'Gradient bytes synchronised per parameter'),
  bandwidth: l('链路带宽', 'Link bandwidth'),
  latency: l('每跳延迟', 'Latency per hop'),
  overlap: l('被 backward 遮住的通信比例', 'Share of communication hidden behind backward'),
  recompute: l('重计算的 forward 比例（只影响 HFU）', 'Share of forward recomputed (affects HFU only)'),
  trainB: l('训练 token 总量 T', 'Training tokens T'),
  price: l('GPU-hour 单价（自行输入，0 = 不估算）', 'Price per GPU-hour (your input, 0 = no estimate)'),
  currency: l('你的货币 / GPU·h', 'your currency / GPU·h'),
  sStep: l('Step time', 'Step time'),
  sTps: l('tokens/s（slots）', 'tokens/s (slots)'),
  sSpeedup: l('Speedup（相对 1 GPU）', 'Speedup (vs 1 GPU)'),
  sSpeedStrong: l('step(1) ÷ step(n)', 'step(1) ÷ step(n)'),
  sSpeedWeak: l('吞吐(n) ÷ 吞吐(1)', 'throughput(n) ÷ throughput(1)'),
  sEff: l('效率 = speedup ÷ n', 'Efficiency = speedup ÷ n'),
  sMfu: l('MFU', 'MFU'),
  sMfuNote: l('6P × tokens/s ÷ (n × 峰值)', '6P × tokens/s ÷ (n × peak)'),
  sHfu: l('HFU（计入重计算）', 'HFU (counts recomputation)'),
  sGlobal: l('Global batch', 'Global batch'),
  sPerDev: l('每设备 batch', 'Per-device batch'),
  tok: l('tokens', 'tokens'),
  sFlops: l('训练量 F ≈ 6PT', 'Training compute F ≈ 6PT'),
  sHours: l('训练时长', 'Wall-clock time'),
  sGpuH: l('GPU 小时', 'GPU hours'),
  sCost: l('GPU 费用', 'GPU cost'),
  costNote: l('仅 单价 × GPU 小时；不含存储、网络、CPU', 'price × GPU hours only; excludes storage, network, CPU'),
  noPrice: l('未输入单价', 'no price entered'),
  chart: l('Speedup 随 GPU 数变化（{mode}）', 'Speedup against GPU count ({mode})'),
  xLabel: l('GPU 数', 'GPUs'),
  yLabel: l('speedup', 'speedup'),
  sModel: l('模型预测', 'model'),
  sIdeal: l('线性（理想）', 'linear (ideal)'),
  stack: l('n = {n} 时一个 step 的构成', 'One step at n = {n}'),
  pCompute: l('计算', 'Compute'),
  pFixed: l('固定开销', 'Fixed cost'),
  pComm: l('暴露的通信', 'Exposed communication'),
  hN: l('GPU', 'GPUs'),
  hGlobal: l('Global batch (tokens)', 'Global batch (tokens)'),
  hPer: l('每设备 (tokens)', 'Per device (tokens)'),
  hCompute: l('计算 ms', 'Compute ms'),
  hFixed: l('固定 ms', 'Fixed ms'),
  hComm: l('暴露通信 ms', 'Exposed comm ms'),
  hStep: l('Step ms', 'Step ms'),
  hTps: l('tokens/s', 'tokens/s'),
  hSpeed: l('Speedup', 'Speedup'),
  hEff: l('效率', 'Efficiency'),
  hMfu: l('MFU', 'MFU'),
  tableCap: l('各 GPU 数下的分量（{mode}；教学模型预测）', 'Components by GPU count ({mode}; teaching-model prediction)'),
  rStrong: l('**Strong scaling**（global batch 固定 {global} tokens）：1 → {n} GPU，每设备 batch 缩到 1/{n}，计算从 {c1} ms 降到 **{cn} ms**；但固定开销 {fixed} ms 和暴露的通信 **{comm} ms** 不随之缩小，现在占 step 的 **{share}**。所以 step 只快了 **{speedup}×**，效率 {eff}；tokens/s 从 {tps1} 到 {tps}。', '**Strong scaling** (global batch fixed at {global} tokens): from 1 to {n} GPUs the per-device batch shrinks to 1/{n} and compute falls from {c1} ms to **{cn} ms**; but the fixed cost of {fixed} ms and the exposed communication of **{comm} ms** do not shrink, and are now **{share}** of the step. So the step is only **{speedup}×** faster, efficiency {eff}; tokens/s goes from {tps1} to {tps}.'),
  rWeak: l('**Weak scaling**（每设备 batch 固定 {per} tokens）：1 → {n} GPU，global batch 涨到 {global} tokens，每设备计算不变（{cn} ms）；新增的是暴露的通信 **{comm} ms**（1 GPU 时为 0）。吞吐变为 **{speedup}×**，效率 {eff}。注意：global batch 变了，一个 optimizer step 的含义也变了——吞吐更高不等于达到同一 loss 更快。', '**Weak scaling** (per-device batch fixed at {per} tokens): from 1 to {n} GPUs the global batch grows to {global} tokens and per-device compute is unchanged ({cn} ms); what is new is the exposed communication of **{comm} ms** (0 with one GPU). Throughput becomes **{speedup}×**, efficiency {eff}. Note that the global batch changed, so an optimizer step no longer means the same thing — higher throughput is not the same as reaching a given loss sooner.'),
  rMfu: l('MFU 从 1 GPU 的 {mfu1} 变为 **{mfu}**：在本模型里 MFU = 计算阶段效率（{keff}）× 计算占 step 的比例（{cshare}）。设备级 "GPU utilization" 不会反映这一点——只要窗口内有 kernel 在跑（包括等 collective 的忙等）它就可以很高。', 'MFU goes from {mfu1} with one GPU to **{mfu}**: in this model MFU = compute-phase efficiency ({keff}) × the compute share of the step ({cshare}). A device-level "GPU utilization" counter would not show this — it can be high whenever some kernel runs during the sampling window, busy-waiting on a collective included.'),
  rHfu: l('重计算 {re} 的 forward 后，HFU = {hfu}，高于 MFU：硬件做了更多 FLOPs，但模型没有因此多训练 token。两个口径不能混用。', 'With {re} of the forward recomputed, HFU = {hfu}, above MFU: the hardware does more FLOPs, but the model trains no more tokens for it. The two conventions must not be mixed.'),
  rCap: l('按 F ≈ 6PT，P = {p}、T = {t} 约需 **{flops} FLOPs**；以当前 {tps} tokens/s 需 {hours} 小时、{gpuh} GPU 小时。', 'By F ≈ 6PT, P = {p} and T = {t} need about **{flops} FLOPs**; at the current {tps} tokens/s that is {hours} hours and {gpuh} GPU hours.'),
  rCost: l('按你输入的单价，GPU 费用约 **{cost}**（不含存储、网络、CPU，也不含排队、失败重跑和空闲）。', 'At the price you entered the GPU cost is about **{cost}** (excluding storage, network and CPU, and excluding queueing, failed runs and idle time).'),
  mixWarn: l('不要把两种模式的数字放进同一句话：strong 的 speedup 是「同一份工作快了多少」，weak 的是「每秒多做了多少工作」。', 'Do not put numbers from the two modes into one sentence: strong-scaling speedup is "how much faster the same work gets done", weak-scaling speedup is "how much more work gets done per second".'),
  a1: l('step = 计算 + 固定开销 + 暴露的通信。计算 = 每设备 token 数 × 6P ÷ (峰值 × 计算阶段效率)；通信按 ring all-reduce 教学模型：2(n−1) 跳延迟 + 2(n−1)/n × 梯度字节 ÷ 带宽，再乘 (1 − 重叠比例)。', 'step = compute + fixed cost + exposed communication. Compute = per-device tokens × 6P ÷ (peak × compute-phase efficiency); communication follows a teaching model of ring all-reduce: 2(n−1) hops of latency + 2(n−1)/n × gradient bytes ÷ bandwidth, times (1 − overlap).'),
  a2: l('未建模：straggler 与同步等待、数据供给、小 batch 时计算效率下降、内存上限、PP / TP、拓扑。这些通常让真实扩展性比这里更差；慢 rank 的影响见 Rank 时间线面板。', 'Not modelled: stragglers and synchronisation wait, data supply, lower compute efficiency at small batches, memory limits, PP / TP, topology. They usually make real scaling worse than shown here; for a slow rank see the rank-timeline panel.'),
  a3: l('F ≈ 6PT 是 dense Transformer 的粗估：每 token forward 约 2P、backward 约为其两倍；忽略了随上下文长度增长的 attention 项，P 应取非 embedding 参数量；不能无条件用于 MoE 或任意模型。', 'F ≈ 6PT is a rough estimate for a dense Transformer: about 2P per token forward and twice that backward; it drops the attention term that grows with context length, P should be the non-embedding parameter count, and it does not carry over unchanged to MoE or arbitrary models.'),
  a4: l('MFU 的口径：model FLOPs 取 6P/token；峰值是虚构的 Teaching GPU 在训练所用精度下的标称值（可编辑）；GPU 数为参与训练的全部设备。它不同于设备的 "GPU utilization" 计数器，也不同于计入重计算的 HFU。', 'MFU convention: model FLOPs are 6P per token; the peak is the stated value of the fictional Teaching GPU at the training precision (editable); the GPU count is every device in the job. It differs from the device "GPU utilization" counter and from HFU, which counts recomputation.'),
  a5: l('费用只是 你输入的单价 × GPU 小时。本站不抓取、不内置任何真实价格。', 'Cost is only your price × GPU hours. This site neither fetches nor embeds any real price.'),
};

const sci = (x: number) => {
  if (!Number.isFinite(x) || x <= 0) return '0';
  const e = Math.floor(Math.log10(x));
  return `${num(x / 10 ** e, 2)}e${e}`;
};

export default function Scaling() {
  const t = useT();
  const lab = useLabConfig('f.scaling', '/labs/f/scaling', SCHEMA);
  const { cfg, set } = lab;
  const P = cfg.paramsB * 1e9;
  const peak = cfg.peakT * 1e12;
  const input: ScalingInput = useMemo(
    () => ({
      mode: cfg.mode,
      batchTokens: (cfg.mode === 'strong' ? cfg.globalK : cfg.perDevK) * 1000,
      computeMsPerToken: (modelFlopsPerToken(P) / (peak * cfg.kernelEff)) * 1000,
      fixedMs: cfg.fixedMs,
      gradBytes: P * cfg.bytesPerParam,
      bandwidth: cfg.bandwidthGB * 1e9,
      latencyMs: cfg.latencyMs,
      overlap: cfg.overlap,
    }),
    [cfg, P, peak],
  );
  const counts = useMemo(() => [...new Set([1, 2, 4, 8, 16, 32, 64, cfg.gpus])].sort((a, b) => a - b), [cfg.gpus]);
  const curve = useMemo(() => scalingCurve(input, counts), [input, counts]);
  const one = curve[0];
  const cur = curve.find((p) => p.gpus === cfg.gpus)!;
  const mfuOf = (tps: number, n: number) => mfu({ params: P, tokensPerSec: tps, gpus: n, peakFlopsPerGpu: peak, recomputeFraction: cfg.recompute });
  const m1 = mfuOf(one.tokensPerSec, 1);
  const mn = mfuOf(cur.tokensPerSec, cur.gpus);
  const T = cfg.trainB * 1e9;
  const cost = gpuCost(T, cur.tokensPerSec, cur.gpus, cfg.price);
  const modeName = t(cfg.mode === 'strong' ? c.strong : c.weak);
  const vars = {
    n: cur.gpus,
    global: num(cur.globalBatchTokens, 0),
    per: num(cur.perDeviceTokens, 0),
    c1: num(one.computeMs, 1),
    cn: num(cur.computeMs, 1),
    fixed: num(cur.fixedMs, 1),
    comm: num(cur.exposedCommMs, 1),
    share: pct((cur.fixedMs + cur.exposedCommMs) / cur.stepMs),
    speedup: num(cur.speedup, 2),
    eff: pct(cur.efficiency),
    tps1: num(one.tokensPerSec, 0),
    tps: num(cur.tokensPerSec, 0),
    mfu1: pct(m1.mfu),
    mfu: pct(mn.mfu),
    hfu: pct(mn.hfu),
    keff: pct(cfg.kernelEff, 0),
    cshare: pct(cur.computeMs / cur.stepMs),
    re: pct(cfg.recompute, 0),
    p: sci(P),
    t: sci(T),
    flops: sci(trainFlops6PT(P, T)),
    hours: num(cost.hours, 1),
    gpuh: num(cost.gpuHours, 0),
    cost: num(cost.cost, 0),
  };
  return (
    <LabFrame
      id="f.scaling"
      title={c.title}
      intro={c.intro}
      assumptions={[c.a1, c.a2, c.a3, c.a4, c.a5]}
      config={lab}
      controls={
        <>
          <Segmented label={t(c.mode)} value={cfg.mode} onChange={(v) => set({ mode: v })} testId="f-sc-mode" options={[{ value: 'strong', label: t(c.strong) }, { value: 'weak', label: t(c.weak) }]} />
          <NumField label={t(c.gpus)} value={cfg.gpus} min={1} max={64} onChange={(v) => set({ gpus: v })} testId="f-sc-gpus" />
          {cfg.mode === 'strong' ? <NumField label={t(c.globalK)} value={cfg.globalK} min={8} max={1024} step={8} unit={t(c.ktok)} onChange={(v) => set({ globalK: v })} testId="f-sc-global" /> : <NumField label={t(c.perDevK)} value={cfg.perDevK} min={1} max={64} unit={t(c.ktok)} onChange={(v) => set({ perDevK: v })} testId="f-sc-perdev" />}
          <NumField label={t(c.paramsB)} value={cfg.paramsB} min={0.1} max={70} step={0.1} unit={t(c.billion)} onChange={(v) => set({ paramsB: v })} testId="f-sc-params" />
          <NumField label={t(c.peakT)} value={cfg.peakT} min={10} max={2000} step={10} unit="TFLOP/s" onChange={(v) => set({ peakT: v })} testId="f-sc-peak" />
          <NumField label={t(c.kernelEff)} value={cfg.kernelEff} min={0.05} max={1} step={0.05} hint={t(c.kernelHint)} onChange={(v) => set({ kernelEff: v })} />
          <NumField label={t(c.fixedMs)} value={cfg.fixedMs} min={0} max={200} step={5} unit="ms" onChange={(v) => set({ fixedMs: v })} testId="f-sc-fixed" />
          <NumField label={t(c.bandwidth)} value={cfg.bandwidthGB} min={5} max={400} step={5} unit="GB/s" onChange={(v) => set({ bandwidthGB: v })} testId="f-sc-bandwidth" />
          <NumField label={t(c.latency)} value={cfg.latencyMs} min={0} max={5} step={0.1} unit="ms" onChange={(v) => set({ latencyMs: v })} />
          <NumField label={t(c.overlap)} value={cfg.overlap} min={0} max={1} step={0.05} onChange={(v) => set({ overlap: v })} testId="f-sc-overlap" />
          <NumField label={t(c.bytesPerParam)} value={cfg.bytesPerParam} min={1} max={8} unit="B" onChange={(v) => set({ bytesPerParam: v })} />
          <NumField label={t(c.recompute)} value={cfg.recompute} min={0} max={1} step={0.1} onChange={(v) => set({ recompute: v })} testId="f-sc-recompute" />
          <NumField label={t(c.trainB)} value={cfg.trainB} min={1} max={10000} unit={`${t(c.billion)} tokens`} onChange={(v) => set({ trainB: v })} />
          <NumField label={t(c.price)} value={cfg.price} min={0} max={100} step={0.1} unit={t(c.currency)} onChange={(v) => set({ price: v })} testId="f-sc-price" />
        </>
      }
      result={
        <div data-testid="f-sc-result">
          <p>
            <Rich s={cfg.mode === 'strong' ? c.rStrong : c.rWeak} vars={vars} />
          </p>
          <p>
            <Rich s={c.rMfu} vars={vars} />
            {cfg.recompute > 0 && (
              <>
                {' '}
                <Rich s={c.rHfu} vars={vars} />
              </>
            )}
          </p>
          <p>
            <Rich s={c.rCap} vars={vars} />
            {cfg.price > 0 && (
              <>
                {' '}
                <Rich s={c.rCost} vars={vars} />
              </>
            )}
          </p>
        </div>
      }
    >
      <Stats>
        <Stat label={t(c.sGlobal)} value={num(cur.globalBatchTokens, 0)} unit={t(c.tok)} note={`${t(c.sPerDev)}: ${num(cur.perDeviceTokens, 0)}`} testId="f-sc-batch" />
        <Stat label={t(c.sStep)} value={num(cur.stepMs, 1)} unit="ms" testId="f-sc-step" />
        <Stat label={t(c.sTps)} value={num(cur.tokensPerSec, 0)} testId="f-sc-tps" />
        <Stat label={t(c.sSpeedup)} value={`${num(cur.speedup, 2)}×`} note={t(cfg.mode === 'strong' ? c.sSpeedStrong : c.sSpeedWeak)} testId="f-sc-speedup" />
        <Stat label={t(c.sEff)} value={pct(cur.efficiency)} tone={cur.efficiency < 0.7 ? 'warn' : 'good'} testId="f-sc-eff" />
        <Stat label={t(c.sMfu)} value={pct(mn.mfu)} note={t(c.sMfuNote)} testId="f-sc-mfu" />
        {cfg.recompute > 0 && <Stat label={t(c.sHfu)} value={pct(mn.hfu)} testId="f-sc-hfu" />}
        <Stat label={t(c.sFlops)} value={sci(trainFlops6PT(P, T))} unit="FLOPs" testId="f-sc-flops" />
        <Stat label={t(c.sHours)} value={num(cost.hours, 1)} unit="h" note={`${t(c.sGpuH)}: ${num(cost.gpuHours, 0)}`} testId="f-sc-hours" />
        <Stat label={t(c.sCost)} value={cfg.price > 0 ? num(cost.cost, 0) : '—'} note={cfg.price > 0 ? t(c.costNote) : t(c.noPrice)} testId="f-sc-cost" />
      </Stats>
      <h4>{t(c.stack, { n: cur.gpus })}</h4>
      <StackBar testId="f-sc-stack" format={(v) => `${num(v, 1)} ms`} parts={[{ label: t(c.pCompute), value: cur.computeMs, kind: 'compute' }, { label: t(c.pFixed), value: cur.fixedMs, kind: 'control' }, { label: t(c.pComm), value: cur.exposedCommMs, kind: 'comm' }]} />
      <h4>{t(c.chart, { mode: modeName })}</h4>
      <LineChart testId="f-sc-chart" ariaLabel={t(c.chart, { mode: modeName })} xLabel={t(c.xLabel)} yLabel={t(c.yLabel)} cursorX={cur.gpus} series={[{ name: t(c.sModel), points: curve.map((p) => [p.gpus, p.speedup]), kind: 'compute' }, { name: t(c.sIdeal), points: curve.map((p) => [p.gpus, p.gpus]), kind: 'wait', dash: true }]} />
      <DataTable
        compact
        caption={t(c.tableCap, { mode: modeName })}
        head={[t(c.hN), t(c.hGlobal), t(c.hPer), t(c.hCompute), t(c.hFixed), t(c.hComm), t(c.hStep), t(c.hTps), t(c.hSpeed), t(c.hEff), t(c.hMfu)]}
        rows={curve.map((p) => [p.gpus === cur.gpus ? <strong>{p.gpus}</strong> : p.gpus, num(p.globalBatchTokens, 0), num(p.perDeviceTokens, 0), num(p.computeMs, 1), num(p.fixedMs, 1), num(p.exposedCommMs, 1), num(p.stepMs, 1), num(p.tokensPerSec, 0), `${num(p.speedup, 2)}×`, pct(p.efficiency), pct(mfuOf(p.tokensPerSec, p.gpus).mfu)])}
      />
      <Callout tone="info">{t(c.mixWarn)}</Callout>
    </LabFrame>
  );
}
