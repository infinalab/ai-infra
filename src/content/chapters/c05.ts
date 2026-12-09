import { l } from '@/app/i18n';
import type { Chapter } from '../types';

/**
 * Chapter 05. Numbers in the worked examples are read from engine/platform.ts with its default scenario
 * (2 domains × 2 nodes × 4 Teaching GPUs); tests/platform.test.ts pins them.
 */
export const chapter: Chapter = {
  id: 'c05',
  n: 5,
  path: 'platform',
  title: l('作业与资源管理', 'Jobs and resource management'),
  question: l('从“提交一个训练请求”到“所有 GPU 开始算第一个 step”，中间有哪些不同的系统在做决定？它们各自回答什么问题？', 'Between "submit a training request" and "every GPU computes its first step", which different systems make decisions, and what question does each one answer?'),

  scenario: [
    l(
      '教学集群有 16 张 Teaching GPU，分成两个 topology domain（D0、D1），每个 domain 两个节点，每个节点 4 张。t = 2 分钟时，`atlas-pretrain` 提交：请求 8 张 GPU，gang（整组），拓扑要求 required（全部在同一个 domain）。集群看板显示此刻正好有 8 张空闲 GPU。作业却停在 Queued。',
      'The teaching cluster has 16 Teaching GPUs in two topology domains (D0, D1), two nodes per domain, four GPUs per node. At t = 2 min `atlas-pretrain` is submitted: 8 GPUs, gang (all-or-nothing), topology required (all in one domain). The dashboard shows exactly 8 free GPUs at that moment. The job nevertheless sits in Queued.',
    ),
    l(
      '提交者去问了三个人，得到三个答案：“工作流没触发吧，看看 DAG”“quota 不够，找管理员加”“训练框架起不来，换个 launcher”。三个答案指向三个不同的系统，而真正的原因在第四个地方：8 张空闲 GPU 是 D0 的 4 张加 D1 的 4 张。',
      'The submitter asks three people and gets three answers: "the workflow did not trigger, check the DAG", "not enough quota, ask an admin", "the training framework cannot start, try another launcher". The three answers point at three different systems, and the real cause sits in a fourth place: the 8 free GPUs are 4 in D0 plus 4 in D1.',
    ),
    l(
      '这一章先把这些职责拆开，再用一个可以单步执行的状态机和一个小集群，把“排队”这件事变成可以读出来的原因。',
      'This chapter first separates those responsibilities, then uses a steppable state machine and a small cluster to turn "queued" into a reason that can be read.',
    ),
  ],

  predict: {
    prompt: l(
      '8 张空闲 GPU 分布为 D0: 4、D1: 4。`atlas-pretrain` 需要 8 张，紧凑 placement 下跑 10 分钟。D0 的另一个作业在 t = 6 结束，届时 D0 会有 8 张空闲。如果把拓扑要求放宽成 preferred，作业可以在 t = 2 立刻跨两个 domain 启动，但跨 domain 通信使它慢 1.5 倍（教学假设）。哪种选择先完成？',
      'The 8 free GPUs are split D0: 4, D1: 4. `atlas-pretrain` needs 8 and runs 10 minutes with a compact placement. Another job in D0 ends at t = 6, after which D0 has 8 free. If the topology requirement is relaxed to preferred, the job can start at t = 2 across both domains, but cross-domain communication makes it 1.5× slower (a teaching assumption). Which choice finishes first?',
    ),
    options: [
      {
        label: l('立刻跨 domain 运行：早 4 分钟开始，一定早完成。', 'Run now across domains: it starts 4 minutes earlier, so it must finish earlier.'),
        correct: false,
        feedback: l('早开始不等于早完成。跨 domain 时有效时长是 10 × 1.5 = 15 分钟，t = 2 + 15 = 17 完成；等待方案是 t = 6 + 10 = 16。', 'Starting earlier is not finishing earlier. Spread out, the effective duration is 10 × 1.5 = 15 min, finishing at t = 2 + 15 = 17; waiting gives t = 6 + 10 = 16.'),
      },
      {
        label: l('等待紧凑 placement：t = 16 完成，比立刻运行的 t = 17 早 1 分钟。', 'Wait for the compact placement: it finishes at t = 16, one minute before running now at t = 17.'),
        correct: true,
        feedback: l('对。打平点是减速系数 1 + (6 − 2) / 10 = 1.4：系数高于它应当等，低于它应当立刻跑。把系数调到 1.2，立刻运行在 t = 14 完成，结论就反过来。这个系数是需要测量的量，不是常识。', 'Right. The break-even slowdown is 1 + (6 − 2) / 10 = 1.4: above it wait, below it run now. At 1.2 running now finishes at t = 14 and the conclusion flips. The factor is something to measure, not common sense.'),
      },
      {
        label: l('两者一样：总 GPU-分钟相同。', 'Both are the same: the total GPU-minutes are equal.'),
        correct: false,
        feedback: l('GPU-分钟并不相同：跨 domain 运行占用 8 × 15 = 120 GPU-分钟，紧凑运行是 8 × 10 = 80。慢下来的那部分时间是在等通信。', 'GPU-minutes are not equal: the spread run occupies 8 × 15 = 120 GPU-minutes, the compact one 8 × 10 = 80. The extra time is spent waiting on communication.'),
      },
      {
        label: l('都不行：应该先用 4 张 GPU 启动，等另外 4 张空出来再加入。', 'Neither: start with 4 GPUs and add the other 4 when they free up.'),
        correct: false,
        feedback: l('这要求作业是弹性的。同步训练的 world size 在启动时固定，gang 语义正是为了避免“只起一半”。在本模型里关闭 gang 后，作业以 4 张 GPU 跑 20 分钟，t = 22 才完成。', 'That needs an elastic job. Synchronous training fixes its world size at start, and gang semantics exist precisely to avoid "half started". In this model, with gang off, the job runs 20 minutes on 4 GPUs and finishes only at t = 22.'),
      },
    ],
  },

  panels: [
    {
      id: 'd.placement',
      task: l(
        '保持默认配置，按“单步”到 t = 2：记下空闲 GPU 总数和各 domain 的空闲数，以及焦点作业的排队原因。然后只改一个参数——把减速系数从 1.5 调到 1.2——看“两种选择”表格里哪一行先完成。最后把请求调到 12 张：排队原因变成了什么？',
        'Keep the defaults and step to t = 2: note the free GPUs in total and per domain, and the focus job\'s wait reason. Then change one parameter — the slowdown from 1.5 to 1.2 — and see which row of the "two choices" table finishes first. Finally raise the request to 12 GPUs: what does the wait reason become?',
      ),
    },
    {
      id: 'd.lifecycle',
      task: l(
        '选择“第二个 checkpoint 写到一半”故障，逐步播放。在 `ckpt_begin` 之后确认状态仍是 Running 且 `train` 仍被允许。到达 Failed 后，分别走 Resume 和 Retry 分支，比较“被重算的 step”。再选“第一个 checkpoint 提交之前”故障，自己按一下 `resume`：日志里写了什么？',
        'Choose the "half-way through the second checkpoint" failure and step through. After `ckpt_begin`, confirm that the state is still Running and `train` is still allowed. On reaching Failed, take the Resume and the Retry branch in turn and compare "steps computed again". Then choose the "before the first checkpoint commits" failure and press `resume` yourself: what does the log say?',
      ),
    },
  ],

  plain: [
    l(
      '“训练平台”不是一个系统，而是几层各管一件事的系统叠在一起。把它们混为一谈，是排查排队和启动问题时最常见的弯路。',
      'A "training platform" is not one system but several layers, each responsible for one thing. Treating them as one is the most common detour when investigating queueing and start-up problems.',
    ),
    l(
      '**工作流编排**管任务之间的依赖：数据 release 通过校验后才触发训练，训练结束后才跑评测，评测通过才发布。它的粒度是“任务”，时间尺度是分钟到天。**资源管理**管的是另一件事：这个作业现在能不能拿到它要的 GPU——排队、quota、优先级、抢占、多租户隔离，以及资源是否匹配（型号、数量、拓扑）。',
      '**Workflow orchestration** handles dependencies between tasks: training is triggered only after the data release passes validation, evaluation runs after training, release follows a passing evaluation. Its granularity is the task and its time scale is minutes to days. **Resource management** handles something else: whether this job can get the GPUs it asks for now — queueing, quota, priority, pre-emption, multi-tenant isolation, and whether resources match (type, count, topology).',
    ),
    l(
      '资源获准之后，**作业控制器**负责把“一个作业”变成一组 worker：创建它们、观察它们的状态、在失败时按策略重启。worker 进程起来以后，还需要 **launcher / rendezvous**：进程互相发现、交换地址、组成 process group，这之后它们才是“一个可以通信的训练任务”。再往里才是**训练框架**：执行模型、自动微分和并行算法，以毫秒为尺度协调每一步的 collective 通信。',
      'Once resources are granted, a **job controller** turns "one job" into a set of workers: it creates them, watches their state and restarts them by policy on failure. When the worker processes are up they still need a **launcher / rendezvous**: processes discover each other, exchange addresses and form process groups — only then are they "one training task that can communicate". Further in sits the **training framework**: it executes the model, automatic differentiation and the parallel algorithm, coordinating the collectives of each step at millisecond scale.',
    ),
    l(
      '贯穿所有层的是**记录**：tracking、artifact registry 与 metadata store 记下这次 run 用了哪版代码、哪个镜像、哪个 dataset release 和 tokenizer、什么并行配置和 seed，产出了哪些指标和 checkpoint。没有这份记录，后面任何“复现”“回滚”“对比”都无从谈起。',
      'Across all layers runs **record keeping**: tracking, an artifact registry and a metadata store note which code revision, image, dataset release and tokenizer the run used, with what parallelism configuration and seeds, and which metrics and checkpoints it produced. Without that record, no later "reproduce", "roll back" or "compare" is possible.',
    ),
    l(
      '所以“作业为什么还没跑”至少有四种完全不同的答案：工作流没触发它；它在队列里等准入；准入了但没有可行的 placement；worker 起来了但 rendezvous 没完成。四个问题由四类组件回答，证据也在四个不同的地方。',
      'So "why is the job not running yet" has at least four entirely different answers: the workflow did not trigger it; it waits in a queue for admission; it was admitted but no feasible placement exists; the workers are up but rendezvous has not completed. Four questions, answered by four kinds of component, with evidence in four different places.',
    ),
  ],

  deep: [
    {
      title: l('六种职责，以及它们各自不负责什么', 'Six responsibilities, and what each is not responsible for'),
      blocks: [
        {
          t: 'table',
          head: [l('职责', 'Responsibility'), l('回答的问题', 'Question answered'), l('粒度 / 时间尺度', 'Granularity / time scale'), l('常见实现举例', 'Examples of implementations'), l('它不负责', 'Not responsible for')],
          rows: [
            [l('工作流编排', 'Workflow orchestration'), l('这个任务的上游都完成了吗？失败后重跑哪一步？', 'Are this task\'s upstreams done? Which step reruns after a failure?'), l('任务；分钟–天', 'task; minutes–days'), l('Airflow 一类的 DAG 调度器', 'DAG schedulers such as Airflow'), l('GPU 排队、每步梯度同步', 'GPU queueing, per-step gradient sync')],
            [l('资源准入', 'Resource admission'), l('这个作业现在可以开始吗？', 'May this job start now?'), l('作业；秒–小时', 'job; seconds–hours'), l('Kubernetes 上的 Kueue；Slurm 的作业队列', 'Kueue on Kubernetes; Slurm\'s job queue'), l('任务间依赖、训练算法', 'task dependencies, the training algorithm')],
            [l('Pod / node placement', 'Pod / node placement'), l('每个 worker 落在哪个节点、哪些 GPU？', 'Which node and GPUs does each worker get?'), l('worker；秒', 'worker; seconds'), l('集群调度器（含拓扑感知）', 'the cluster scheduler (topology-aware)'), l('quota 策略、进程间通信', 'quota policy, inter-process communication')],
            [l('作业控制器', 'Job controller'), l('worker 都创建了吗？谁挂了？要不要重启？', 'Are all workers created? Which died? Restart?'), l('worker；秒–分钟', 'worker; seconds–minutes'), l('训练作业控制器 / operator；Ray Train 的 trainer', 'training-job controllers / operators; Ray Train\'s trainer'), l('决定从哪个 checkpoint 恢复是否一致', 'whether the state restored is consistent')],
            [l('Launcher / rendezvous / process groups', 'Launcher / rendezvous / process groups'), l('进程之间能互相通信了吗？', 'Can the processes talk to each other yet?'), l('进程；秒', 'process; seconds'), l('launcher 与框架的初始化例程', 'launchers and framework initialisation'), l('资源从哪里来', 'where the resources come from')],
            [l('训练框架 / 分布式 runtime', 'Training framework / distributed runtime'), l('这个 step 的前向、反向与同步怎么执行？', 'How are forward, backward and sync of this step executed?'), l('step；毫秒', 'step; milliseconds'), l('PyTorch 及其分布式组件', 'PyTorch and its distributed components'), l('作业排队、跨任务依赖', 'job queueing, cross-task dependencies')],
            [l('Tracking / registry / metadata', 'Tracking / registry / metadata'), l('这个模型是用什么、怎么产生的？', 'From what and how was this model produced?'), l('run；持久', 'run; durable'), l('MLflow 一类的 tracking 与 registry', 'tracking and registries such as MLflow'), l('让结果自动可复现', 'making results reproducible by itself')],
          ],
        },
        {
          t: 'note',
          s: l(
            '表中的工具只是举例，位置也是近似的：同一个工具可能跨两行，一个平台也完全可以不使用其中任何一个。Kueue 文档对自己的定位是：admission 决定一个 Job 何时可以开始，Workload 先进入 LocalQueue，它指向管理资源的 ClusterQueue。Ray Train 的文档用四个概念描述自己：training function、worker、scaling configuration 和把它们组合成分布式训练作业的 trainer。本站对其他工具不作 API 层面的陈述。',
            'The tools in the table are examples only and their rows are approximate: one tool may span two rows, and a platform may use none of them. The Kueue documentation positions itself thus: admission determines when a Job should start, and a Workload first enters a LocalQueue that points to a ClusterQueue managing resources. The Ray Train documentation describes itself with four concepts: training function, worker, scaling configuration, and a trainer that ties them into a distributed training job. This site makes no API-level statements about the other tools.',
          ),
        },
        {
          t: 'p',
          s: l(
            '判断一个问题属于哪一层，有一个实用的办法：问“谁持有这个状态”。任务依赖图在工作流引擎里；队列位置与 quota 用量在准入组件里；节点–GPU 绑定在调度器里；worker 存活状态在控制器里；rank 编号与 process group 在训练进程里；global step 与 optimizer 状态在训练框架的内存和 checkpoint 里。',
            'A practical way to decide which layer a problem belongs to is to ask "who holds this state". The task dependency graph lives in the workflow engine; queue position and quota usage in the admission component; node–GPU bindings in the scheduler; worker liveness in the controller; rank numbers and process groups in the training processes; global step and optimizer state in the framework\'s memory and its checkpoints.',
          ),
        },
      ],
    },
    {
      title: l('作业生命周期是一个显式状态机', 'The job lifecycle is an explicit state machine'),
      blocks: [
        {
          t: 'p',
          s: l(
            '本站把一个训练作业建模为八个状态：Submitted → Queued → Admitted → Initializing → Running → Completed / Failed / Cancelled。每个箭头对应一个由不同组件发出的事件，没有列出的转移一律被拒绝。',
            'This site models a training job with eight states: Submitted → Queued → Admitted → Initializing → Running → Completed / Failed / Cancelled. Each arrow corresponds to an event emitted by a different component, and any transition not listed is rejected.',
          ),
        },
        {
          t: 'table',
          head: [l('转移', 'Transition'), l('事件', 'Event'), l('由谁触发', 'Triggered by'), l('含义', 'Meaning')],
          rows: [
            [l('Submitted → Queued', 'Submitted → Queued'), l('`enqueue`', '`enqueue`'), l('提交入口', 'submission entry point'), l('请求通过校验，进入某个队列', 'the request is valid and enters a queue')],
            [l('Queued → Admitted', 'Queued → Admitted'), l('`admit`', '`admit`'), l('准入 / 调度', 'admission / scheduling'), l('quota 与 placement 都获准', 'quota and placement are both granted')],
            [l('Admitted → Initializing', 'Admitted → Initializing'), l('`start_init`', '`start_init`'), l('作业控制器', 'job controller'), l('创建 worker，开始 rendezvous', 'workers are created, rendezvous begins')],
            [l('Initializing → Running', 'Initializing → Running'), l('`workers_ready`', '`workers_ready`'), l('launcher / 训练进程', 'launcher / training processes'), l('所有 worker 就绪；恢复时状态已加载', 'every worker joined; state is loaded when resuming')],
            [l('Running → Completed', 'Running → Completed'), l('`finish`', '`finish`'), l('训练进程', 'training processes'), l('达到目标 step（未达到时被拒绝）', 'target step reached (rejected otherwise)')],
            [l('Admitted / Initializing / Running → Failed', 'Admitted / Initializing / Running → Failed'), l('`fail`', '`fail`'), l('控制器观察到故障', 'controller observes a failure'), l('节点或进程故障', 'a node or process failed')],
            [l('Failed → Queued（attempt + 1，step = 0）', 'Failed → Queued (attempt + 1, step = 0)'), l('`retry`', '`retry`'), l('重启策略或用户', 'restart policy or user'), l('从初始状态重来', 'start over from the initial state')],
            [l('Failed → Queued（attempt + 1，step = 已提交 checkpoint）', 'Failed → Queued (attempt + 1, step = committed checkpoint)'), l('`resume`', '`resume`'), l('重启策略或用户', 'restart policy or user'), l('没有已提交 checkpoint 时被拒绝', 'rejected when no committed checkpoint exists')],
            [l('任意非终态 → Cancelled', 'any non-terminal → Cancelled'), l('`cancel`', '`cancel`'), l('用户', 'user'), l('终态', 'terminal')],
          ],
        },
        {
          t: 'p',
          s: l(
            '有两点值得注意。第一，Retry 和 Resume 都回到 **Queued**，而不是直接回到 Running：新的 attempt 要重新排队、重新准入、重新 rendezvous，故障恢复的时间里有一大块是排队和初始化，不只是加载 checkpoint。第二，**checkpoint 不是一个作业状态**。`ckpt_begin` 和 `ckpt_commit` 前后作业一直是 Running，中间还可以继续 `train`：写 checkpoint 是与训练并发的活动。如果把它建成一个互斥的 Checkpointing 状态，就无法表达异步写入，也会让“写到一半时故障”这种最重要的情形没有位置。',
            'Two things deserve attention. First, both Retry and Resume return to **Queued**, not straight to Running: the new attempt queues again, is admitted again and goes through rendezvous again, so a large part of recovery time is queueing and initialisation, not just loading a checkpoint. Second, **checkpointing is not a job state**. The job is Running before and after `ckpt_begin` and `ckpt_commit`, and `train` continues in between: writing a checkpoint is an activity concurrent with training. Modelling it as an exclusive Checkpointing state could not express asynchronous writes and would leave no place for the most important case, a failure half-way through a write.',
          ),
        },
        {
          t: 'p',
          s: l(
            '带数字走一遍面板里的默认脚本（每个 `train` 事件 = 10 个 step，目标 60）：step 20 开始写 checkpoint，训练继续到 step 30 时它提交；step 40 开始写第二个，写到一半节点故障。此时已提交的是 step 20，未完成的是 step 40。Resume：新 attempt 从 step 20 开始，重算 20 个 step（40 − 20）。Retry：从 step 0 开始，重算 40 个 step。如果故障发生在第一个 checkpoint 提交之前，`resume` 会被状态机以 `no_committed_checkpoint` 拒绝，只剩 Retry。',
            'Walk the panel\'s default script with numbers (one `train` event = 10 steps, target 60): a checkpoint write starts at step 20 and commits while training has reached step 30; a second write starts at step 40 and the node fails half-way through. Committed: step 20; incomplete: step 40. Resume: the new attempt starts at step 20 and recomputes 20 steps (40 − 20). Retry: it starts at step 0 and recomputes 40. Had the failure come before the first commit, the state machine rejects `resume` with `no_committed_checkpoint`, leaving only Retry.',
          ),
        },
        {
          t: 'code',
          lang: 'text',
          kind: 'pseudocode',
          code: `apply(job, event):
  if event in {train, ckpt_begin, ckpt_commit}:        # activities, not transitions
      require job.state == Running
      train:       job.step += steps_per_event
      ckpt_begin:  require no write in progress; job.writing = job.step
      ckpt_commit: require a write in progress;  job.committed += job.writing; job.writing = none
      return
  to = TRANSITIONS[job.state][event]  or reject("illegal_transition")
  if event == finish and job.step < job.target: reject("target_not_reached")
  if event == resume and job.committed is empty: reject("no_committed_checkpoint")
  if event in {fail, cancel} and job.writing != none:
      job.incomplete += job.writing; job.writing = none   # files without a COMMIT marker
  if event == retry:  job.attempt += 1; job.step = 0
  if event == resume: job.attempt += 1; job.step = max(job.committed)
  job.state = to`,
          caption: l('本站状态机的转移规则（engine/platform.ts 的简化表述）。', 'Transition rules of this site\'s state machine (a simplified statement of engine/platform.ts).'),
        },
      ],
    },
    {
      title: l('准入与 placement：quota、gang、拓扑是三个独立的条件', 'Admission and placement: quota, gang and topology are three independent conditions'),
      blocks: [
        {
          t: 'p',
          s: l(
            '一个排队中的作业要启动，必须同时满足几个互相独立的条件。任何一个不满足，它都停在 Queued，而“空闲 GPU 总数”只和其中一个条件有关。',
            'A queued job starts only if several independent conditions all hold. If any one fails it stays Queued, and "free GPUs in total" relates to just one of them.',
          ),
        },
        {
          t: 'list',
          items: [
            l('**Quota**：组内已用 + 本次请求 ≤ 组的 quota。它是租户之间的公平与隔离约束，与集群此刻是否空闲无关。', '**Quota**: group usage + this request ≤ the group\'s quota. It is a fairness and isolation constraint between tenants, unrelated to whether the cluster is idle right now.'),
            l('**Gang（整组资源）**：要么所有 worker 同时拿到资源，要么一个都不启动。同步训练的每一步都需要全部 rank 参与，只起一半的作业只会占着 GPU 等待。', '**Gang**: either all workers get resources at once, or none starts. Every step of synchronous training needs all ranks, so a half-started job only holds GPUs while waiting.'),
            l('**拓扑**：worker 彼此的网络距离。Kueue 文档描述了两种写法：required 要求所有 pod 调度到同一拓扑域内；preferred 只是偏好，放不下时可分布到多个拓扑域。', '**Topology**: how far apart the workers are in the network. The Kueue documentation describes two forms: required puts all pods within one topology domain; preferred is a preference, and a workload that does not fit is admitted across several domains.'),
            l('**顺序策略**：谁先被考虑。本站的教学策略是按 priority 降序、提交时间、id；可选的 backfill 允许后面的小作业先跑。', '**Ordering policy**: who is considered first. This site\'s teaching policy orders by priority (descending), submit time and id; optional backfill lets smaller jobs further back run first.'),
          ],
        },
        {
          t: 'tex',
          tex: String.raw`\text{start}(j) \iff \underbrace{u_g + r_j \le Q_g}_{\text{quota}} \;\wedge\; \underbrace{\exists\, d:\; f_d \ge r_j}_{\text{required topology + gang}}`,
          where: [
            l('$r_j$：作业 $j$ 请求的 GPU 数（张）', '$r_j$: GPUs requested by job $j$'),
            l('$u_g$、$Q_g$：作业所在组 $g$ 当前已用的 GPU 数与 quota（张）', '$u_g$, $Q_g$: GPUs currently used by the job\'s group $g$, and its quota'),
            l('$f_d$：topology domain $d$ 内的空闲 GPU 数（张）', '$f_d$: free GPUs inside topology domain $d$'),
            l('拓扑为 preferred / none 时，第二项放宽为 $\\sum_d f_d \\ge r_j$', 'with topology preferred / none the second term relaxes to $\\sum_d f_d \\ge r_j$'),
          ],
        },
        {
          t: 'p',
          s: l(
            '用场景中的数字代入：$r = 8$；research 组 $u = 4$、$Q = 12$，quota 条件 $4 + 8 \\le 12$ 成立。$f_{D0} = 4$、$f_{D1} = 4$，$\\sum f = 8 \\ge 8$，但不存在 $f_d \\ge 8$ 的 domain。所以排队原因是 **topology**，不是 quota，也不是容量。t = 6 时 D0 的 `embed-batch` 结束，$f_{D0} = 8$，作业在同一分钟启动，t = 16 完成。把请求改成 12 张，quota 条件 $4 + 12 > 12$ 先不成立，原因就变成了 **quota**，直到 `sft-small` 在 t = 20 结束；此后原因又变回 topology，而且不会再解除——一个 domain 总共只有 8 张 GPU，required 的 12 张请求在这个集群上永远没有可行 placement。',
            'Substitute the scenario\'s numbers: $r = 8$; group research has $u = 4$, $Q = 12$, so the quota condition $4 + 8 \\le 12$ holds. $f_{D0} = 4$, $f_{D1} = 4$, $\\sum f = 8 \\ge 8$, but no domain has $f_d \\ge 8$. The wait reason is therefore **topology** — not quota, not capacity. At t = 6 `embed-batch` in D0 ends, $f_{D0} = 8$, the job starts in that minute and finishes at t = 16. Change the request to 12 and the quota condition $4 + 12 > 12$ fails first: the reason becomes **quota** until `sft-small` ends at t = 20; after that it turns back into topology for good — a domain holds only 8 GPUs in total, so a required request for 12 has no feasible placement on this cluster at all.',
          ),
        },
        {
          t: 'note',
          s: l(
            '这里的调度规则是本站的教学策略，不是任何真实调度器的算法。特别是：required 拓扑在初次准入无法满足时“继续排队”是本模型的设定；本站核对的 Kueue 文档页面没有说明这种情况下的行为。真实调度器还有抢占、预留、公平份额、碎片整理等机制，这里都没有建模。',
            'The scheduling rule here is this site\'s teaching policy, not the algorithm of any real scheduler. In particular, "keeps waiting" when required topology cannot be met at first admission is a choice of this model; the Kueue documentation page checked for this site does not state the behaviour in that case. Real schedulers also have pre-emption, reservations, fair shares, defragmentation and more, none of which is modelled here.',
          ),
        },
      ],
    },
    {
      title: l('立刻跨 domain 运行，还是等待紧凑 placement', 'Run now across domains, or wait for a compact placement'),
      blocks: [
        {
          t: 'p',
          s: l(
            '当紧凑 placement 暂时不存在时，有两种合法选择。比较它们只需要三个量：现在的时刻、紧凑 placement 出现的时刻、以及跨 domain 运行会慢多少。',
            'When no compact placement exists yet, there are two legitimate choices. Comparing them needs only three quantities: the time now, the time a compact placement appears, and how much slower a spread run is.',
          ),
        },
        {
          t: 'tex',
          tex: String.raw`T_{\text{spread}} = t_0 + \lceil D \cdot s \rceil, \qquad T_{\text{wait}} = t_c + D, \qquad s^{*} = 1 + \frac{t_c - t_0}{D}`,
          where: [
            l('$t_0$：作业可以跨 domain 启动的时刻（分钟）', '$t_0$: time at which the job can start spread out (min)'),
            l('$t_c$：出现紧凑 placement 的时刻（分钟）', '$t_c$: time at which a compact placement appears (min)'),
            l('$D$：紧凑 placement 下的运行时长（分钟）', '$D$: run time with a compact placement (min)'),
            l('$s \\ge 1$：跨 domain 的教学减速系数（无量纲，可编辑的假设）', '$s \\ge 1$: teaching slowdown across domains (dimensionless, an editable assumption)'),
            l('$s^{*}$：两者打平的减速系数；$s < s^{*}$ 时立刻运行先完成', '$s^{*}$: slowdown at which both tie; with $s < s^{*}$ running now finishes first'),
          ],
        },
        {
          t: 'table',
          head: [l('减速系数 s', 'Slowdown s'), l('立刻跨 domain：启动 → 完成', 'Run now, spread: start → finish'), l('等待紧凑：启动 → 完成', 'Wait, compact: start → finish'), l('先完成的是', 'Finishes first')],
          rows: [
            [l('1.0', '1.0'), l('t = 2 → 12', 't = 2 → 12'), l('t = 6 → 16', 't = 6 → 16'), l('立刻运行（早 4 分钟）', 'run now (4 min earlier)')],
            [l('1.2', '1.2'), l('t = 2 → 14', 't = 2 → 14'), l('t = 6 → 16', 't = 6 → 16'), l('立刻运行（早 2 分钟）', 'run now (2 min earlier)')],
            [l('1.4', '1.4'), l('t = 2 → 16', 't = 2 → 16'), l('t = 6 → 16', 't = 6 → 16'), l('打平', 'tie')],
            [l('1.5', '1.5'), l('t = 2 → 17', 't = 2 → 17'), l('t = 6 → 16', 't = 6 → 16'), l('等待（早 1 分钟）', 'wait (1 min earlier)')],
          ],
        },
        {
          t: 'p',
          s: l(
            '这张表只回答“这个作业何时完成”。还有两件事表里没有：第一，跨 domain 运行多占了 GPU-分钟（s = 1.5 时是 120 对 80），这些 GPU 本可以给别的作业。第二，等待期间那 8 张空闲 GPU 是闲置的；如果开启无预留的 backfill，`notebook` 会在 t = 3 占走 D0 的 4 张，焦点作业的紧凑启动被推迟到 t = 8、完成推迟到 t = 18。对单个作业最优和对集群最优不是一回事，这也是调度策略没有唯一正确答案的原因。',
            'The table answers only "when does this job finish". Two things are not in it. First, the spread run occupies more GPU-minutes (120 versus 80 at s = 1.5) that other jobs could have used. Second, the 8 free GPUs sit idle while the job waits; with reservation-free backfill on, `notebook` takes 4 of D0\'s GPUs at t = 3 and the focus job\'s compact start slips to t = 8, its finish to t = 18. What is best for one job and what is best for the cluster differ, which is why no scheduling policy is uniquely right.',
          ),
        },
        {
          t: 'note',
          s: l(
            '减速系数 $s$ 在真实系统里不是常数：它取决于并行策略（哪些 collective、多大、多频繁）、哪些 rank 被分到了不同 domain，以及网络本身。第 08–09 章解释通信量从哪里来。本站只把 $s$ 当作一个可以拖动的假设，不提供任何硬件上的数值。',
            'In a real system the slowdown $s$ is not a constant: it depends on the parallelism strategy (which collectives, how large, how frequent), on which ranks ended up in different domains, and on the network itself. Chapters 08–09 explain where the communication volume comes from. This site treats $s$ only as a draggable assumption and gives no value for any hardware.',
          ),
        },
      ],
    },
    {
      title: l('Run manifest：一次训练请求要关联什么', 'The run manifest: what a training request must be tied to'),
      blocks: [
        {
          t: 'p',
          s: l(
            '训练请求不只是“跑这个脚本，给我 8 张 GPU”。要让一个 run 之后能被解释、对比和恢复，提交时就要把下面这些关联固定下来。本站的面板里，这份 manifest 的 dataset release 和 tokenizer version 取自第 02、03 章引擎的实际输出，其余值是虚构的。',
            'A training request is more than "run this script on 8 GPUs". For a run to be explained, compared and resumed later, the following links have to be fixed at submission. In this site\'s panel the manifest\'s dataset release and tokenizer version are the actual outputs of the engines of chapters 02 and 03; the other values are fictional.',
          ),
        },
        {
          t: 'table',
          head: [l('字段', 'Field'), l('回答的问题', 'Question it answers'), l('缺了它会怎样', 'What goes wrong without it')],
          rows: [
            [l('`run_id`', '`run_id`'), l('这是哪一次 run（及第几个 attempt）', 'which run (and which attempt) is this'), l('指标、checkpoint、日志无法对到同一次 run', 'metrics, checkpoints and logs cannot be joined to one run')],
            [l('`code_revision`', '`code_revision`'), l('训练逻辑是哪个版本', 'which version of the training logic'), l('无法解释两次 run 的差异', 'differences between two runs cannot be explained')],
            [l('`environment_image`', '`environment_image`'), l('依赖库与运行环境', 'libraries and runtime environment'), l('同样的代码得到不同的数值行为', 'the same code behaves differently numerically')],
            [l('`dataset_release`', '`dataset_release`'), l('训练的是哪份不可变数据', 'which immutable data was trained on'), l('不知道模型见过什么；eval contamination 无法核对', 'nobody knows what the model saw; eval contamination cannot be checked')],
            [l('`tokenizer_version`', '`tokenizer_version`'), l('token id 的含义', 'what the token ids mean'), l('同一文本得到不同 id 与长度，checkpoint 不可互换', 'the same text gets different ids and lengths; checkpoints are not interchangeable')],
            [l('`parallelism`', '`parallelism`'), l('DP / TP / PP、micro-batch、accumulation、sequence length', 'DP / TP / PP, micro-batch, accumulation, sequence length'), l('global batch 与样本分片无法还原', 'global batch and sample sharding cannot be reconstructed')],
            [l('`seeds`', '`seeds`'), l('初始化、数据顺序、dropout 的随机源', 'randomness for initialisation, data order, dropout'), l('数据顺序不可重建', 'data order cannot be rebuilt')],
            [l('`resources`', '`resources`'), l('GPU 数量 / 类型、拓扑、gang、quota 组、优先级', 'GPU count / type, topology, gang, quota group, priority'), l('准入与 placement 无法复查', 'admission and placement cannot be reviewed')],
            [l('`checkpoint_policy`', '`checkpoint_policy`'), l('多久写一次、同步还是异步、保留几个、是否要求 COMMIT', 'how often, sync or async, how many kept, COMMIT required'), l('恢复时不知道哪些版本可信', 'a resume cannot tell which versions to trust')],
            [l('`eval_definition`', '`eval_definition`'), l('用什么评测、多久评一次、对照哪个 release 做了污染检查', 'which evaluation, how often, contamination checked against which release'), l('指标不可比', 'metrics are not comparable')],
          ],
        },
        {
          t: 'p',
          s: l(
            '本站的 `run_id` 是其余字段的哈希：改动任何一个关联（例如 seed 从 11 改成 12，或 checkpoint 从异步改成同步），`run_id` 都会变化。这只是一个教学设计，用来强调“manifest 相同”才是“同一个 run”的定义。还要注意 manifest 提供的是**可追踪性**：它让你知道这个模型是怎么来的，但并不保证再跑一遍能得到逐位相同的结果——这两者的区别在第 06 章展开。',
            'This site\'s `run_id` is a hash of the other fields: change any link (seed 11 to 12, or checkpoints from async to sync) and `run_id` changes. This is merely a teaching design that stresses that "same manifest" is the definition of "same run". Note also that a manifest provides **traceability**: it tells you where the model came from, but does not guarantee that running again gives bit-identical results — chapter 06 develops the difference.',
          ),
        },
      ],
    },
  ],

  tradeoffs: [
    {
      option: l('拓扑 required（紧凑 placement）', 'Topology required (compact placement)'),
      when: l('跨 domain 减速明显（s 高于打平点），或作业很长、等待时间相对很短。', 'The cross-domain slowdown is large (s above break-even), or the job is long and the wait comparatively short.'),
      cost: l('排队更久；等待期间空闲 GPU 可能闲置或被 backfill 占走而进一步推迟。', 'Longer queueing; free GPUs may idle while waiting, or be taken by backfill and delay the job further.'),
    },
    {
      option: l('拓扑 preferred（放不下就跨 domain）', 'Topology preferred (spread when it does not fit)'),
      when: l('通信占比低、s 接近 1，或集群碎片化严重、紧凑 placement 很久才会出现。', 'Communication share is low and s is near 1, or the cluster is fragmented and a compact placement is far off.'),
      cost: l('每个 step 更慢，多占 GPU-分钟；性能随 placement 变化，run 之间不易比较。', 'Every step is slower and more GPU-minutes are used; performance varies with placement, making runs harder to compare.'),
    },
    {
      option: l('Gang（all-or-nothing）', 'Gang (all-or-nothing)'),
      when: l('同步分布式训练：world size 固定，缺任何一个 rank 都无法进行。', 'Synchronous distributed training: a fixed world size where no step runs with a rank missing.'),
      cost: l('大作业更难凑齐资源；需要预留或抢占机制，否则可能被小作业持续插队。', 'Large jobs are harder to assemble; without reservations or pre-emption, small jobs can keep jumping ahead.'),
    },
    {
      option: l('Backfill', 'Backfill'),
      when: l('队首大作业在等资源，而有放得下的小作业；目标是集群利用率。', 'A large head job waits for resources while small jobs fit; the goal is cluster utilisation.'),
      cost: l('没有预留时会推迟队首作业（本模型中从 t = 6 推到 t = 8）；有预留则需要可信的运行时长估计。', 'Without reservations it delays the head job (from t = 6 to t = 8 in this model); with reservations it needs trustworthy run-time estimates.'),
    },
    {
      option: l('Retry vs Resume', 'Retry vs Resume'),
      when: l('Retry：没有已提交的 checkpoint，或怀疑状态本身有问题。Resume：有已提交且通过校验的 checkpoint。', 'Retry: no committed checkpoint exists, or the state itself is suspect. Resume: a committed, verified checkpoint exists.'),
      cost: l('Retry 丢掉全部训练量；Resume 需要完整一致的状态（第 06 章），两者都要重新排队与初始化。', 'Retry discards all training done; Resume needs complete, consistent state (chapter 06); both queue and initialise again.'),
    },
  ],

  bridge: [
    {
      concept: l('Airflow DAG / 工作流调度', 'Airflow DAG / workflow scheduling'),
      link: l('数据准备 → 校验 → 训练 → 评测 → 发布，仍然是一张带依赖和重试的任务图，你熟悉的建模方式可以直接用。', 'Data preparation → validation → training → evaluation → release is still a task graph with dependencies and retries; the modelling you know applies directly.'),
      boundary: l('DAG 把“训练”看成一个不透明的长任务。它不负责 GPU 准入与 placement，更不负责每个 step 里 rank 之间的梯度同步；任务级 retry 也不等于从一致的 checkpoint 恢复。', 'The DAG sees "training" as one opaque long task. It is not responsible for GPU admission or placement, let alone the gradient synchronisation between ranks inside each step; a task-level retry is also not a resume from a consistent checkpoint.'),
    },
    {
      concept: l('YARN / Spark 的资源队列与 executor 申请', 'YARN / Spark resource queues and executor requests'),
      link: l('队列、容量上限、优先级、多租户，这些概念与 GPU 集群的 quota 和准入一一对应。', 'Queues, capacity limits, priorities, multi-tenancy — these correspond one to one to quota and admission on a GPU cluster.'),
      boundary: l('Spark 作业可以先拿到一部分 executor 就开始，executor 之间基本对称且可替换。同步训练需要 gang：全部 rank 同时到位；rank 之间的网络距离直接影响每一步的耗时，所以拓扑成了一等约束。', 'A Spark job can start with part of its executors, and executors are mostly symmetric and replaceable. Synchronous training needs a gang: all ranks at once; the network distance between ranks directly affects every step, which makes topology a first-class constraint.'),
    },
    {
      concept: l('数据 lineage 与表版本', 'Data lineage and table versions'),
      link: l('run manifest 就是训练侧的 lineage：从模型回溯到代码、数据 release 和配置。', 'The run manifest is lineage on the training side: from a model back to code, data release and configuration.'),
      boundary: l('数据 lineage 通常到“哪张表的哪个版本”为止。训练 lineage 还必须包含 tokenizer、采样与 mask 定义、并行配置和 seed：同一份数据在不同的这些设置下是不同的训练输入。', 'Data lineage usually stops at "which version of which table". Training lineage must also include tokenizer, sampling and mask definitions, parallelism configuration and seeds: the same data under different settings of these is a different training input.'),
    },
    {
      concept: l('数据本地性（data locality）', 'Data locality'),
      link: l('“把计算放在数据附近”与“把 rank 放在彼此附近”都是 placement 对性能的影响。', '"Put compute near the data" and "put ranks near each other" are both effects of placement on performance.'),
      boundary: l('数据本地性通常是软偏好，错过了只是多一次远程读。训练的拓扑约束针对的是每个 step 都发生的 rank 间通信，影响会乘以 step 数，所以有时值得作为硬约束并为它排队。', 'Data locality is usually a soft preference; missing it costs a remote read. A training job\'s topology constraint concerns communication between ranks that happens in every step, so its effect multiplies by the step count and is sometimes worth a hard constraint and a wait.'),
    },
  ],

  transfer: {
    q: l(
      '同一个集群上，一个 2 张 GPU 的评测作业总是秒级启动，一个 64 张 GPU 的预训练作业经常排队数小时，尽管看板上的空闲 GPU 常常超过 64。请不看任何调度器源码，列出你会依次核对的条件和对应的证据。',
      'On one cluster a 2-GPU evaluation job always starts within seconds while a 64-GPU pretraining job often queues for hours, although the dashboard frequently shows more than 64 free GPUs. Without reading any scheduler source, list the conditions you would check in order and the evidence for each.',
    ),
    a: l(
      '先读作业自身的排队原因或事件，而不是猜。然后按条件逐个核对：(1) quota——所在组已用量加 64 是否超过上限；(2) 整组资源——是否要求 64 张同时到位，空闲量是否曾在同一时刻达到 64；(3) 拓扑——空闲 GPU 在各 domain / 节点上的分布，是否存在一个满足拓扑要求的整块；(4) 资源匹配——空闲 GPU 的型号、节点标签、是否被其他队列保留；(5) 顺序策略——是否有 backfill 让小作业不断占走刚释放的碎片，大作业有没有预留。小作业秒级启动恰恰说明集群是碎片化的：任何碎片都放得下 2 张。可能的动作是为大作业做预留、放宽拓扑并测量减速、或错峰提交，每一种都有对其他租户的代价。',
      'Read the job\'s own wait reason or events first instead of guessing. Then check condition by condition: (1) quota — does the group\'s usage plus 64 exceed its cap; (2) gang — does it need all 64 at once, and was the free count ever 64 at a single instant; (3) topology — how free GPUs are distributed over domains and nodes, and whether one block satisfies the topology requirement; (4) resource matching — the type and node labels of the free GPUs, and whether they are held for other queues; (5) ordering policy — does backfill let small jobs keep taking freshly released fragments, and does the large job get a reservation. Small jobs starting within seconds is itself a sign of fragmentation: any fragment fits 2 GPUs. Possible actions are a reservation for the large job, a relaxed topology with a measured slowdown, or off-peak submission — each with a cost to other tenants.',
    ),
  },

  interview: [
    {
      q: 'What is the difference between workflow orchestration and training runtime coordination?',
      explainZh: '考察你是否能把“平台”拆成层次：任务级依赖、作业级资源准入与 placement、进程级 rendezvous、step 级同步。很多人会把 Airflow、Kubernetes、训练框架混成一个“调度”。好的回答按“谁持有什么状态、在什么时间尺度上做决定”来区分，并说明它们之间的接口。',
      answerEn:
        'They operate at different granularities and hold different state. Workflow orchestration manages dependencies between tasks — prepare data, validate, train, evaluate, release — at a scale of minutes to days; it holds the task graph and retry policy and treats training as one opaque task. Between that and the training code there are further layers: admission decides when a job may start given quota and priority; placement binds workers to nodes and GPUs under gang and topology constraints; a job controller creates and restarts workers; and a launcher brings the processes to rendezvous so they form process groups. Only then does the distributed runtime inside the training framework coordinate each step: collectives between ranks, gradient synchronisation, sharded parameters, at millisecond scale. The interfaces are narrow: the workflow submits a job and waits for a terminal state; the runtime never talks to the workflow engine. The practical consequence is in debugging and in recovery. "Why is it not running" has a different answer and different evidence in each layer, and a task-level retry from the orchestrator is not a resume: resuming correctly needs model, optimizer and data position from one consistent checkpoint, which only the training side can provide. Which tools implement which layer varies; some tools span two layers, and that is fine as long as the responsibilities stay distinct.',
      followUps: [
        'Where would you put the decision "resume from checkpoint vs. start over" and why?',
        'The orchestrator retried the training task three times and each attempt started from step 0. What is missing?',
        'How does pre-emption change the picture — which layer initiates it and which layer must cooperate?',
      ],
      mistakes: [
        l('说“Kubernetes 负责调度训练”，把准入、placement 和 step 内同步当成一回事。', 'Saying "Kubernetes schedules the training", treating admission, placement and in-step synchronisation as one thing.'),
        l('认为工作流引擎的任务重试等价于故障恢复。', 'Assuming the workflow engine\'s task retry is equivalent to failure recovery.'),
        l('罗列工具名而不说明每一层持有什么状态。', 'Listing tool names without saying what state each layer holds.'),
      ],
    },
    {
      q: 'A job is pending although the cluster dashboard shows enough free GPUs. How do you investigate, and what are your options?',
      explainZh: '考察你是否理解“空闲总量”只是 placement 的必要条件，以及能否把 quota、gang、拓扑、顺序策略作为独立假设逐一排除，并给出有代价意识的处置。',
      answerEn:
        'I would start from the scheduler\'s recorded reason for the pending state, then treat each admission condition as a separate hypothesis. Quota: is the team\'s current usage plus the request above its limit — free capacity in the cluster is irrelevant to that. Gang: does the job need all workers at once, and was the free count ever sufficient at a single instant. Topology: how are the free GPUs distributed across nodes and topology domains — eight free GPUs split four and four cannot host an eight-GPU job that requires one domain. Matching: GPU type, node labels, capacity held for other queues. Ordering: is something ahead of it, is backfill letting small jobs consume fragments as they appear. Once the binding constraint is known, the options are specific. If it is topology, I can wait for a compact placement or relax the requirement and accept slower cross-domain communication; which is better depends on the measured slowdown relative to the wait — with a ten-minute job and a four-minute wait the break-even slowdown is 1.4. If it is gang plus fragmentation, the fix is on the scheduling side: a reservation or controlled pre-emption. If it is quota, it is a policy conversation, not a technical one. What I would not do is raise priority or quota blindly, or split the job to start partially: synchronous training cannot make progress with part of its ranks.',
      followUps: [
        'How would you measure the cross-domain slowdown for a specific job before deciding?',
        'What does backfill without reservation do to a large gang job over time?',
        'Which metrics would you put on a dashboard so that this question answers itself?',
      ],
      mistakes: [
        l('把“空闲 GPU 数 ≥ 请求数”当作可以启动的充分条件。', 'Treating "free GPUs ≥ requested" as sufficient for starting.'),
        l('不看排队原因就提高优先级或 quota。', 'Raising priority or quota without reading the wait reason.'),
        l('建议让同步训练作业先用一部分 GPU 启动。', 'Suggesting that a synchronous training job start with part of its GPUs.'),
        l('把跨 domain 的减速当作一个已知常数。', 'Treating the cross-domain slowdown as a known constant.'),
      ],
    },
    {
      q: 'What should a training run record at submission time so that it can be explained and compared later?',
      explainZh: '考察 lineage 思维能否迁移到训练：不仅是数据版本，还包括 tokenizer、并行配置、seed、checkpoint policy 和评测定义；以及是否清楚“可追踪”与“可复现”的区别。',
      answerEn:
        'I would record a run manifest that links one run id to everything that determines the training input and procedure: code revision; environment image pinned by digest; the immutable dataset release; tokenizer version; parallelism configuration — data, tensor and pipeline parallel degrees, micro-batch, accumulation, sequence length — because those determine the global batch and how samples are sharded; all seeds; the resource request including topology and gang requirements; the checkpoint policy; and the evaluation definition, including which release it was checked against for contamination. Metrics, checkpoints and logs then reference the run id and the attempt number. The reason for each field is a concrete failure: without the tokenizer version a checkpoint cannot be safely reused; without parallelism and seeds the data order cannot be rebuilt; without the evaluation definition two runs\' numbers are not comparable. I would be explicit about what this gives: traceability. It does not by itself give statistical reproducibility, an exact data position after a restart, or bitwise determinism — those need consistent checkpoint state and, for the last one, control over numerics that is often not worth its cost.',
      followUps: [
        'A run was resumed twice. How do you represent attempts in the metadata?',
        'Which of these fields must also be inside every checkpoint, not only in the manifest?',
        'How would you detect that two runs with the same manifest still diverged?',
      ],
      mistakes: [
        l('只记录数据版本和超参数，漏掉 tokenizer、并行配置与 seed。', 'Recording only data version and hyper-parameters, omitting tokenizer, parallelism configuration and seeds.'),
        l('声称“记录了全部配置，所以结果可逐位复现”。', 'Claiming "all configuration is recorded, therefore results are bitwise reproducible".'),
      ],
    },
  ],

  sources: ['kueue', 'ray-train', 'datatrove'],

  assumptions: [
    l('八状态生命周期与事件名是本站的教学抽象；真实系统的状态划分、抢占与重启语义各不相同。', 'The eight-state lifecycle and its event names are this site\'s teaching abstraction; real systems differ in states, pre-emption and restart semantics.'),
    l('集群模拟使用固定的教学策略：priority 降序 → 提交时间 → id；placement 为 best-fit domain，可选无预留 backfill；无抢占、无迁移、无节点故障。它不是 Kueue、Slurm 或任何真实调度器的算法。', 'The cluster simulation uses a fixed teaching policy: priority descending → submit time → id; best-fit domain placement; optional reservation-free backfill; no pre-emption, migration or node failure. It is not the algorithm of Kueue, Slurm or any real scheduler.'),
    l('跨 domain 减速是一个可编辑的常数系数，不是测量值；“Teaching GPU”是虚构硬件，时间单位是教学分钟。', 'The cross-domain slowdown is an editable constant, not a measurement; the "Teaching GPU" is fictional hardware and time is in teaching minutes.'),
    l('文中提到的 Airflow、Kubernetes、Slurm、PyTorch、MLflow 仅作为各类职责的常见例子；本站只对 sources 中核对过的 Kueue、Ray Train、Datatrove 页面内容作具体陈述。Datatrove 的 README 列出本地、Slurm 与 Ray 执行器，这里引用它只为说明同一条数据流水线可以运行在不同的资源管理器之上。', 'Airflow, Kubernetes, Slurm, PyTorch and MLflow are named only as common examples of each responsibility; specific statements are made only about the Kueue, Ray Train and Datatrove pages checked in the sources. The Datatrove README lists local, Slurm and Ray executors; it is cited here only to show that one data pipeline can run on different resource managers.'),
    l('run manifest 中的 code revision、镜像与评测集为虚构值。', 'Code revision, image and eval suite in the run manifest are fictional values.'),
  ],

  extensions: [
    {
      title: l('在线推理服务', 'Online inference serving'),
      body: l(
        '与预训练作业不同，推理是长期运行的服务：没有“完成”状态，关注的是副本数随流量伸缩、滚动更新和延迟。副本之间通常互相独立，不需要 gang；拓扑约束更多来自“靠近用户或上游服务”，而不是 rank 间的 collective 通信。本章的生命周期状态机不适用于它。',
        'Unlike a pretraining job, inference is a long-running service: there is no "Completed" state, and the concerns are replica counts that follow traffic, rolling updates and latency. Replicas are usually independent and need no gang; topology constraints come from being near users or upstream services rather than from collectives between ranks. This chapter\'s lifecycle state machine does not apply to it.',
      ),
    },
    {
      title: l('SFT / 微调与评测作业', 'SFT / fine-tuning and evaluation jobs'),
      body: l(
        '这类作业通常更短、更小、数量更多。它们更容易被 backfill 放进碎片里，对排队延迟比对拓扑更敏感；run manifest 需要多记录一项：起点 checkpoint 属于哪个 run。平台设计上的张力在于，同一个集群要同时服务少量巨大的 gang 作业和大量小作业。',
        'These jobs are usually shorter, smaller and more numerous. They fit into fragments by backfill and care more about queueing delay than about topology; the run manifest needs one more link: which run the starting checkpoint belongs to. The design tension for a platform is serving a few huge gang jobs and many small jobs on the same cluster.',
      ),
    },
    {
      title: l('RL 与多角色作业', 'RL and multi-role jobs'),
      body: l(
        '强化学习类作业常由异构角色组成（例如采样进程与学习进程），各角色的资源类型和数量不同，gang 的定义变成“每个角色至少多少个”。本站的调度模型只有单一角色的 GPU worker，不覆盖这种情况。',
        'Reinforcement-learning jobs often consist of heterogeneous roles (for instance sampling processes and learner processes) with different resource types and counts, so the gang becomes "at least this many of each role". This site\'s scheduling model has single-role GPU workers only and does not cover that case.',
      ),
    },
  ],
};
