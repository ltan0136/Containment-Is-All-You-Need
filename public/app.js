const $ = (id) => document.getElementById(id);
const statusNames = {
  queued: '下发待确认',
  checking: '核验中',
  waiting: '等待凭证',
  review: '等待复核',
  approved: '复验中',
  releasing: '解除待确认',
  closed: '已结案',
  conflict: '转人工',
};
const actions = {
  export_members: '会员批量导出',
  batch_refund: '批量退款',
  broadcast: '内容群发',
  export_report: '报表外发',
  dispatch_parcels: '批量出库',
};
const events = {
  signal_correlated: '新告警已关联，证据独立保留',
  new_signal: '新增证据，原审批失效',
  signature_denied: '审批签名与当前复核内容不符',
  review_upgrade: '需重新签署审批',
  adjustment_submitted: '已提交独立补充凭证，等待重新核验',
  adjustment_changed: '补充凭证发生变化，保留限制',
  trial_recheck_requested: '试运行失败后重新核验，原审批无效',
  hold_requested: '已记录局部限制请求',
  hold_confirmed: '网关确认限制生效',
  awaiting_evidence: '等待独立凭证',
  evidence_matched: '双端记录一致',
  evidence_mismatch: '凭证冲突，保留限制',
  approval_recorded: '已记录审批',
  approval_denied: '审批未获允许',
  review_expired: '审批已过期，重新核验',
  trial_failed: '隔离试运行失败',
  release_committed: '复验通过，已提交解除指令',
  release_confirmed: '网关确认本次限制已解除',
  closed_other_holds_remain: '本案已解除，其他限制仍在',
  peer_or_policy_unavailable: '暂时无法确认，稍后重试',
  release_denied: '未满足恢复条件',
  hold_missing: '无法核实本地限制',
  policy_changed: '策略变化，等待核查',
};
const names = {
  wazuh: '外部告警',
  otel: '遥测日志',
  detector: '检测器',
  security: '安全复核',
  owner: '业务复核',
  executor: '控制服务',
};
let selected = '',
  token = '',
  busy = false,
  session = 0;
