import { cluster, localConfig } from './cluster.ts';
import { scope } from './contracts.ts';
import { deliveryScope } from './delivery-proof.ts';
import { origin } from './http.ts';

const config = localConfig();
for (let i = 2; i < process.argv.length; i += 2) {
  const flag = process.argv[i];
  if (flag === '--delivery') {
    const name = deliveryScope.parse(process.argv[i + 1]);
    config.delivery ??= [];
    if (config.delivery.includes(name)) throw Error('Duplicate distribution scope');
    config.delivery.push(name);
    console.log(`Enrolling persistent delivery checks for ${name}`);
    continue;
  }
  if ((flag !== '--autonomy' && flag !== '--reserve') || !process.argv[i + 1])
    throw Error('Usage: npm start -- [--autonomy SCOPE] [--reserve SCOPE] [--delivery SCOPE]...');
  const feature = flag === '--reserve' ? 'reserve' : 'autonomy';
  if (config[feature]) throw Error('Each feature is limited to one scope');
  config[feature] = scope.parse(process.argv[i + 1]);
  console.log(`${feature} enabled for ${config[feature]}`);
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
