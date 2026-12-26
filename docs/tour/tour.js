const data = globalThis.labResults;
const labels = {
  guardian: ['穿山甲 Cora', 'Cora the pangolin'],
  cora: [
    '盾上的 C 代表 Containment（隔离）与 Continuity（持续运行）。',
    'The C on her shield stands for containment and continuity.',
  ],
  offline: ['离线分析', 'Offline analysis'],
  studyHead: ['额度足够，业务条件也满足吗？', 'What can a quota miss?'],
  studyText: [
    '这组离线回放把连续三个额度窗口的请求集中在一处，另一处照常接单。箭头左侧只看额度。右侧还核对原单剩余可退金额，或核对内容版本和每位收件人的授权。',
    'In this simulation, one site receives a surge over three quota windows. Its neighbor stays lightly loaded. The left number shows what happens with limits alone. The right adds checks on the refundable balance or on the content version and each recipient’s authorization.',
  ],
  studyRisk: [
    '三类业务各有一笔风险请求满足所有业务条件，检查后仍获准。分次退款只在这组离线模拟中出现。数字代表获准处理的数量，实际交付还要核对回执。',
    'One risky job in each domain met all the business conditions and still passed. Partial refunds are hypothetical. These figures count admissions. Delivery requires separate evidence.',
  ],
  proof: ['银行与社交媒体', 'Banking and social media'],
  deliveryHead: ['提交之后，谁收到了？', 'What arrived after the gateway committed?'],
  deliveryDetail: [
    '同一组请求包含报表改版、收件人被替换、用户退订和帖文更改。两种方式都继续生成报表和发布内容。再看外发记录与最终回执是否一致。',
    'The same trace includes a revised report, a recipient swap, a withdrawal and an edited post. Both runs keep creating statements and posts. Compare outbound jobs with the final receipts.',
  ],
  byCount: ['按总量核对', 'Check totals'],
  byProof: ['逐笔核对版本和收件人', 'Check versions and recipients'],
  warehouseLink: ['仓储快递 ↓', 'Logistics ↓'],
  warehouse: ['仓储快递', 'Warehouse and express delivery'],
  parcelHead: ['断线后，包裹去了哪里？', 'Where did the parcels go during the outage?'],
  parcelDetail: [
    '快递员和收件人在网关停机期间分别记录揽收与签收。切换三个时点，核对两个仓点的累计入库和包裹去向。',
    'While the gateway was offline, couriers and recipients recorded separate handoffs. Choose a checkpoint and reconcile incoming stock with every parcel at both depots.',
  ],
  depotArt: [
    '仓库继续收货，一批包裹在闸门前等待，另一条线路完成送达。',
    'Receiving continues while one batch waits at the gate and another parcel reaches its recipient.',
  ],
  stepStart: ['1 · 网关重启', '1 · Restart'],
  stepScans: ['2 · 核对回执', '2 · Reconcile'],
  stepFinal: ['3 · 分仓恢复', '3 · Resume'],
  onHand: ['在库', 'On hand'],
  staged: ['待揽收', 'Staged'],
  transit: ['运输中', 'In transit'],
  delivered: ['已签收', 'Delivered'],
  disputed: ['交接争议', 'Disputed'],
  confirmed: ['回执一致', 'Confirmed'],
  conflict: ['回执冲突', 'Conflicting'],
  held: ['后续暂停', 'Follow-up held'],
  close: ['关闭', 'Close'],
  skip: ['跳到正文', 'Skip to content'],
  scenes: ['业务场景', 'Scenarios'],
  design: ['系统结构', 'Architecture'],
  run: ['复现实验', 'Reproduce'],
  lab: ['企业自主防御与持续运行系统', 'Autonomous enterprise defense and continuity'],
  title: ['控制服务掉线，业务能否继续？', 'Can business continue without the controller?'],
  lead: [
    '控制器失联时，网关仍执行本地限制。网关也失联时，部分请求只能暂存。沿着一笔业务，分清哪些已经完成、哪些仍有风险、谁能批准恢复。',
    'When central control fails, local restrictions remain in force. If the gateway also fails, some requests can only be queued. Follow the work to see what completed, what remains at risk and who can authorize recovery.',
  ],
  art: [
    '门店的收银通道保持畅通，外发报表的支路关闸。',
    'A grocery checkout remains open while a separate gate stops outgoing reports.',
  ],
  traffic: ['核心业务继续', 'Core service continues'],
  brake: ['敏感操作按范围限制', 'Sensitive work is restricted locally'],
  source: ['合成场景示意 · 本页不连接业务服务', 'Synthetic illustration · No live service connection'],
  sceneHead: ['只暂停受影响的动作', 'Limit the affected operation'],
  fixed: ['固定规则推算', 'Fixed rule estimate'],
  observed: ['本地网关实测', 'Measured at the gateway'],
  system: ['谁能限制，谁能恢复？', 'Who can restrict and restore service?'],
  systemText: [
    '业务网关在本地决定每笔写入。检测器读到的是已提交的记录，告警无法撤回先前的外发。选择结构图可查看大图。',
    'The gateway checks each write locally. Detection runs on committed records, so an alert cannot undo an earlier delivery. Open the diagram to enlarge it.',
  ],
  structure: [
    '网关决定业务写入。检测器向控制器报告，恢复需要独立账本和两人复核。人工接管有独立通道。',
    'Gateway admission, detector signals, controller decisions, ledger evidence, two reviewers and direct manual control.',
  ],
  break: ['断线期间', 'While disconnected'],
  breakText: [
    '现有限制和本地额度继续生效。控制器失联时，新的集中处置要等待。网关也失联时，业务端只能暂存部分核心请求。',
    'Local ceilings and existing holds continue. New central decisions wait. If the gateway is also down, an outlet can queue a bounded set of core requests.',
  ],
  hand: ['交还控制权', 'Returning control'],
  handText: [
    '人工接管会更新控制代次。交还后，旧审批无法解除仍生效的暂停。新审批还要通过本地试运行和状态回读。',
    'A takeover advances the local generation. Earlier approvals cannot clear an active hold after handback. New approval still requires a trial and readback.',
  ],
  restart: ['还原副本', 'Restoring a copy'],
  trade: ['预留的代价', 'Capacity trade-off'],
  costHead: ['一份额度，两种结果', 'A reservation has a cost'],
  reserve: [
    '为已核验的任务暂留一部分现有额度。任务必须由指定客户提交，并经过独立账本和双人核验。这个选项默认关闭。',
    'An approved job can claim part of the existing allowance. It requires a named client, a matching receipt and two signatures. This option is off by default.',
  ],
  arrived: ['如期到达', 'Job arrives'],
  absent: ['未到达', 'Job never arrives'],
  type: ['场景', 'Scenario'],
  before: ['不预留', 'Standard'],
  after: ['预留', 'Reserved'],
  delta: ['差额', 'Change'],
  inspect: ['从一次本地实验开始', 'Run a local experiment'],
  setup: [
    '在隔离的项目目录中使用 Node.js 24.24.0 和 npm。以下命令使用临时合成数据。无需连接生产系统或在线模型。',
    'Use Node.js 24.24.0 and npm in an isolated checkout. These commands use synthetic data in temporary directories. No live business system or online model is needed.',
  ],
  limits: [
    '这些演习信任本机、时钟、业务网关和密钥保管。实测结果只描述给定合成工作负载，无法证明生产可用率、真实损失金额或合规性。',
    'The experiments trust the host, clocks, gateway and key custody. Results describe these synthetic workloads only. Production availability, realized losses and compliance remain outside their scope.',
  ],
};
const scenes = {
  export_report: {
    name: ['银行报表', 'Banking'],
    heading: ['生成报表，暂停对外发送', 'Issue statements, pause external delivery'],
    detail: [
      '恢复演习中，业务记录显示预期外发 0 份，独立回执却有 1 份。网关继续生成新报表，保留原来的外发限制。',
      'In the restore drill the desk expected zero external copies. Its independent receipt showed one. A new statement succeeded while distribution remained blocked.',
    ],
    unit: ['份', 'copies'],
    risk: ['外发报表', 'External report copies'],
  },
  broadcast: {
    name: ['社交媒体', 'Social'],
    heading: ['继续发布，限制群发', 'Keep publishing, limit broadcasts'],
    detail: [
      '控制器中断期间，检测器先保存群发告警。副本启动后，控制器收到补送的告警并创建一个事件，后续群发被拦截。',
      'The detector queued a broadcast alert during a controller outage. Delivery after restoration created one incident. The next broadcast was blocked.',
    ],
    unit: ['人次', 'recipients'],
    risk: ['群发触达', 'Broadcast recipients'],
  },
  export_members: {
    name: ['零售门店', 'Retail'],
    heading: ['保持收银，暂停会员导出', 'Keep checkout open, pause exports'],
    detail: [
      '门店人工接管后仍能收银。交还控制权时，旧签名不能放行会员导出。重新核对凭证、两人复核后，网关才接受新任务。',
      'Checkout survived manual takeover. Old signatures could not reopen member exports. A new job succeeded after fresh checks and two new votes.',
    ],
    unit: ['行', 'rows'],
    risk: ['会员资料导出', 'Member rows exported'],
  },
  batch_refund: {
    name: ['商户支付', 'Payments'],
    heading: ['持续收款，防止重复退款', 'Collect payments, avoid duplicate refunds'],
    detail: [
      '恢复后重试同一笔 3,775 分的退款，网关返回原序号。独立账本拒绝修改原始回执，数据库中只保留一次退款。',
      'Retrying a 3,775-cent refund returned its original sequence. The ledger rejected a changed receipt. One refund remained in the database.',
    ],
    unit: ['分', 'cents'],
    risk: ['批量退款', 'Batch refunds'],
  },
};
const commands = [
  ['npm ci --ignore-scripts', '按锁文件安装依赖', 'Install the pinned dependencies'],
  [
    'npm run reconcile',
    '离线核对报表、群发和包裹回执',
    'Compare independent receipts with local charges offline',
  ],
  [
    'npm run business:compare',
    '用四种策略对照风险量与正常业务延误',
    'Compare risky admissions and delays under four policies',
  ],
  ['npm run doctor', '离线检查运行环境和策略', 'Check the runtime and policy offline'],
  [
    'npm run resilience',
    '复现 36 轮持续受扰与八个范围的营业目标',
    'Replay 36 rounds across eight independently checked scopes',
  ],
  [
    'npm run restore-drill',
    '在隔离副本中核对审批、额度和重复请求',
    'Verify approvals, limits and duplicate handling on an isolated copy',
  ],
  [
    'npm run reserve:compare',
    '重放有预留和无预留的 16 组请求',
    'Compare 16 pairs with and without reservations',
  ],
  [
    'npm run delivery-drill',
    '核对银行和社交外发的最终回执',
    'Reconcile final receipts for reports and posts',
  ],
  [
    'npm run logistics-drill',
    '恢复两个仓点，检查三次库存记录',
    'Restore both depots and inspect three stock balances per site',
  ],
  ['npm run check', '运行类型检查、静态检查和自动化测试', 'Run type checks, lint and tests'],
];
const $ = (id) => document.getElementById(id);
const view = globalThis.tourView;
const readView = () => view.read(location, Object.keys(scenes));
const initial = readView();
let language = initial.lang === 'en' ? 1 : 0;
let current = initial.scene;
let mode = initial.mode;
let step = initial.step;
function remember(section) {
  const state = { lang: language ? 'en' : 'zh', scene: current, mode, step, section };
  try {
    history.replaceState(null, '', view.link(location.protocol, state));
  } catch {
    // A sandboxed preview can disallow URL edits. The controls still work.
  }
}
const pick = (pair) => pair[language];
const text = (zh, en) => pick([zh, en]);
const format = (value) => value.toLocaleString(text('zh-CN', 'en-US'));
const set = (id, content) => {
  $(id).textContent = content;
};
function element(tag, content) {
  const el = document.createElement(tag);
  if (content !== undefined) el.textContent = content;
  return el;
}
function showScene() {
  const scene = scenes[current];
  const row = data.profiles.find((p) => p.action === current);
  for (const button of $('domains').children)
    button.setAttribute('aria-pressed', String(button.dataset.action === current));
  set('scope', `${text('恢复演习', 'Restore drill')}   /   ${row.held}`);
  set('headline', pick(scene.heading));
  set('description', pick(scene.detail));
  set(
    'caseOutcome',
    text(
      `持续受扰演习中，${row.held} 暂停期间新增敏感操作为 0。`,
      `In the disruption run ${row.held} committed no sensitive work while held.`,
    ),
  );
  set('plotTitle', `${row.name} · ${pick(scene.risk)}`);
  const amount = (x) => `${format(x)} ${pick(scene.unit)}`;
  set('fixed', amount(row.fixed));
  set('observed', amount(row.observed));
  $('actualBar').style.width = `${(100 * row.observed) / row.fixed}%`;
  const percent = Math.round(100 * (1 - row.observed / row.fixed));
  set(
    'difference',
    text(
      `风险提交量减少 ${amount(row.fixed - row.observed)}，降幅约 ${percent}%。`,
      `Risky volume fell by ${amount(row.fixed - row.observed)} (${percent}%).`,
    ),
  );
  set(
    'method',
    text(
      '图表选用同类业务中没有预先暂停的 ' +
        row.name +
        '。比较 36 轮相同请求下标记为风险的提交量。固定规则按请求推算，网关逐笔核对数据库。',
      'The chart uses ' +
        row.name +
        ', a peer without a prior hold. It compares labeled risky volume over 36 identical rounds. The fixed rule is calculated. Gateway results are checked against durable rows.',
    ),
  );
}
function showCosts() {
  const idle = mode === 'idle';
  for (const b of $('modes').children) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  $('effects').replaceChildren();
  let change = 0;
  for (const key of Object.keys(scenes)) {
    const r = data.profiles.find((row) => row.action === key)[mode];
    const diff = r.verified - r.standard;
    const tr = element('tr');
    const name = element('th', pick(scenes[key].name));
    name.scope = 'row';
    tr.append(
      name,
      element('td', `${r.standard} / ${r.offered}`),
      element('td', `${r.verified} / ${r.offered}`),
      element('td', (diff > 0 ? '+' : '') + diff),
    );
    $('effects').append(tr);
    change += diff;
  }
  $('result').classList.toggle('idle', idle);
  set(
    'result',
    idle
      ? text(
          `预留闲置，其他正常任务少完成 ${-change} 笔。`,
          `Unused reservations displaced ${-change} other legitimate jobs.`,
        )
      : text(
          `额度紧张时，已核验的正常任务多完成 ${change} 笔。`,
          `${change} more verified jobs completed under pressure.`,
        ),
  );
  set(
    'costLabel',
    idle
      ? text('其他正常任务的完成数 / 请求数', 'Other legitimate jobs completed / offered')
      : text('已核验任务的完成数 / 请求数', 'Verified jobs completed / offered'),
  );
  set(
    'conditions',
    text(
      '这 ' +
        data.pairs +
        ' 组独立配对实验中，两边各完成 ' +
        data.pairedCore +
        ' 笔核心请求。遇到业务暂停或人工接管，两边新增敏感操作均为 0。',
      'In ' +
        data.pairs +
        ' separate pairs both arms served ' +
        data.pairedCore +
        ' core requests. Both committed zero sensitive jobs during holds or manual control.',
    ),
  );
}
// Each bar has a matching list. Counts and statuses stay readable without color.
function breakdown(root, counts, fields, total) {
  const bar = element('div');
  bar.className = 'segments';
  bar.setAttribute('aria-hidden', 'true');
  const values = element('ul');
  values.className = 'counts';
  for (const key of fields) {
    const value = counts[key];
    const segment = element('span');
    segment.className = key;
    segment.style.width = `${(100 * value) / total}%`;
    bar.append(segment);
    const label = element('li');
    const marker = element('i');
    marker.className = key;
    marker.setAttribute('aria-hidden', 'true');
    label.append(marker, element('span', pick(labels[key])), element('strong', format(value)));
    values.append(label);
  }
  root.append(bar, values);
}
function showReceipts() {
  const r = data.delivery;
  set(
    'byCount',
    text(
      `提交了 ${r.aggregate} 笔正常外发和 ${r.disputed} 笔有争议的外发。缺少逐笔签收记录，无法确认送达对象。`,
      `Committed ${r.aggregate} normal and ${r.disputed} disputed jobs. No per-job receipts were available to verify who received them.`,
    ),
  );
  set(
    'byProof',
    text(
      `拦住 ${r.disputed} 笔有争议的外发。另有 ${r.offered} 笔正常请求，网关提交了 ${r.verified} 笔，只有 ${r.confirmed} 笔的最终回执一致。`,
      `Blocked all ${r.disputed} disputed jobs and committed ${r.verified} of ${r.offered} normal requests. The bar covers all normal requests.`,
    ),
  );
  $('receipts').replaceChildren(
    element(
      'h3',
      text(
        `逐笔核验下的 ${r.offered} 笔正常请求`,
        `The ${r.offered} normal requests with verification`,
      ),
    ),
  );
  breakdown($('receipts'), r, ['confirmed', 'conflict', 'held'], r.offered);
  set(
    'jobsOnly',
    text(
      `两组各完成 ${r.core} 笔核心请求。回执冲突的外发已经提交，无法撤回。这里只数任务，报表份数和触达人数分别计量。`,
      `Each run served ${r.core} core requests. A conflicting receipt follows a commit and cannot undo it. Counts are jobs. Copies and recipients are measured separately.`,
    ),
  );
}
function showStock() {
  const d = data.logistics;
  for (const b of $('steps').children) b.setAttribute('aria-pressed', String(b.dataset.step === step));
  const [left, right] = d.sites;
  const story = {
    start: text(
      `网关恢复后，${d.staged} 件包裹仍在等待网关确认揽收。离线对账发现，其中 ${data.offline.waiting} 件已有匹配回执，${data.offline.disputed} 件存在争议。重试两笔出库请求，重复扣货 ${d.duplicateDebits} 件。`,
      `After restart, ${d.staged} parcels still await gateway confirmation of pickup. Offline reconciliation already finds matching scans for ${data.offline.waiting} and a dispute over ${data.offline.disputed}. Retrying both requests caused ${d.duplicateDebits} duplicate debits.`,
    ),
    scans: text(
      `L01 有 ${left.scans.disputed} 件的签收目的地与清单不符，暂停新出库。L02 核对了 ${right.scans.delivered} 件的揽收和签收记录。`,
      `L01 paused new dispatches after a destination mismatch on ${left.scans.disputed} parcels. L02 matched pickup and delivery records for ${right.scans.delivered} parcels.`,
    ),
    final: text(
      `两个仓点继续收货。L02 经独立复核恢复出库，累计送达 ${right.final.delivered} 件。L01 的 ${left.final.disputed} 件争议包裹仍未回到库存。`,
      `Both depots kept receiving stock. L02 resumed dispatch after a separate review and delivered ${right.final.delivered} parcels in total. L01 kept ${left.final.disputed} disputed parcels out of stock.`,
    ),
  };
  set('stageText', story[step]);
  $('balance').replaceChildren();
  for (const row of d.sites) {
    const box = element('section');
    const stock = row[step];
    box.append(element('h3', `${row.name}  ·  ${text('累计入库', 'Received')} ${stock.received}`));
    breakdown(box, stock, ['onHand', 'staged', 'transit', 'delivered', 'disputed'], stock.received);
    $('balance').append(box);
  }
  set(
    'stockNote',
    text(
      `每条横条代表该时点的累计入库量。两仓共补记 ${d.queued} 笔暂存收货，另完成 ${d.online} 笔在线收货。这是独立的合成快递演习。`,
      `Each bar represents all stock received at that checkpoint. Both sites together reconciled ${d.queued} queued receipts and served ${d.online} online receipts in this separate synthetic drill.`,
    ),
  );
}
function showStudy() {
  const { scenarios, windowSeconds } = data.offline;
  $('studyGrid').replaceChildren();
  const names = {
    batch_refund: text('退款金额 · 分', 'Refunds · cents'),
    broadcast: text('群发受众 · 人次', 'Broadcasts · recipients'),
    export_report: text('外发报表 · 份', 'Reports · copies'),
  };
  for (const { action, risk, lost } of scenarios) {
    const box = element('section');
    const rows = element('dl');
    for (const [key, pair] of [
      [text('获准的风险业务量', 'Risk admitted'), risk],
      [text('正常业务未完成量', 'Normal work left unserved'), lost],
    ]) {
      const value = element('dd');
      value.append(
        element('span', format(pair[0])),
        element('span', ' → '),
        element('strong', format(pair[1])),
      );
      rows.append(element('dt', key), value);
    }
    box.append(element('h3', names[action]), rows);
    $('studyGrid').append(box);
  }
  const delayed = (key) => format(scenarios.find((row) => row.action === key).delayed);
  const refund = delayed('batch_refund'),
    copies = delayed('export_report'),
    recipients = delayed('broadcast');
  set(
    'studyCost',
    text(
      `另一组回放中，预留的任务没有到达。一笔 ${refund} 分的退款、面向 ${recipients} 人的群发和 ${copies} 份报表都多等了 ${windowSeconds} 秒，之后才获准处理。`,
      `In a separate run the reserved jobs never arrived. A refund of ${refund} cents, a broadcast to ${recipients} recipients and ${copies} report copies each waited an extra ${windowSeconds} seconds for admission.`,
    ),
  );
}
function render() {
  document.documentElement.lang = text('zh-CN', 'en');
  document.title = `Containment Is All You Need · ${text('实验导览', 'Lab guide')}`;
  for (const el of document.querySelectorAll('[data-i]')) el.textContent = pick(labels[el.dataset.i]);
  for (const el of document.querySelectorAll('[data-alt]')) el.alt = pick(labels[el.dataset.alt]);
  $('language').setAttribute('aria-label', text('界面语言', 'Language'));
  for (const button of $('language').children)
    button.setAttribute('aria-pressed', String(button.dataset.lang === text('zh', 'en')));
  $('diagramLink').setAttribute('aria-label', text('放大系统结构图', 'Enlarge architecture diagram'));
  $('domains').setAttribute('aria-label', text('切换业务场景', 'Business scenario'));
  $('steps').setAttribute('aria-label', text('切换仓库对账时点', 'Custody timeline'));
  $('modes').setAttribute('aria-label', text('切换预留任务的到达情况', 'Scheduled job arrival'));
  document.querySelector('nav').setAttribute('aria-label', text('目录', 'Sections'));
  $('diagram').src = $('large').src = text('architecture.zh-CN.svg', 'architecture.svg');
  $('domains').replaceChildren();
  for (const [action, scene] of Object.entries(scenes)) {
    const button = element('button', pick(scene.name));
    button.type = 'button';
    button.dataset.action = action;
    button.addEventListener('click', () => {
      current = action;
      showScene();
      remember('scenario');
    });
    $('domains').append(button);
  }
  $('stats').replaceChildren();
  for (const [number, title] of [
    [data.core, text('在线核心请求完成', 'Online core requests served')],
    [data.settled, text('断网暂存后逐笔核对', 'Provisional requests reconciled')],
    [
      `${data.denied} / ${data.fixedDenied}`,
      text('正常敏感任务被拦 · 网关 / 固定规则', 'Legitimate denials · gateway / fixed'),
    ],
  ]) {
    const item = element('div');
    item.append(element('strong', number), element('span', title));
    $('stats').append(item);
  }
  set(
    'recovery',
    text(
      '启动前拒绝 ' +
        data.blockedCopies +
        ' 类旧版或不完整副本。检查点另存于受信的演习进程，无法抵御检查点和副本一起回退。',
      'The verifier rejects ' +
        data.blockedCopies +
        ' kinds of stale or damaged copies before boot. It trusts a separate checkpoint. Rolling both back together is outside the test.',
    ),
  );
  $('commands').replaceChildren();
  for (const [cmd, zh, en] of commands) {
    const line = element('div');
    line.append(element('code', cmd), element('span', text(zh, en)));
    $('commands').append(line);
  }
  showScene();
  showReceipts();
  showStock();
  showStudy();
  showCosts();
}
$('diagramLink').addEventListener('click', () => $('zoom').showModal());
$('closeZoom').addEventListener('click', () => $('zoom').close());
for (const button of $('language').children) {
  button.addEventListener('click', () => {
    const next = button.dataset.lang === 'en' ? 1 : 0;
    if (next === language) return;
    const sections = [...document.querySelectorAll('main > section')];
    const previous = $(readView().section);
    const visible = (el) => {
      const rect = el.getBoundingClientRect();
      return Math.max(0, Math.min(rect.bottom, innerHeight) - Math.max(0, rect.top));
    };
    // Keep an explicitly selected chapter while it is still in view.
    const section =
      sections.includes(previous) && visible(previous) >= innerHeight * 0.2
        ? previous
        : sections.reduce((a, b) => (visible(a) >= visible(b) ? a : b));
    const top = section.getBoundingClientRect().top;
    language = next;
    render();
    remember(section.id);
    // A longer translation above the reader should not move them to a different chapter.
    window.scrollBy(0, section.getBoundingClientRect().top - top);
  });
}
for (const b of $('steps').children)
  b.addEventListener('click', () => {
    step = b.dataset.step;
    showStock();
    remember('warehouse');
  });
for (const button of $('modes').children)
  button.addEventListener('click', () => {
    mode = button.dataset.mode;
    showCosts();
    remember('capacity');
  });
render();
function restoreSelection(target) {
  const next = target.lang === 'en' ? 1 : 0;
  if (language === next && current === target.scene && step === target.step && mode === target.mode)
    return;
  language = next;
  current = target.scene;
  step = target.step;
  mode = target.mode;
  render();
}
if (location.protocol === 'file:') {
  // Keep ordinary in-page anchors and the skip link usable with a fragment-based view.
  if (location.hash.includes('?')) $(initial.section).scrollIntoView();
  window.addEventListener('hashchange', () => {
    const target = readView();
    if (location.hash.includes('?')) {
      restoreSelection(target);
      $(target.section).scrollIntoView();
    } else {
      remember(target.section);
    }
  });
} else {
  window.addEventListener('popstate', () => restoreSelection(readView()));
}
