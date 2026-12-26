import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { assets } from '../assets.ts';
import { alert, type Config, type Incident, id, receipt, ticket } from '../contracts.ts';
import { requestRecheck } from '../control/evidence.ts';
import { reconciler } from '../control/reconcile.ts';
import { repository } from '../control/store.ts';
import { authorize, call, Problem, schedule, server } from '../http.ts';
import { normalizeLog } from '../integrations/otlp.ts';
import { incoming } from '../integrations/wazuh.ts';
import { signature } from '../review.ts';

// Review signatures stay in durable control state and the gateway command path.
function visible({ signatures: _signatures, ...snapshot }: Incident) {
  return snapshot;
}
export function control(c: Config) {
  const store = repository(c);
  const app = server(c.network ? 'control' : undefined);
  store.auditAccess(app);
  app.get('/v1/assets', async (req) => {
    authorize(req, c.tokens, 'observer', 'security', 'owner');
    return assets(c);
  });
  const cancel = schedule(c.interval, reconciler(c, store));
  app.addHook('onClose', async () => {
    cancel();
    store.close();
  });
  const { version } = z
    .object({ version: z.string().regex(/^\d+\.\d+\.\d+$/) })
    .parse(JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')));
  for (const [path, file, type] of [
    ['/', 'index.html', 'text/html'],
    ['/app.js', 'app.js', 'text/javascript'],
    ['/app.css', 'app.css', 'text/css'],
    ['/mark.svg', 'mark.svg', 'image/svg+xml'],
  ]) {
    const source = readFileSync(new URL(`../../public/${file}`, import.meta.url), 'utf8');
    const content = path === '/' ? source.replace('{{version}}', version) : source;
    app.get(path, async (_req, res) => res.type(type).send(content));
  }
  app.get('/metrics', async (req, res) => {
    authorize(req, c.tokens, 'observer');
    return res.type('text/plain; version=0.0.4').send(store.metrics());
  });
  app.get('/v1/incidents', async (req) => {
    authorize(req, c.tokens, 'observer', 'security', 'owner');
    return store.list().map(visible);
  });
  app.get('/v1/incidents/:id', async (req) => {
    authorize(req, c.tokens, 'observer', 'security', 'owner');
    const { x, history, ...data } = store.detail(z.object({ id }).parse(req.params).id);
    return {
      ...data,
      x: visible(x),
      history: history.map((row) => ({ ...row, snapshot: visible(row.snapshot) })),
    };
  });
  app.post('/v1/alerts', async (req, res) => {
    authorize(req, c.tokens, 'detector');
    const signal = alert.parse(req.body);
    if (signal.id.startsWith('wz-') || signal.id.startsWith('ot-'))
      throw new Problem(400, 'reserved_namespace');
    return res.status(202).send(store.intake(signal));
  });
  app.post('/v1/incidents/:id/approvals', async (req) => {
    const role = authorize(req, c.tokens, 'security', 'owner');
    const { version, proof } = z
      .strictObject({ version: z.number().int().positive(), proof: signature.optional() })
      .parse(req.body);
    const incident = z.object({ id }).parse(req.params);
    return visible(store.approve(incident.id, role, version, proof));
  });
  app.post('/v1/integrations/wazuh', async (req, res) => {
    authorize(req, c.tokens, 'wazuh');
    const a = incoming(req.body);
    await verifyAnchor(a);
    return res.status(202).send(store.intake(a, 'wazuh'));
  });
  app.post('/v1/logs', async (req) => {
    authorize(req, c.tokens, 'otel');
    const a = normalizeLog(req.body);
    await verifyAnchor(a);
    store.intake(a, 'otel');
    return {};
  });
  async function verifyAnchor(a: ReturnType<typeof incoming>) {
    const { scope, ref } = a.data;
    const record = await call(c, 'gateway', 'executor', `/v1/records/${scope}/${ref}`).catch(
      () => null,
    );
    if (record?.status === 404) throw new Problem(422, 'unknown_business_reference');
    const check = receipt.safeParse(record?.data);
    if (
      record?.status !== 200 ||
      !check.success ||
      check.data.scope !== scope ||
      check.data.ref !== ref
    )
      throw new Problem(503, 'gateway_unavailable');
  }
  app.post('/v1/incidents/:id/rechecks', async (req) => {
    authorize(req, c.tokens, 'security');
    const p = z.object({ id }).parse(req.params);
    const input = z
      .strictObject({ version: z.number().int().positive(), ticket: ticket.optional() })
      .parse(req.body);
    return visible(await requestRecheck(c, store, p.id, input.version, input.ticket));
  });
  return app;
}
