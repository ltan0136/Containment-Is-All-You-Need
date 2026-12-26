const data = globalThis.labResults;
const labels = {
  close: ['关闭', 'Close'],
  skip: ['跳到正文', 'Skip to content'],
  scenes: ['业务场景', 'Scenarios'],
  design: ['系统结构', 'Architecture'],
  run: ['复现实验', 'Reproduce'],
  lab: ['自主网络防御实验室', 'Autonomous cyber defense lab'],
  title: ['控制服务掉线，业务能否继续？', 'Can business continue without the controller?'],
  lead: [
    '银行继续出具报表，同时暂停有争议的外发。门店继续收银，同时限制会员资料导出。用相同的请求检验每项决定。',
    'Keep issuing statements while a disputed report stays on hold. Keep taking payments while member exports are restricted. Test each decision against the same requests.',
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
  ['npm run check', '运行类型检查、静态检查和自动化测试', 'Run type checks, lint and tests'],
];
const $ = (id) => document.getElementById(id);
let language = new URLSearchParams(location.search).get('lang') === 'en' ? 1 : 0;
let current = 'export_report';
let mode = 'pressure';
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
function render() {
  document.documentElement.lang = text('zh-CN', 'en');
  document.title = `Containment Is All You Need · ${text('实验导览', 'Lab guide')}`;
  for (const el of document.querySelectorAll('[data-i]')) el.textContent = pick(labels[el.dataset.i]);
  for (const el of document.querySelectorAll('[data-alt]')) el.alt = pick(labels[el.dataset.alt]);
  set('language', text('English', '简体中文'));
  $('language').lang = text('en', 'zh-CN');
  $('diagramLink').setAttribute('aria-label', text('放大系统结构图', 'Enlarge architecture diagram'));
  $('domains').setAttribute('aria-label', text('切换业务场景', 'Business scenario'));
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
  showCosts();
}
$('diagramLink').addEventListener('click', () => $('zoom').showModal());
$('closeZoom').addEventListener('click', () => $('zoom').close());
$('language').addEventListener('click', () => {
  language = 1 - language;
  render();
});
for (const button of $('modes').children)
  button.addEventListener('click', () => {
    mode = button.dataset.mode;
    showCosts();
  });
render();
