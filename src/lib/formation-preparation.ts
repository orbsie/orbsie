import { afterNextFrame } from "./main-thread-yield";
import { frameKeepAwake } from "./render-budget";

/**
 * One slice of a formation's preparation. It returns the next slice, if any,
 * which runs after it in the same drain while the budget lasts, or first in
 * the next one. A job's last slice usually hands its shape to React.
 */
export type FormationPreparationStep = () => FormationPreparationStep | void;

export interface FormationPreparationHost {
  now(): number;
  /** Runs `drain` in a task of its own, after the next frame is produced. */
  requestDrain(drain: () => void): void;
  /** Keeps every display frame while work waits; returns the release. */
  hold?(): () => void;
}

/**
 * Wall time one drain may spend on preparation before it yields to the next
 * frame. At least one step runs per drain, so a slow device still advances
 * one shape per frame.
 */
export const FORMATION_PREPARATION_BUDGET_MS = 6;

type Job = { step: FormationPreparationStep; state: "queued" | "ended" };

/**
 * Building a shape and sampling its seed particles can take tens of
 * milliseconds on a phone, and a burst of streamed records asks for many at
 * once. Formations that replace a shape already on screen queue that work
 * here instead of doing it inside the React commit that applied the record.
 * The queue drains in first-in, first-out order after each frame, within a
 * time budget, and at most one job finishes per drain: the shape it hands to
 * React commits (and starts its morph) in a render the budget cannot see, so
 * one per frame keeps that render small. Every shape still forms, in the
 * order its records arrived, without one long task. The displayed shape
 * keeps forming until its successor is ready, then morphs into it as before.
 */
export class FormationPreparationQueue {
  private jobs: Job[] = [];
  private live = 0;
  private requested = false;
  private release: (() => void) | undefined;

  constructor(
    private readonly host: FormationPreparationHost,
    private readonly budgetMs = FORMATION_PREPARATION_BUDGET_MS,
  ) {}

  /** Queued jobs that have not finished or been cancelled. */
  get pending(): number {
    return this.live;
  }

  /** Queues a job; the returned function cancels it if it has not ended. */
  enqueue(step: FormationPreparationStep): () => void {
    const job: Job = { step, state: "queued" };
    this.jobs.push(job);
    this.live += 1;
    this.release ??= this.host.hold?.();
    this.request();
    return () => this.end(job);
  }

  /** Runs queued steps in order until the budget is spent or a job ends. */
  drain(): void {
    this.requested = false;
    const started = this.host.now();
    try {
      while (this.live > 0) {
        const job = this.jobs.find(({ state }) => state === "queued");
        if (!job) break;
        let next: FormationPreparationStep | void;
        try {
          next = job.step();
        } catch (error) {
          this.end(job);
          throw error;
        }
        if (job.state === "queued") {
          if (typeof next !== "function") {
            this.end(job);
            break;
          }
          job.step = next;
        }
        if (this.host.now() - started >= this.budgetMs) break;
      }
    } finally {
      this.jobs = this.jobs.filter(({ state }) => state === "queued");
      if (this.live > 0) this.request();
    }
  }

  private end(job: Job) {
    if (job.state === "ended") return;
    job.state = "ended";
    this.live -= 1;
    if (this.live > 0) return;
    this.jobs = [];
    const release = this.release;
    this.release = undefined;
    release?.();
  }

  private request() {
    if (this.requested || this.live === 0) return;
    this.requested = true;
    this.host.requestDrain(() => this.drain());
  }
}

/** The page's queue: drains in a task of its own right after a frame. */
export const formationPreparation = new FormationPreparationQueue({
  now: () => performance.now(),
  requestDrain: afterNextFrame,
  hold: () => frameKeepAwake.hold(),
});
