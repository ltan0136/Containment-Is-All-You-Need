import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { jobLimits, limits } from '../src/admission.ts';
import { gatewayStatus, outletStatus } from '../src/continuity.ts';
import { type Config, type Scope, scope, scopes } from '../src/contracts.ts';
import { origin } from '../src/http.ts';
import { ceilings } from '../src/leases.ts';

type Source<T> =
  | { state: 'sampled'; data: T }
  | { state: 'unknown'; reason: 'missing_key' | 'rejected' | 'unavailable' | 'invalid' | 'stale' };
const key = z.string().regex(/^[a-f0-9]{64}$/);
type Site = Pick<Config, 'ports' | 'network'> & {
  gatewayKey?: string;
  outlet?: { scope: Scope; port: number; key?: string };
};
const timeout = 1800;
const maxBytes = 32 * 1024;

// Each credential travels to one fixed service. Bound even a malformed
// response, forbid redirects and never print untrusted error bodies.
async function read<T>(url: string, schema: z.ZodType<T>, token?: string): Promise<Source<T>> {
  let response: Response;
  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(timeout),
      redirect: 'error',
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
  } catch {
    return { state: 'unknown', reason: 'unavailable' };
  }
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel().catch(() => {});
    return {
      state: 'unknown',
      reason: [401, 403].includes(response.status) ? 'rejected' : 'unavailable',
    };
  }
  try {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > maxBytes) {
        await reader.cancel();
        return { state: 'unknown', reason: 'invalid' };
      }
      chunks.push(value);
    }
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    return { state: 'sampled', data: schema.parse(JSON.parse(raw)) };
  } catch {
    return { state: 'unknown', reason: 'invalid' };
  }
}
function direct<T>(base: string, schema: z.ZodType<T>, token?: string): Promise<Source<T>> {
  const validated = key.safeParse(token);
  if (!validated.success) return Promise.resolve({ state: 'unknown', reason: 'missing_key' });
  return read(`${base}/v1/continuity`, schema, validated.data);
}
const heartbeat = z.strictObject({ ok: z.literal(true) });
async function health(url: string) {
  const result = await read(`${url}/healthz`, heartbeat);
  return result.state === 'sampled' ? 'responded' : 'unknown';
}
export function fresh<T extends { sampledAt: number }>(
  result: Source<T>,
  start: number,
  end: number,
): Source<T> {
  // Same trusted host, allowing the same small clock offset as the ledger.
  if (
    result.state === 'sampled' &&
    (end < start ||
      end - start > timeout + 250 ||
      result.data.sampledAt < start - 25 ||
      result.data.sampledAt > end + 25)
  )
    return { state: 'unknown', reason: 'stale' };
  return result;
}

export async function status(site: Site) {
  const outlet = site.outlet;
  const start = Date.now();
  const [g, q, control, ledger] = await Promise.all([
    direct(origin(site, 'gateway'), gatewayStatus, site.gatewayKey),
    outlet
      ? direct(
          `http://${site.network === 'compose' ? 'shop' : '127.0.0.1'}:${outlet.port}`,
          outletStatus.refine((x) => x.scope === outlet.scope),
          outlet.key,
        )
      : null,
    health(origin(site, 'control')),
    health(origin(site, 'ledger')),
  ]);
  const observedAt = Date.now();
  const gateway = fresh(g, start, observedAt);
  const queue = q ? fresh(q, start, observedAt) : { state: 'not_configured' as const };
  const rows = scope.options.map((name) => {
    const { core, risk } = scopes[name];
    const row = gateway.state === 'sampled' ? gateway.data.entries.find((x) => x.scope === name) : null;
    const { unit, window, total } = limits[risk];
    const restriction = row
      ? {
          activeHolds: row.activeHolds,
          manual: row.manual,
          temporaryUntil: row.temporaryUntil,
          reserved: row.reserved,
          usage: row.usage,
          rolling: row.temporaryUntil ? ceilings(name) : { jobs: jobLimits.window, volume: window },
          cumulative: { jobs: jobLimits.total, volume: total },
        }
      : null;
    return {
      scope: name,
      core,
      risk,
      unit,
      activity: !row
        ? 'unknown'
        : row.recentCore
          ? 'recent_commits'
          : row.lastCoreAt === null
            ? 'no_commits'
            : 'quiet',
      recentCore: row?.recentCore ?? null,
      lastCoreAt: row?.lastCoreAt ?? null,
      restriction,
    };
  });
  return {
    schema: 1,
    observedAt,
    windowMs: jobLimits.windowMs,
    health: { control, ledger, detector: 'not_observed' },
    gateway:
      gateway.state === 'sampled'
        ? { state: gateway.state, sampledAt: gateway.data.sampledAt }
        : gateway,
    outlet: queue.state === 'unknown' ? { ...queue, scope: outlet?.scope } : queue,
    rows,
  };
}

