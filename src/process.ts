import type { Config, Service } from './contracts.ts';

// Configuration travels over the parent's IPC channel. Only tokens needed by this process are supplied.
process.once('disconnect', () => process.exit(0));
process.once('message', async ({ service, c }: { service: Service; c: Config }) => {
  try {
    if (service === 'detector') {
      const { detector } = await import('./services/detector.ts');
      detector(c);
      process.send?.({ port: 0 });
      return;
    }
    const app =
      service === 'control'
        ? (await import('./services/control.ts')).control(c)
        : service === 'gateway'
          ? (await import('./services/gateway.ts')).gateway(c)
          : (await import('./services/ledger.ts')).ledger(c);
    await app.listen({ host: '127.0.0.1', port: c.ports[service] });
    const addr = app.server.address();
    if (!addr || typeof addr === 'string') throw Error('No TCP address');
    process.send?.({ port: addr.port });
  } catch (error) {
    console.error(service, 'failed to start', error instanceof Error ? error.message : 'unknown error');
    process.exit(1);
  }
});
