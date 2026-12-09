import { useState } from 'react';
import { l, useT, type L } from '@/app/i18n';
import { Legend, Rich, type KindId } from '@/ui/basic';

type View = 'data' | 'control' | 'physical' | 'fault';

const NODES: { id: string; title: L; sub: L; chapter: string; res: number }[] = [
  { id: 'raw', title: l('Raw sources', 'Raw sources'), sub: l('原始来源', 'crawl, repos, notes'), chapter: 'c01', res: 0 },
  { id: 'ingest', title: l('Ingestion', 'Ingestion'), sub: l('解析 / 提取', 'parse / extract'), chapter: 'c02', res: 1 },
  { id: 'curate', title: l('Curation', 'Curation'), sub: l('过滤 / 去重', 'filter / dedup'), chapter: 'c02', res: 1 },
  { id: 'token', title: l('Tokenize · pack', 'Tokenize · pack'), sub: l('packing / mixing', 'packing / mixing'), chapter: 'c03', res: 1 },
  { id: 'release', title: l('Dataset release', 'Dataset release'), sub: l('不可变 + manifest', 'immutable + manifest'), chapter: 'c01', res: 0 },
  { id: 'loader', title: l('Runtime loading', 'Runtime loading'), sub: l('fetch → batch', 'fetch → batch'), chapter: 'c04', res: 3 },
  { id: 'train', title: l('Training compute', 'Training compute'), sub: l('forward / backward', 'forward / backward'), chapter: 'c07', res: 4 },
  { id: 'ckpt', title: l('Checkpoint · eval', 'Checkpoint · eval'), sub: l('产物', 'artifacts'), chapter: 'c06', res: 5 },
];
const RES: L[] = [l('Object storage', 'Object storage'), l('CPU 批处理集群', 'CPU batch cluster'), l('Local NVMe cache', 'Local NVMe cache'), l('Host CPU + memory', 'Host CPU + memory'), l('GPU + HBM', 'GPU + HBM'), l('Checkpoint store', 'Checkpoint store')];

const VIEWS: { id: View; label: L; kinds: KindId[]; text: L[] }[] = [
  {
    id: 'data',
    label: l('数据流', 'Data flow'),
    kinds: ['data', 'compute'],
    text: [
      l('数据从原始来源经解析、筛选与去重、tokenization / packing / mixing，发布为不可变的 dataset release；训练时由 runtime loader 取出，进入 GPU 计算，产生 checkpoint 与评测产物。', 'Data moves from raw sources through parsing, filtering and dedup, then tokenization, packing and mixing, and is published as an immutable dataset release; at training time the runtime loader reads it into GPU computation, which produces checkpoints and evaluation artifacts.'),
      l('这是一张逻辑地图。实际系统中某些环节可以在线执行（例如训练时才 tokenize）、合并或换序。', 'This is a logical map. In real systems some stages run online (for example tokenizing at training time), are merged, or change order.'),
    ],
  },
  {
    id: 'control',
    label: l('控制关系', 'Control'),
    kinds: ['control', 'data'],
    text: [
      l('**Control plane** 不是“清洗之后、GPU 之前”的一个盒子。它贯穿数据作业和训练作业：配置、身份与访问、配额、排队、资源分配、作业生命周期、追踪、恢复和产物管理。', 'The **control plane** is not a box "after cleaning and before the GPUs". It spans data jobs and training jobs alike: configuration, identity and access, quota, queueing, resource allocation, job lifecycle, tracking, recovery and artifact management.'),
      l('**Distributed training runtime** 是执行层：rank、process group、数据与模型分片、collective、计算与通信的重叠。平台决定作业能不能跑、在哪跑；runtime 决定每一步梯度怎么算出来。', 'The **distributed training runtime** is the execution layer: ranks, process groups, data and model shards, collectives, and overlap of compute with communication. The platform decides whether and where a job runs; the runtime decides how each gradient step is computed.'),
    ],
  },
  {
    id: 'physical',
    label: l('物理资源', 'Physical resources'),
    kinds: ['data', 'compute'],
    text: [
      l('同一条逻辑路径落在不同的物理资源上：对象存储保存原始数据与 release；CPU 集群做离线加工；训练节点上依次经过本地 NVMe 缓存、host 内存、GPU 显存（HBM）；checkpoint 写回持久存储。', 'The same logical path lands on different physical resources: object storage holds raw data and releases; a CPU cluster does offline processing; on a training node data passes local NVMe cache, host memory and GPU memory (HBM); checkpoints are written back to durable storage.'),
      l('每一层的容量、带宽和延迟差几个数量级，瓶颈可以出现在其中任何一层。', 'Capacity, bandwidth and latency differ by orders of magnitude between layers, and the bottleneck can sit in any of them.'),
    ],
  },
  {
    id: 'fault',
    label: l('故障传播', 'Fault propagation'),
    kinds: ['fault', 'wait'],
    text: [
      l('**数据问题向下游静默传播**：一个错误的去重或过滤配置进入 release 后，所有使用这个 release 的训练都会带着它，训练本身不会报错。', '**Data faults travel downstream silently**: a wrong dedup or filter setting, once in a release, is carried by every run that uses the release, and training raises no error.'),
      l('**供给不足表现为 GPU 等待**：远端读取或 CPU 解码跟不上时，症状出现在 GPU 上，原因在上游。', '**Under-supply shows up as GPU waiting**: when remote reads or CPU decode fall behind, the symptom is on the GPU and the cause is upstream.'),
      l('**局部变慢被同步点放大**：一个 rank 变慢，其他 rank 在 collective 处等待；超时报在别处，不代表原因在网络。', '**A local slowdown is amplified at synchronisation points**: one slow rank makes the others wait at a collective; a timeout reported elsewhere does not mean the network is at fault.'),
      l('**节点故障回滚到最近一个已提交的 checkpoint**：之后的步要重做，写了一半的 checkpoint 不能用。', '**A node failure rolls back to the last committed checkpoint**: later steps are redone, and a half-written checkpoint cannot be used.'),
    ],
  },
];

