import { benchmark } from '../src/analysis/benchmark.ts';

console.log(JSON.stringify({ schema: 1, synthetic: true, results: benchmark() }, null, 2));
