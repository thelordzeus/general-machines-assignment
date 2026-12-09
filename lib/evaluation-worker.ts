import { parentPort } from 'node:worker_threads';
import type { Scenario } from './types';
import { evaluate } from './zoning';

const port = parentPort;
if (!port) throw new Error('Scenario evaluation requires a worker thread.');

port.on('message', (input: Scenario) => {
  port.postMessage(evaluate(input));
});
