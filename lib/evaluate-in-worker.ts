import { Worker } from 'node:worker_threads';
import type { Evaluation, Scenario } from './types';

type EvaluationJob = {
  input: Scenario;
  resolve: (result: Evaluation) => void;
  reject: (error: unknown) => void;
};

type EvaluationWorker = {
  worker: Worker;
  job?: EvaluationJob;
  idleTimer?: NodeJS.Timeout;
  stopping: boolean;
};

// A second worker can serve a short evaluation while one complex solve runs.
const workerLimit = 2;
const idleWorkerMs = 15_000;
const workers = new Set<EvaluationWorker>();
const pending = new Set<EvaluationJob>();

function stopWorker(slot: EvaluationWorker) {
  slot.stopping = true;
  clearTimeout(slot.idleTimer);
  // Keep the worker counted until it exits, including when a request aborts.
  void slot.worker.terminate();
}

function startWorker(): EvaluationWorker {
  const worker = new Worker(new URL('./evaluation-worker.ts', import.meta.url));
  const slot: EvaluationWorker = { worker, stopping: false };
  workers.add(slot);

  worker.on('message', (result: Evaluation) => {
    if (slot.stopping || !slot.job) return;
    slot.job.resolve(result);
    slot.job = undefined;
    worker.unref();
    slot.idleTimer = setTimeout(() => stopWorker(slot), idleWorkerMs).unref();
    dispatch();
  });

  worker.on('error', (error) => {
    slot.stopping = true;
    slot.job?.reject(error);
    slot.job = undefined;
  });

  worker.once('exit', (code) => {
    clearTimeout(slot.idleTimer);
    workers.delete(slot);
    slot.job?.reject(new Error(`Evaluation worker exited before sending a result (${code}).`));
    dispatch();
  });

  return slot;
}

function dispatch() {
  for (const job of pending) {
    let slot = [...workers].find((candidate) => !candidate.job && !candidate.stopping);
    if (!slot && workers.size >= workerLimit) return;
    pending.delete(job);

    try {
      slot ??= startWorker();
      clearTimeout(slot.idleTimer);
      slot.job = job;
      slot.worker.ref();
      slot.worker.postMessage(job.input);
    } catch (error) {
      if (slot) {
        slot.job = undefined;
        stopWorker(slot);
      }
      job.reject(error);
    }
  }
}

export function evaluateInWorker(input: Scenario, signal: AbortSignal) {
  return new Promise<Evaluation>((resolve, reject) => {
    signal.throwIfAborted();
    const job: EvaluationJob = {
      input,
      resolve(result) {
        signal.removeEventListener('abort', abort);
        resolve(result);
      },
      reject(error) {
        signal.removeEventListener('abort', abort);
        reject(error);
      },
    };

    function abort() {
      if (!pending.delete(job)) {
        const slot = [...workers].find((candidate) => candidate.job === job);
        if (slot) {
          slot.job = undefined;
          stopWorker(slot);
        }
      }
      job.reject(signal.reason);
    }

    signal.addEventListener('abort', abort, { once: true });
    pending.add(job);
    dispatch();
  });
}