const W = 1000;
const NW = 112;
const NH = 52;
const nx = (i: number) => 8 + i * 124;
const NY = 150;

export function SystemMap() {
  const t = useT();
  const [view, setView] = useState<View>('data');
  const v = VIEWS.find((x) => x.id === view)!;
  const mid = (i: number) => nx(i) + NW / 2;
  return (
    <div className="map" data-testid="system-map">
      <div className="seg" role="group" aria-label={t(l('地图视图', 'Map view'))} style={{ marginBottom: 10 }}>
        {VIEWS.map((x) => (
          <button key={x.id} type="button" aria-pressed={view === x.id} onClick={() => setView(x.id)} data-testid={`map-${x.id}`}>
            {t(x.label)}
          </button>
        ))}
      </div>
      <Legend kinds={v.kinds} />
      <svg viewBox={`0 0 ${W} ${view === 'physical' ? 330 : 300}`} role="group" aria-label={t(l('系统地图', 'System map'))}>
        <defs>
          <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill="context-stroke" />
          </marker>
        </defs>
        {/* control plane band */}
        <g opacity={view === 'control' ? 1 : 0.45}>
          <rect x={8} y={14} width={W - 16} height={64} rx={10} className="band" />
          <text x={22} y={38} className="band-label">
            Control plane
          </text>
          <text x={22} y={60} className="node sub" style={{ fill: 'var(--lab-muted)', fontSize: 11 }}>
            {t(l('配置 · 身份与访问 · 配额 · 排队 · 资源分配 · 作业生命周期 · 追踪 · 恢复 · 产物管理', 'config · identity & access · quota · queueing · allocation · job lifecycle · tracking · recovery · artifacts'))}
          </text>
        </g>
        {view === 'control' && [1, 2, 3, 5, 6, 7].map((i) => <line key={i} x1={mid(i)} y1={78} x2={mid(i)} y2={NY - 4} className="edge dash k-control" markerEnd="url(#arr)" />)}
        {/* runtime band */}
        <g opacity={view === 'control' ? 1 : 0.45}>
          <rect x={nx(5) - 6} y={NY + NH + 22} width={nx(7) - nx(5) + 70} height={52} rx={10} className="band" style={{ stroke: 'var(--k-comm)', fill: 'rgba(183,155,255,0.07)' }} />
          <text x={nx(5) + 6} y={NY + NH + 43} className="band-label" style={{ fill: 'var(--k-comm)' }}>
            Distributed training runtime
          </text>
          <text x={nx(5) + 6} y={NY + NH + 62} style={{ fill: 'var(--lab-muted)', fontSize: 10.5 }}>
            {t(l('rank · process group · 分片 · collective · 重叠', 'ranks · process groups · shards · collectives · overlap'))}
          </text>
        </g>
        {/* data edges */}
        {NODES.slice(0, -1).map((_, i) => (
          <line key={i} x1={nx(i) + NW} y1={NY + NH / 2} x2={nx(i + 1) - 2} y2={NY + NH / 2} className={`edge k-data`} opacity={view === 'data' || view === 'physical' ? 1 : 0.35} markerEnd="url(#arr)" />
        ))}
        {/* fault edges */}
        {view === 'fault' && (
          <g className="k-fault">
            <path d={`M${mid(2)},${NY - 2} C${mid(2)},${NY - 44} ${mid(6)},${NY - 44} ${mid(6)},${NY - 4}`} className="edge dash" markerEnd="url(#arr)" />
            <text x={(mid(2) + mid(6)) / 2} y={NY - 40} textAnchor="middle" style={{ fill: 'var(--k-fault)', fontSize: 11 }}>
              {t(l('静默的数据问题', 'silent data fault'))}
            </text>
            <path d={`M${mid(5)},${NY + NH + 2} C${mid(5)},${NY + NH + 20} ${mid(6) - 20},${NY + NH + 20} ${mid(6) - 20},${NY + NH + 4}`} className="edge" markerEnd="url(#arr)" />
            <path d={`M${mid(7)},${NY + NH + 2} C${mid(7)},${NY + NH + 20} ${mid(6) + 20},${NY + NH + 20} ${mid(6) + 20},${NY + NH + 4}`} className="edge" markerEnd="url(#arr)" />
            <text x={mid(5)} y={NY + NH + 16} textAnchor="end" style={{ fill: 'var(--k-fault)', fontSize: 11 }}>
              {t(l('饥饿', 'starvation'))}
            </text>
            <text x={mid(7) + 4} y={NY + NH + 16} style={{ fill: 'var(--k-fault)', fontSize: 11 }}>
              {t(l('回滚', 'rollback'))}
            </text>
          </g>
        )}
        {NODES.map((n, i) => (
          <a key={n.id} href={`#/learn/${n.chapter}`} className={`node ${i >= 6 ? 'k-compute' : 'k-data'}`} aria-label={`${t(n.title)} — ${t(n.sub)}`}>
            {i === 6 ? <rect x={nx(i)} y={NY} width={NW} height={NH} rx={26} /> : <rect x={nx(i)} y={NY} width={NW} height={NH} rx={4} />}
            <text x={mid(i)} y={NY + 22} textAnchor="middle">
              {t(n.title)}
            </text>
            <text x={mid(i)} y={NY + 39} textAnchor="middle" className="sub">
              {t(n.sub)}
            </text>
          </a>
        ))}
        {view === 'physical' &&
          RES.map((r, k) => {
            const x = 8 + k * 166;
            return (
              <g key={k}>
                <rect x={x} y={286} width={156} height={34} rx={4} style={{ fill: 'var(--lab-panel)', stroke: 'var(--lab-muted)' }} />
                <text x={x + 78} y={308} textAnchor="middle" style={{ fill: 'var(--lab-ink)', fontSize: 12 }}>
                  {t(r)}
                </text>
                {NODES.map((n, i) => (n.res === k ? <line key={i} x1={mid(i)} y1={NY + NH} x2={x + 78} y2={286} className="edge dash" style={{ stroke: 'var(--lab-muted)', strokeWidth: 1 }} /> : null))}
              </g>
            );
          })}
      </svg>
      <div className="map-list">
        {v.text.map((s, i) => (
          <p key={i}>
            <Rich s={s} />
          </p>
        ))}
        <p className="small" style={{ color: 'var(--lab-muted)' }}>{t(l('点击任一节点进入对应章节。形状区分类别：方形是数据环节，圆角是计算，虚线框是管理层与执行层。', 'Select a node to open its chapter. Shape marks the category: squares are data stages, the rounded node is computation, dashed frames are the management and execution layers.'))}</p>
      </div>
    </div>
  );
}
