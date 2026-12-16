import { Worker } from 'node:worker_threads';
import { RocketSolver, type SolveJob, type SolveResult, type SolveSetup } from './solve.ts';

/**
 * Runs solve jobs. `sticky` routes every job with the same key to the solver that ran the first
 * one, so re-solving a rocket (with moveset locks) reuses that solver's simulation caches.
 */
export interface Solver {
  solve(job: SolveJob, sticky?: string): Promise<SolveResult>;
  close(): Promise<void>;
}

/** Everything on the calling thread (tests, `--workers 0`). */
export class InProcessSolver implements Solver {
  private readonly solver: RocketSolver;

  constructor(setup: SolveSetup) {
    this.solver = new RocketSolver(setup);
  }

  async solve(job: SolveJob): Promise<SolveResult> {
    return this.solver.solve(job);
  }

  async close(): Promise<void> {}
}

interface Task {
  id: number;
  job: SolveJob;
  sticky?: string;
  resolve: (r: SolveResult) => void;
  reject: (e: Error) => void;
}

interface Slot {
  worker: Worker;
  busy: Task | null;
  queue: Task[];
}

/** A fixed set of worker threads, each with its own RocketSolver. */
export class WorkerPool implements Solver {
  private readonly slots: Slot[];
  private readonly shared: Task[] = [];
  private readonly bound = new Map<string, Slot>();
  private nextId = 0;

  constructor(setup: SolveSetup, size: number) {
    this.slots = Array.from({ length: size }, () => {
      const slot: Slot = { worker: new Worker(new URL('./worker.ts', import.meta.url), { workerData: setup }), busy: null, queue: [] };
      slot.worker.on('message', (msg: { id: number; result?: SolveResult; error?: string }) => {
        const task = slot.busy!;
        slot.busy = null;
        if (msg.error !== undefined) task.reject(new Error(`${task.job.rocketId} (${task.job.pool}): ${msg.error}`));
        else task.resolve(msg.result!);
        this.pump();
      });
      slot.worker.on('error', (error) => {
        // A crashed worker takes its queue with it.
        for (const t of [...(slot.busy ? [slot.busy] : []), ...slot.queue]) t.reject(error);
        slot.busy = null;
        slot.queue.length = 0;
      });
      return slot;
    });
  }

  solve(job: SolveJob, sticky?: string): Promise<SolveResult> {
    return new Promise((resolve, reject) => {
      const task: Task = { id: this.nextId++, job, ...(sticky ? { sticky } : {}), resolve, reject };
      const slot = sticky ? this.bound.get(sticky) : undefined;
      (slot ? slot.queue : this.shared).push(task);
      this.pump();
    });
  }

  private pump(): void {
    for (const slot of this.slots) {
      if (slot.busy) continue;
      let task = slot.queue.shift();
      if (!task) {
        // A shared task whose sticky key got bound while it waited belongs to that worker.
        const i = this.shared.findIndex((t) => !t.sticky || !this.bound.has(t.sticky) || this.bound.get(t.sticky) === slot);
        if (i < 0) continue;
        task = this.shared.splice(i, 1)[0]!;
      }
      if (task.sticky && !this.bound.has(task.sticky)) this.bound.set(task.sticky, slot);
      slot.busy = task;
      slot.worker.postMessage({ id: task.id, job: task.job });
    }
    // Shared tasks bound to a busy worker move to its queue.
    for (let i = this.shared.length - 1; i >= 0; i--) {
      const t = this.shared[i]!;
      const owner = t.sticky ? this.bound.get(t.sticky) : undefined;
      if (owner) {
        owner.queue.push(t);
        this.shared.splice(i, 1);
      }
    }
  }

  async close(): Promise<void> {
    await Promise.all(this.slots.map((s) => s.worker.terminate()));
  }
}
