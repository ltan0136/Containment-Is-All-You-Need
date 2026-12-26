import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import type { Transport } from '../src/analysis/agent.ts';
import { corroborate, reporter } from '../src/peers.ts';

const pair = () => generateKeyPairSync('ed25519');
const sample = {
  jobs: 3,
  peak: 3,
  refs: 1,
  volume: 120,
  core: 1,
  maxJobs: 100,
  maxVolume: 200,
  previousJobs: 0,
  previousVolume: 0,
};

test('untrusted, repeated and cross-domain assertions cannot replace two independent observations', async (t) => {
  const [local, a, b, unknown] = [pair(), pair(), pair(), pair()];
  const alpha = reporter('store-A17', a.privateKey, local.publicKey, async () => sample);
  const beta = reporter('store-B03', b.privateKey, local.publicKey, async () => sample);
  t.after(async () => {
    await Promise.all([alpha.close(), beta.close()]);
  });
  let replay = false;
  let prior = '';
  // Serve the first valid response to a later independent poll.
  alpha.addHook('onSend', async (_req, res, payload) => {
    if (res.statusCode !== 200) return payload;
    if (replay) return prior;
    prior = String(payload);
    return payload;
  });
  const peers = await Promise.all(
    [alpha, beta].map(async (app, i) => {
      await app.listen({ host: '127.0.0.1', port: 0 });
      const addr = app.server.address();
      assert.ok(addr && typeof addr !== 'string');
      return { port: addr.port, key: [a, b][i].publicKey };
    }),
  );
  let proposals = 0;
  const channel: Transport = async (role) => {
    if (role === 'proposer') proposals++;
    return { status: 200, data: sample };
  };
  await assert.rejects(
    corroborate('store-A17', local.privateKey, [peers[0], { ...peers[1], key: a.publicKey }], channel),
    /distinct/,
  );
  const wrong = await corroborate(
    'store-A17',
    local.privateKey,
    [peers[0], { ...peers[1], key: unknown.publicKey }],
    channel,
  );
  assert.deepEqual(wrong.observations, ['pressure', 'invalid']);
  assert.equal(wrong.submitted, false);
  assert.equal((await corroborate('store-A17', unknown.privateKey, peers, channel)).submitted, false);
  assert.equal((await corroborate('merchant-M21', local.privateKey, peers, channel)).submitted, false);
  assert.equal((await corroborate('store-A17', local.privateKey, peers, channel)).submitted, true);
  assert.deepEqual(Object.keys(JSON.parse(prior)).sort(), ['pressure', 'proof']);
  replay = true;
  const stale = await corroborate('store-A17', local.privateKey, peers, channel);
  assert.deepEqual(stale.observations, ['invalid', 'pressure']);
  assert.equal(stale.submitted, false);
  assert.equal(proposals, 1);
});
