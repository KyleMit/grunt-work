import { parentPort, workerData } from 'node:worker_threads';
import { RocketSolver, type SolveJob, type SolveSetup } from './solve.ts';

// One RocketSolver per worker thread; its caches persist across the jobs it is sent.
const solver = new RocketSolver(workerData as SolveSetup);

parentPort!.on('message', (msg: { id: number; job: SolveJob }) => {
  try {
    parentPort!.postMessage({ id: msg.id, result: solver.solve(msg.job) });
  } catch (error) {
    parentPort!.postMessage({ id: msg.id, error: error instanceof Error ? (error.stack ?? error.message) : String(error) });
  }
});
