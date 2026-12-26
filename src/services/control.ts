import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { alert, type Config, id } from '../contracts.ts';
import { reconciler } from '../control/reconcile.ts';
import { repository } from '../control/store.ts';
import { authorize, schedule, server } from '../http.ts';

export function control(c: Config) {
  const store = repository(c);
  const app = server();
  const cancel = schedule(c.interval, reconciler(c, store));
  app.addHook('onClose', async () => {
    cancel();
    store.close();
  });
  for (const [path, file, type] of [
    ['/', 'index.html', 'text/html'],
    ['/app.js', 'app.js', 'text/javascript'],
    ['/app.css', 'app.css', 'text/css'],
  ]) {
    const content = readFileSync(new URL(`../../public/${file}`, import.meta.url));
    app.get(path, async (_req, res) => res.type(type).send(content));
  }
  app.get('/metrics', async (req, res) => {
    authorize(req, c.tokens, 'observer');
    return res.type('text/plain; version=0.0.4').send(store.metrics());
  });
  app.get('/v1/incidents', async (req) => {
    authorize(req, c.tokens, 'observer', 'security', 'owner');
    return store.list();
  });
  app.get('/v1/incidents/:id', async (req) => {
    authorize(req, c.tokens, 'observer', 'security', 'owner');
    return store.detail(z.object({ id }).parse(req.params).id);
  });
  app.post('/v1/alerts', async (req, res) => {
    authorize(req, c.tokens, 'detector');
    return res.status(202).send(store.intake(alert.parse(req.body)));
  });
  app.post('/v1/incidents/:id/approvals', async (req) => {
    const role = authorize(req, c.tokens, 'security', 'owner');
    const { version } = z.strictObject({ version: z.number().int().positive() }).parse(req.body);
    const incident = z.object({ id }).parse(req.params);
    return store.approve(incident.id, role, version);
  });
  return app;
}
