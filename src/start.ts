import { cluster, localConfig } from './cluster.ts';
import { scope } from './contracts.ts';
import { origin } from './http.ts';

const config = localConfig();
if (process.argv.length > 2) {
  if (process.argv.length !== 4 || process.argv[2] !== '--autonomy')
    throw Error('Usage: npm start -- [--autonomy SCOPE]');
  config.autonomy = scope.parse(process.argv[3]);
  console.log(`Temporary limits enabled for ${config.autonomy}`);
}
const lab = cluster(config, (name) =>
  console.error(`${name} exited. Other services are still running. Restart the stack to recover.`),
);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await lab.shutdown();
    process.exit(0);
  });
}
try {
  await lab.startAll();
  console.log(`Containment Is All You Need | ${origin(config, 'control')}
Open a second terminal and run npm run example
Use npm run operator -- viewer for the local read-only token
The state directory is .guard/ — keep it private. Ctrl+C to stop.`);
} catch (e) {
  await lab.shutdown();
  throw e;
}