function el(name, text, cls) {
  const node = document.createElement(name);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function tag(state) {
  return el('span', statusNames[state] || state, `pill ${state}`);
}
function clock(time) {
  return new Date(time).toLocaleTimeString('zh-CN', { hour12: false });
}
async function get(path) {
  const r = await fetch(path, {
    headers: { authorization: `Bearer ${token}` },
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(3500),
  });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}
const coreNames = {
  checkout: '收银',
  collect: '收款',
  publish: '发布',
  statement: '生成报表',
  receive_stock: '收货入库',
};
const units = {
  member_rows: '行',
  cents: '分',
  recipients: '人次',
  external_copies: '份',
  parcels: '件',
};
const blankDetail = $('details').cloneNode(true);
let previousList = '',
  previousDetail = '';
let inventoryBusy = false;
let inventoryVersion = 0;
let nextInventory = 0;
function capacity(parent, label, used, limit, jobs, maxJobs, unit) {
  const cell = el('td');
  cell.setAttribute('data-label', label);
  const amount = el('b', `${used.toLocaleString('zh-CN')} / ${limit.toLocaleString('zh-CN')} ${unit}`);
  const count = el('small', `${jobs} / ${maxJobs} 笔`);
  if (used >= limit || jobs >= maxJobs) cell.className = 'exhausted';
  cell.append(amount, count);
  parent.append(cell);
}
function assetRow(entry) {
  const { scope, core, risk, objective: o, budget: b } = entry;
  const row = el('tr');
  const name = el('th');
  name.scope = 'row';
  name.append(el('code', scope), el('small', actions[risk]));
  const goal = el('td');
  goal.setAttribute('data-label', '核心业务目标');
  goal.append(
    el('b', `${coreNames[core]} ≥ ${o.minCore} 笔，全数完成`),
    el('small', `暂存 ≥ ${o.minDeferred} 笔，恢复后 ${o.maxSettlementMs / 1000} 秒内核对`),
  );
  const status = el('td');
  status.setAttribute('data-label', '当前限制');
  row.append(name, goal, status);
  if (!entry.gatewayReadable || !b) {
    status.append(el('span', '网关读数未知', 'pill conflict'));
    for (const label of ['滚动用量', '累计用量']) {
      const cell = el('td', '无读数', 'muted');
      cell.setAttribute('data-label', label);
      row.append(cell);
    }
    return row;
  }
  const { usage: u, temporary: t } = b;
  const jobs = t?.jobs ?? o.maxRollingJobs;
  const volume = t?.volume ?? o.maxRollingUnits;
  if (b.inventory) {
    const { onHand, staged, transit, delivered, disputed } = b.inventory;
    status.append(el('span', `在库 ${onHand} · 已签收 ${delivered}`, 'pill review'));
    if (staged) status.append(el('span', `待揽收 ${staged} 件`, 'pill'));
    if (transit) status.append(el('span', `运输中 ${transit} 件`, 'pill review'));
    if (disputed) status.append(el('span', `交接争议 ${disputed} 件`, 'pill conflict'));
  }
  if (b.delivery) {
    const { awaiting, partial, confirmed, conflict } = b.delivery;
    status.append(el('span', `外发核验 · 已确认 ${confirmed} 笔`, 'pill review'));
    if (awaiting) status.append(el('span', `等待回执 × ${awaiting}`, 'pill'));
    if (partial) status.append(el('span', `部分签收 × ${partial}`, 'pill'));
    if (conflict) status.append(el('span', `签收不符 × ${conflict}`, 'pill conflict'));
  }
  if (b.reserved?.jobs)
    status.append(
      el('span', `预留 ${b.reserved.jobs} 笔 · ${b.reserved.volume} ${units[o.unit]}`, 'pill review'),
    );
  if (b.safety.manual) status.append(el('span', '人工接管', 'pill conflict'));
  if (b.activeHolds) status.append(el('span', `事件限制 × ${b.activeHolds}`, 'pill'));
  if (t) status.append(el('span', `限流至 ${clock(t.expires)}`, 'pill review'));
  if (u.jobs >= o.maxCumulativeJobs || u.volume >= o.maxCumulativeUnits)
    status.append(el('span', '累计达限', 'pill conflict'));
  else if (u.recentJobs >= jobs || u.recentVolume >= volume)
    status.append(el('span', '窗口达限', 'pill'));
  if (!status.childElementCount) status.append(el('span', '常规限额', 'normal-budget'));
  capacity(row, '滚动用量', u.recentVolume, volume, u.recentJobs, jobs, units[o.unit]);
  capacity(row, '累计用量', u.volume, o.maxCumulativeUnits, u.jobs, o.maxCumulativeJobs, units[o.unit]);
  return row;
}
function unknownInventory() {
  inventoryVersion++;
  nextInventory = 0;
  $('scope-stats').textContent = '未能获取当前用量和限制';
  $('scope-stats').classList.add('warning');
  $('assets').replaceChildren();
  $('sample').textContent = '网关与独立账本状态待核对';
}
async function inventory(force = false) {
  if (inventoryBusy || !token || (!force && Date.now() < nextInventory)) return;
  inventoryBusy = true;
  const epoch = session;
  const version = inventoryVersion;
  try {
    const { entries, observedAt, witnessLive, restrictions } = await get('/v1/assets');
    if (epoch !== session || version !== inventoryVersion) return;
    const readable = entries.filter((x) => x.gatewayReadable && x.budget);
    $('assets').replaceChildren(...entries.map(assetRow));
    const stats = [`网关可读 ${readable.length}/${entries.length}`];
    const awaiting = readable.filter(
      ({ budget: b }) => b.delivery?.awaiting || b.delivery?.partial,
    ).length;
    const custody = readable.filter(({ budget: b }) => b.inventory?.disputed).length;
    const conflicts = readable.filter(({ budget: b }) => b.delivery?.conflict).length;
    if (restrictions && readable.length === entries.length) {
      stats.push(`事件限制 ${restrictions.held}`, `人工接管 ${restrictions.manual}`);
      if (restrictions.temporary) stats.push(`临时限流 ${restrictions.temporary}`);
      if (awaiting) stats.push(`回执未齐 ${awaiting}`);
      if (custody) stats.push(`交接争议 ${custody}`);
      if (conflicts) stats.push(`签收不符 ${conflicts}`);
    } else stats.push('限制与接管总数未知');
    stats.push(witnessLive ? '账本在线' : '账本未响应');
    $('scope-stats').textContent = stats.join('　·　');
    $('scope-stats').classList.toggle(
      'warning',
      custody > 0 ||
        conflicts > 0 ||
        !!restrictions?.manual ||
        !restrictions ||
        !witnessLive ||
        readable.length !== entries.length,
    );
    $('sample').textContent =
      `${clock(observedAt)} 采样　·　统计按业务范围计数。账本在线仅表示进程可访问。${awaiting || conflicts ? '回执未齐或签收不符的范围暂停新外发。' : ''}`;
  } catch {
    if (epoch === session) unknownInventory();
  } finally {
    if (epoch === session) {
      inventoryBusy = false;
      if (version === inventoryVersion) nextInventory = Date.now() + 10000;
    }
  }
}
$('coverage').ontoggle = () => {
  if ($('coverage').open) void inventory(true);
};

function drawList(items) {
  const totals = $('totals');
  const counts = [
    ['已载入', items.length],
    ['待复核', items.filter((x) => x.state === 'review').length],
    ['转人工', items.filter((x) => x.state === 'conflict').length],
    ['已结案', items.filter((x) => x.state === 'closed').length],
  ];
  totals.replaceChildren(
    ...counts.map(([label, n]) => {
      const t = el('div', undefined, 'card number');
      t.append(el('small', label), el('strong', n));
      return t;
    }),
  );
  $('items').replaceChildren(
    ...items.map((x) => {
      const b = el('button', undefined, 'item');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(x.id === selected));
      const top = el('div', undefined, 'heading');
      top.append(el('b', x.scope), tag(x.state));
      b.append(top, el('small', `${actions[x.action]} · ${clock(x.updated)}`), el('code', x.ref));
      b.onclick = () => {
        selected = x.id;
        void refresh();
      };
      return b;
    }),
  );
  if (!items.length) $('items').append(el('p', '无已记录的告警'));
}
function drawDetail(record) {
  const { x, history } = record;
  const title = el('div', undefined, 'heading');
  title.append(el('h2', `${x.scope}　/　${actions[x.action]}`), tag(x.state));
  const target = el('div', undefined, 'summary');
  const unit =
    x.action === 'dispatch_parcels'
      ? '件'
      : x.action === 'broadcast'
        ? '人'
        : x.action === 'export_report'
          ? '份'
          : '分';
  const format = (n) => (n === null ? '待核对' : `${n} ${unit}`);
  for (const [label, value] of [
    ['业务记录', format(x.expected)],
    [x.adjustment ? '核验金额' : '独立回执', format(x.actual)],
    ['已记录审批', `${x.approvals.length} / 2`],
  ]) {
    const cell = el('div');
    cell.append(el('small', label), el('strong', value));
    target.append(cell);
  }
  const latest = el('p', events[x.reason] ?? x.reason, 'notice');
  if (x.state === 'review') latest.append(el('span', `　审批窗口截止 ${clock(x.deadline)}`));
  const meta = el('div', undefined, 'meta');
  meta.append(el('code', `事件 ${x.id}　 /　 v${x.version}`), el('code', `业务 ${x.ref}`));
  meta.append(el('code', `关联告警 ${x.signalCount ?? 1} 条`));
  if (x.review) {
    const labels = {
      member_rows: '行会员记录',
      cents: '分退款',
      recipients: '人次触达',
      external_copies: '份外发报表',
      parcels: '件包裹',
    };
    meta.append(
      el(
        'code',
        `本范围累计 ${x.review.jobs} 笔敏感操作，共 ${x.review.exposure} ${labels[x.review.unit]}　/　签署版本 v${x.review.revision}`,
      ),
    );
  }
  if (x.adjustment) {
    const a = x.adjustment;
    const sign = a.delta > 0 ? '+' : '';
    meta.append(
      el('code', `原始回执 ${a.originalUnits} 分　/　补充记录 ${a.ticket}　${sign}${a.delta} 分`),
    );
  }
  if (x.alertId.startsWith('wz-')) meta.append(el('code', '来源　Wazuh 格式告警'));
  if (x.alertId.startsWith('ot-')) meta.append(el('code', '来源　OpenTelemetry 日志'));
  const heading = el('div', undefined, 'heading');
  const save = el('button', '导出记录 ↓', 'export');
  save.type = 'button';
  save.onclick = () => {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' }),
    );
    const link = el('a');
    link.href = url;
    link.download = `incident-${x.id}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  heading.append(el('h3', '处置时间线'), save);
  const timeline = el('ol');
  for (const row of history.slice().reverse()) {
    const li = el('li');
    li.append(
      el('time', clock(row.at)),
      el('div', events[row.event] ?? row.event),
      el('small', names[row.actor] ?? row.actor),
    );
    timeline.append(li);
  }
  const source = el(
    'p',
    `显示最近 ${history.length} 条记录。策略版本 SHA-256 · ${history.at(-1).policy.slice(0, 12)}`,
    'muted',
  );
  $('details').replaceChildren(title, meta, target, latest, heading, timeline, source);
}
async function refresh() {
  if (busy || !token) return;
  busy = true;
  const epoch = session;
  try {
    const items = await get('/v1/incidents');
    if (epoch !== session) return;
    if (!items.some((x) => x.id === selected)) selected = items[0]?.id || '';
    const id = selected;
    const data = id ? await get(`/v1/incidents/${id}`) : null;
    if (epoch !== session || id !== selected) return;
    const listKey = JSON.stringify([selected, items]);
    if (listKey !== previousList) {
      drawList(items);
      previousList = listKey;
    }
    void inventory();
    const detailKey = JSON.stringify(data);
    if (detailKey !== previousDetail) {
      if (data) drawDetail(data);
      else $('details').replaceWith(blankDetail.cloneNode(true));
      previousDetail = detailKey;
    }
    $('login').hidden = true;
    $('desk').hidden = false;
    $('signout').hidden = false;
    $('connection').textContent = '只读 · 已连接';
    $('last').replaceChildren(el('span', `${clock(Date.now())} 更新`), el('span', '事件每 2 秒刷新'));
  } catch (error) {
    if (epoch !== session) return;
    $('connection').textContent = '连接中断';
    unknownInventory();
    $('last').textContent = '刷新失败，当前为上次快照';
    if (!$('login').hidden) {
      $('message').textContent =
        error.message === '401' || error.message === '403' ? '令牌未获授权' : '无法连接本机服务';
      token = '';
    }
  } finally {
    if (epoch === session) busy = false;
  }
}
$('connect').onsubmit = (event) => {
  event.preventDefault();
  if (busy) return;
  token = $('token').value.trim();
  if (!token) {
    $('message').textContent = '请输入观察员令牌';
    return;
  }
  $('token').value = '';
  void refresh();
};
$('signout').onclick = () => {
  session++;
  token = '';
  selected = previousDetail = previousList = '';
  busy = inventoryBusy = false;
  $('desk').hidden = true;
  $('signout').hidden = true;
  $('coverage').open = false;
  unknownInventory();
  $('details').replaceWith(blankDetail.cloneNode(true));
  for (const key of ['message', 'items', 'totals', 'last']) $(key).replaceChildren();
  $('connection').textContent = '未连接';
  $('token').value = '';
  $('login').hidden = false;
  $('token').focus();
};
setInterval(refresh, 2000);