type Report = Awaited<ReturnType<typeof status>>;
export function formatStatus(report: Report, zh = false) {
  const t = (en: string, cn: string) => (zh ? cn : en);
  const { gateway, outlet, health } = report;
  const clock = (at: number) => new Date(at).toISOString();
  const reply = (state: string) =>
    state === 'responded' ? t('responded', '有应答') : t('unknown', '未知');
  const why = (reason: string) =>
    ({
      missing_key: t('missing key', '缺少有效读取凭证'),
      rejected: t('credential rejected', '凭证被拒绝'),
      stale: t('time outside sampling interval', '采样时间异常'),
      invalid: t('invalid response', '响应无效'),
      unavailable: t('no usable reply', '无可用响应'),
    })[reason];
  const lines = [
    `${t('Service evidence', '运行记录')}  ${clock(report.observedAt)}`,
    `${t('Health checks only', '仅健康检查')}  ${t('control', '控制器')}=${reply(health.control)}  ${t('ledger', '账本')}=${reply(health.ledger)}  ${t('detector not observed', '检测器未观测')}`,
    gateway.state === 'sampled'
      ? `${t('Gateway sampled', '网关采样')}  ${clock(gateway.sampledAt)}`
      : `${t('Gateway unknown', '网关状态未知')}  ${why(gateway.reason)}`,
  ];
  if (outlet.state === 'sampled') {
    const x = outlet.data;
    lines.push(`${t('Outlet', '业务端')} ${x.scope}  ${clock(x.sampledAt)}`);
    for (const [name, q] of [
      [t('pending', '暂存'), x.pending],
      [t('review', '待复核'), x.review],
    ] as const) {
      const age =
        q.oldestAt === null
          ? ''
          : `  ${t('longest wait', '最长等待')} ${Math.floor((x.sampledAt - q.oldestAt) / 1000)}s`;
      lines.push(`  ${name} ${q.count}${q.more ? '+' : ''}${age}`);
    }
  } else
    lines.push(
      outlet.state === 'unknown'
        ? `${t('Outlet backlog unknown', '业务端积压未知')}  ${why(outlet.reason)}`
        : t('No outlet configured', '未配置独立业务端'),
    );
  const seconds = report.windowMs / 1000;
  lines.push(
    t(
      `Core commits in the last ${seconds}s and last commit (UTC)`,
      `最近 ${seconds} 秒核心提交和上次提交时间（UTC）`,
    ),
  );
  for (const row of report.rows) {
    const r = row.restriction;
    const name = `${row.scope}  ${row.core}`;
    if (!r) {
      lines.push(`${name}  ${t('unknown', '未知')}  ${row.risk}  ${t('unknown', '未知')}`);
      continue;
    }
    const flags = [`${t('holds', '暂停')}=${r.activeHolds}`];
    if (r.manual) flags.push(t('manual takeover', '人工接管'));
    if (r.temporaryUntil) flags.push(`${t('tightened until', '收紧至')} ${clock(r.temporaryUntil)}`);
    if (r.reserved.jobs)
      flags.push(
        `${t('reserved', '预留')} ${r.reserved.jobs} ${t('jobs', '笔')} ${r.reserved.volume} ${row.unit}`,
      );
    const u = r.usage;
    const usage = (jobs: number, volume: number, cap: typeof r.rolling) =>
      `${jobs}/${cap.jobs} ${t('jobs', '笔')} ${volume}/${cap.volume} ${row.unit}`;
    const last =
      row.lastCoreAt === null ? t('no recorded commit', '无提交记录') : clock(row.lastCoreAt);
    const window = usage(u.recentJobs, u.recentVolume, r.rolling);
    const total = usage(u.jobs, u.volume, r.cumulative);
    lines.push(
      `${name}  ${row.recentCore}  ${last}`,
      `  ${row.risk}  ${flags.join('  ')}  ${t('window', '窗口')} ${window}  ${t('total', '累计')} ${total}`,
    );
  }
  lines.push(
    t(
      'Silence does not establish failure. Pending requests may already have committed. This snapshot cannot authorize action or certify delivery.',
      '没有近期提交无法判定停业。暂存请求可能已在网关提交。快照不能授权操作或证明最终交付。',
    ),
  );
  return lines.join('\n');
}

function credential(file: string) {
  try {
    return key.safeParse(readFileSync(file, 'utf8').trim()).data;
  } catch {
    return undefined;
  }
}
async function run(args: string[]) {
  const compose = args[0] === '--compose';
  if (compose) args = args.slice(1);
  if (args.length > 1 || (args.length === 1 && !['--json', '--zh'].includes(args[0]))) {
    console.error('Usage: npm run status -- [--json | --zh]');
    process.exitCode = 2;
    return;
  }
  const result = await status({
    ports: { gateway: 8411, ledger: 8412, control: 8410 },
    network: compose ? 'compose' : undefined,
    gatewayKey: credential(compose ? '/run/status/gateway.token' : '.guard/continuity.token'),
    outlet: compose
      ? { scope: 'store-A17', port: 8413, key: credential('/run/status/outlet.token') }
      : undefined,
  });
  console.log(
    args[0] === '--json' ? JSON.stringify(result, null, 2) : formatStatus(result, args[0] === '--zh'),
  );
  if (result.gateway.state === 'unknown' || result.outlet.state === 'unknown') process.exitCode = 1;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  run(process.argv.slice(2)).catch(() => {
    console.error('Service evidence unavailable.');
    process.exitCode = 1;
  });
}
