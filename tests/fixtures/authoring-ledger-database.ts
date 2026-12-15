/**
 * In-memory stand-in for the authoring-run and trial-usage tables.
 *
 * Transactions run one at a time (a stricter model than PostgreSQL row locks)
 * and ROLLBACK restores the state seen at BEGIN. Savepoints follow PostgreSQL:
 * after a failed statement every command but ROLLBACK or ROLLBACK TO SAVEPOINT
 * fails, and COMMIT of such a transaction rolls it back. Each run-row
 * statement keeps the WHERE guards of the real SQL, so a stale phase or slot
 * count changes no row, and every statement is logged so tests can check lock
 * order. Any statement the fixture does not know fails the test.
 */

type Phase =
  | "active"
  | "completed"
  | "reviewing"
  | "final-review"
  | "finalized"
  | "failed";

export type FakeRun = {
  run_id: string;
  identity_hash: string;
  project_id: string;
  provider: string;
  model: string;
  effort: string | null;
  request_fingerprint: string;
  review_profile: string;
  initial_revision: number;
  initial_scene_digest: string;
  phase: Phase;
  remaining_review_slots: number;
  phase_token_hash: string | null;
  phase_token_expires_at: Date | null;
  completed_revision: number | null;
  completed_scene_digest: string | null;
  recovered_from_run_id: string | null;
  failed_at: Date | null;
  created_at: Date;
  expires_at: Date;
  updated_at: Date;
  extended_checkpoint_revision: number | null;
  extended_checkpoint_digest: string | null;
  extended_review_lease_until: Date | null;
  detached_review_job_id: string | null;
  detached_review_payload: string | null;
  detached_review_pending_save: boolean;
};

type Result = { rows: Record<string, unknown>[]; rowCount: number };

const normalize = (text: string) => text.replace(/\s+/g, " ").trim();

export function authoringLedgerDatabase() {
  let runs = new Map<string, FakeRun>();
  let usage = new Map<string, number>();
  /** Every statement in execution order, with its parameters. */
  const statements: { text: string; params: unknown[] }[] = [];
  let tail = Promise.resolve();
  let transactions = 0;
  const hooks: {
    beforeStatement?: (text: string, params: unknown[]) => void;
  } = {};

  const now = () => new Date(Date.now());
  const ok = (rows: Record<string, unknown>[] = [], rowCount = rows.length) =>
    ({ rows, rowCount }) satisfies Result;

  function lockedRow(run: FakeRun) {
    const at = Date.now();
    return {
      ...run,
      live: run.expires_at.getTime() > at,
      token_live:
        run.phase_token_expires_at !== null &&
        run.phase_token_expires_at.getTime() > at,
      extended_review_stale: false,
      detached_review_save_due: false,
    };
  }

  /** The CHECK constraints of orbsie_authoring_runs that slots can break. */
  function violatesCheck(run: FakeRun) {
    return (
      (run.review_profile === "standard" &&
        (run.remaining_review_slots < 0 || run.remaining_review_slots > 3)) ||
      (run.phase === "finalized" && run.remaining_review_slots !== 0) ||
      (run.phase === "failed" && run.failed_at === null) ||
      (run.phase_token_hash === null) !== (run.phase_token_expires_at === null)
    );
  }

  function execute(rawText: string, params: unknown[]): Result {
    const text = normalize(rawText);
    statements.push({ text, params });
    hooks.beforeStatement?.(text, params);
    if (!/^(UPDATE|INSERT INTO) orbsie_authoring_runs /.test(text))
      return apply(text, params);
    const before = copyState().runs;
    const result = apply(text, params);
    if ([...runs.values()].some(violatesCheck)) {
      runs = before;
      throw Object.assign(
        Error(
          'new row for relation "orbsie_authoring_runs" violates check constraint',
        ),
        { code: "23514" },
      );
    }
    return result;
  }

  function apply(text: string, params: unknown[]): Result {
    const at = now();
    if (text.startsWith("SET LOCAL ")) return ok();

    // orbsie_trial_usage
    if (
      text ===
      "INSERT INTO orbsie_trial_usage(bucket) VALUES ($1) ON CONFLICT DO NOTHING"
    ) {
      const key = String(params[0]);
      if (!usage.has(key)) usage.set(key, 0);
      return ok();
    }
    if (
      text === "SELECT used FROM orbsie_trial_usage WHERE bucket=$1 FOR UPDATE"
    ) {
      const key = String(params[0]);
      return usage.has(key) ? ok([{ used: usage.get(key)! }]) : ok();
    }
    if (
      text ===
      "UPDATE orbsie_trial_usage SET used=used+CASE WHEN bucket LIKE 'global:%' THEN $2 ELSE 1 END, updated_at=now() WHERE bucket = ANY($1::text[]) RETURNING bucket, used"
    ) {
      const rows = (params[0] as string[])
        .filter((key) => usage.has(key))
        .map((key) => {
          const used =
            usage.get(key)! +
            (key.startsWith("global:") ? Number(params[1]) : 1);
          usage.set(key, used);
          return { bucket: key, used };
        });
      return ok(rows);
    }
    if (
      text ===
      "UPDATE orbsie_trial_usage SET used=used-$2, updated_at=now() WHERE bucket = ANY($1::text[]) AND used >= $2 RETURNING bucket, used"
    ) {
      const units = Number(params[1]);
      const rows = (params[0] as string[])
        .filter((key) => usage.has(key) && usage.get(key)! >= units)
        .map((key) => {
          const used = usage.get(key)! - units;
          usage.set(key, used);
          return { bucket: key, used };
        });
      return ok(rows);
    }
    if (
      text ===
      "SELECT bucket, used FROM orbsie_trial_usage WHERE bucket = ANY($1::text[])"
    )
      return ok(
        (params[0] as string[])
          .filter((key) => usage.has(key))
          .map((key) => ({ bucket: key, used: usage.get(key)! })),
      );

    // orbsie_authoring_runs
    if (
      text.startsWith(
        "INSERT INTO orbsie_authoring_runs (run_id,identity_hash,project_id,provider,model,effort,request_fingerprint,initial_revision,initial_scene_digest,phase,remaining_review_slots,phase_token_hash,phase_token_expires_at,expires_at,review_profile) VALUES",
      )
    ) {
      const expires = new Date(at.getTime() + Number(params[11]) * 60_000);
      runs.set(String(params[0]), {
        run_id: String(params[0]),
        identity_hash: String(params[1]),
        project_id: String(params[2]),
        provider: String(params[3]),
        model: String(params[4]),
        effort: (params[5] as string | null) ?? null,
        request_fingerprint: String(params[6]),
        initial_revision: Number(params[7]),
        initial_scene_digest: String(params[8]),
        phase: "active",
        remaining_review_slots: Number(params[9]),
        phase_token_hash: String(params[10]),
        phase_token_expires_at: expires,
        review_profile: String(params[12]),
        completed_revision: null,
        completed_scene_digest: null,
        recovered_from_run_id: null,
        failed_at: null,
        created_at: at,
        expires_at: expires,
        updated_at: at,
        extended_checkpoint_revision: null,
        extended_checkpoint_digest: null,
        extended_review_lease_until: null,
        detached_review_job_id: null,
        detached_review_payload: null,
        detached_review_pending_save: false,
      });
      return ok([{ expires_at: expires }]);
    }
    if (
      text.startsWith(
        "INSERT INTO orbsie_authoring_runs (run_id,identity_hash,project_id,provider,model,effort,request_fingerprint,initial_revision,initial_scene_digest,phase,remaining_review_slots,completed_revision,completed_scene_digest,recovered_from_run_id,expires_at) VALUES",
      )
    ) {
      const parent = String(params[10]);
      if (
        [...runs.values()].some((run) => run.recovered_from_run_id === parent)
      )
        throw Object.assign(Error("duplicate recovered run"), {
          code: "23505",
          constraint: "orbsie_authoring_runs_recovered_from_run_id_idx",
        });
      const expires = new Date(at.getTime() + Number(params[11]) * 60_000);
      runs.set(String(params[0]), {
        run_id: String(params[0]),
        identity_hash: String(params[1]),
        project_id: String(params[2]),
        provider: String(params[3]),
        model: String(params[4]),
        effort: (params[5] as string | null) ?? null,
        request_fingerprint: String(params[6]),
        initial_revision: Number(params[7]),
        initial_scene_digest: String(params[8]),
        phase: "completed",
        remaining_review_slots: Number(params[9]),
        phase_token_hash: null,
        phase_token_expires_at: null,
        review_profile: "standard",
        completed_revision: Number(params[7]),
        completed_scene_digest: String(params[8]),
        recovered_from_run_id: parent,
        failed_at: null,
        created_at: at,
        expires_at: expires,
        updated_at: at,
        extended_checkpoint_revision: null,
        extended_checkpoint_digest: null,
        extended_review_lease_until: null,
        detached_review_job_id: null,
        detached_review_payload: null,
        detached_review_pending_save: false,
      });
      return ok([{ expires_at: expires }]);
    }
    if (
      text ===
      "SELECT run_id FROM orbsie_authoring_runs WHERE run_id=$1 AND review_profile='extended' FOR UPDATE"
    ) {
      const run = runs.get(String(params[0]));
      return run?.review_profile === "extended"
        ? ok([{ run_id: run.run_id }])
        : ok();
    }
    if (
      text.startsWith("SELECT run_id,identity_hash,project_id") &&
      text.endsWith("FROM orbsie_authoring_runs WHERE run_id=$1 FOR UPDATE")
    ) {
      const run = runs.get(String(params[0]));
      return run ? ok([lockedRow(run)]) : ok();
    }
    if (
      text.startsWith("SELECT run_id,identity_hash,project_id") &&
      text.endsWith("FROM orbsie_authoring_runs WHERE run_id=$1")
    ) {
      const run = runs.get(String(params[0]));
      return run
        ? ok([
            {
              ...run,
              live: run.expires_at.getTime() > Date.now(),
              stale_review: false,
            },
          ])
        : ok();
    }
    if (
      text.startsWith(
        "SELECT phase,provider,remaining_review_slots,recovered_from_run_id,created_at FROM orbsie_authoring_runs WHERE run_id=$1",
      ) &&
      text.endsWith("FOR UPDATE")
    ) {
      const run = runs.get(String(params[0]));
      return run
        ? ok([
            {
              phase: run.phase,
              provider: run.provider,
              remaining_review_slots: run.remaining_review_slots,
              recovered_from_run_id: run.recovered_from_run_id,
              created_at: run.created_at,
            },
          ])
        : ok();
    }
    if (
      text.startsWith(
        "UPDATE orbsie_authoring_runs SET phase='completed',completed_revision=$2,completed_scene_digest=$3,",
      )
    ) {
      const run = runs.get(String(params[0]));
      if (!run || run.phase !== "active" || run.expires_at <= at)
        return ok([], 0);
      Object.assign(run, {
        phase: "completed",
        completed_revision: Number(params[1]),
        completed_scene_digest: String(params[2]),
        updated_at: at,
      });
      return ok([], 1);
    }
    if (
      text.startsWith(
        "UPDATE orbsie_authoring_runs SET remaining_review_slots=remaining_review_slots-1, updated_at=clock_timestamp() WHERE run_id=$1 AND phase='active' AND remaining_review_slots=$2",
      )
    ) {
      const run = runs.get(String(params[0]));
      if (
        !run ||
        run.phase !== "active" ||
        run.remaining_review_slots !== Number(params[1]) ||
        run.expires_at <= at
      )
        return ok([], 0);
      run.remaining_review_slots -= 1;
      run.updated_at = at;
      return ok([{ remaining_review_slots: run.remaining_review_slots }]);
    }
    if (
      text.startsWith(
        "UPDATE orbsie_authoring_runs SET phase=$2,remaining_review_slots=$3, completed_revision=$4,",
      ) &&
      text.endsWith(
        "WHERE run_id=$1 AND phase=$6 AND expires_at > clock_timestamp()",
      )
    ) {
      // Review completion: the standard (unarchived) path keeps its token.
      const run = runs.get(String(params[0]));
      if (!run || run.phase !== params[5] || run.expires_at <= at)
        return ok([], 0);
      Object.assign(run, {
        phase: params[1],
        remaining_review_slots: Number(params[2]),
        completed_revision: Number(params[3]),
        completed_scene_digest: String(params[4]),
        ...(params[6]
          ? { phase_token_hash: null, phase_token_expires_at: null }
          : {}),
        updated_at: at,
      });
      return ok([], 1);
    }
    if (
      text.startsWith(
        "UPDATE orbsie_authoring_runs SET phase=$2,remaining_review_slots=remaining_review_slots-1,",
      )
    ) {
      const run = runs.get(String(params[0]));
      if (
        !run ||
        run.phase !== "completed" ||
        run.remaining_review_slots !== Number(params[3]) ||
        run.expires_at <= at
      )
        return ok([], 0);
      Object.assign(run, {
        phase: params[1],
        remaining_review_slots: run.remaining_review_slots - 1,
        phase_token_hash: String(params[2]),
        phase_token_expires_at: new Date(
          Math.min(
            run.expires_at.getTime(),
            at.getTime() + Number(params[4]) * 60_000,
          ),
        ),
        updated_at: at,
      });
      return ok([], 1);
    }
    if (
      text.startsWith("UPDATE orbsie_authoring_runs SET phase='failed'") &&
      text.includes(
        "WHERE run_id=$1 AND phase=$2 AND expires_at > clock_timestamp()",
      )
    ) {
      const run = runs.get(String(params[0]));
      if (!run || run.phase !== params[1] || run.expires_at <= at)
        return ok([], 0);
      Object.assign(run, {
        phase: "failed",
        failed_at: at,
        phase_token_hash: null,
        phase_token_expires_at: null,
        extended_review_lease_until: null,
        detached_review_job_id: null,
        detached_review_payload: null,
        detached_review_pending_save: false,
        updated_at: at,
      });
      return ok([], 1);
    }
    if (
      text.startsWith("UPDATE orbsie_authoring_runs SET phase='failed'") &&
      text.includes(
        "WHERE run_id=$1 AND review_profile='standard' AND phase IN ('reviewing','final-review')",
      )
    ) {
      // The staleness check is time based; tests reclaim by ageing updated_at.
      const run = runs.get(String(params[0]));
      const lease = Number(run?.model === params[1] ? params[3] : params[2]);
      if (
        !run ||
        run.review_profile !== "standard" ||
        (run.phase !== "reviewing" && run.phase !== "final-review") ||
        run.updated_at.getTime() + lease * 1000 > at.getTime()
      )
        return ok([], 0);
      Object.assign(run, {
        phase: "failed",
        failed_at: at,
        phase_token_hash: null,
        phase_token_expires_at: null,
        updated_at: at,
      });
      return ok([], 1);
    }
    if (
      text ===
      "SELECT run_id,phase,remaining_review_slots,recovered_from_run_id,created_at FROM orbsie_authoring_runs WHERE provider='free' AND remaining_review_slots > 0 AND expires_at <= statement_timestamp() AND expires_at > statement_timestamp() - interval '1 day' ORDER BY expires_at LIMIT $1 FOR UPDATE SKIP LOCKED"
    ) {
      const dayAgo = at.getTime() - 24 * 60 * 60 * 1000;
      return ok(
        [...runs.values()]
          .filter(
            (run) =>
              run.provider === "free" &&
              run.remaining_review_slots > 0 &&
              run.expires_at <= at &&
              run.expires_at.getTime() > dayAgo,
          )
          .sort((a, b) => a.expires_at.getTime() - b.expires_at.getTime())
          .slice(0, Number(params[0]))
          .map((run) => ({
            run_id: run.run_id,
            phase: run.phase,
            remaining_review_slots: run.remaining_review_slots,
            recovered_from_run_id: run.recovered_from_run_id,
            created_at: run.created_at,
          })),
      );
    }
    if (
      text ===
      "UPDATE orbsie_authoring_runs SET remaining_review_slots=0 WHERE run_id=$1 AND provider='free' AND remaining_review_slots=$2"
    ) {
      const run = runs.get(String(params[0]));
      if (
        !run ||
        run.provider !== "free" ||
        run.remaining_review_slots !== Number(params[1])
      )
        return ok([], 0);
      run.remaining_review_slots = 0;
      return ok([], 1);
    }
    throw Error(`Unhandled synthetic ledger statement: ${text}`);
  }

  type State = { runs: Map<string, FakeRun>; usage: Map<string, number> };
  function copyState(state: State = { runs, usage }): State {
    return {
      runs: new Map(
        [...state.runs].map(([id, run]) => [id, structuredClone(run)]),
      ),
      usage: new Map(state.usage),
    };
  }

  async function connect() {
    let release!: () => void;
    const previous = tail;
    tail = new Promise<void>((resolve) => (release = resolve));
    await previous;
    transactions += 1;
    let snapshot: State | undefined;
    let savepoints: (State & { name: string })[] = [];
    let aborted = false;
    let released = false;
    const restore = (state: State) => {
      runs = state.runs;
      usage = state.usage;
    };
    const endTransaction = (keep: boolean) => {
      if (!keep && snapshot) restore(snapshot);
      snapshot = undefined;
      savepoints = [];
      aborted = false;
      return ok();
    };
    const savepointIndex = (name: string) => {
      const index = savepoints.findLastIndex((entry) => entry.name === name);
      if (index < 0) throw Error(`savepoint "${name}" does not exist`);
      return index;
    };
    return {
      async query(text: string, params: unknown[] = []) {
        // Yield like a network round trip so concurrent callers interleave.
        await Promise.resolve();
        if (text === "BEGIN") {
          snapshot = copyState();
          return ok();
        }
        // PostgreSQL turns COMMIT of a failed transaction into ROLLBACK.
        if (text === "COMMIT") return endTransaction(!aborted);
        if (text === "ROLLBACK") return endTransaction(false);
        const savepoint =
          /^(SAVEPOINT|RELEASE SAVEPOINT|ROLLBACK TO SAVEPOINT) (\w+)$/.exec(
            text,
          );
        if (savepoint?.[1] === "ROLLBACK TO SAVEPOINT") {
          statements.push({ text, params });
          const index = savepointIndex(savepoint[2]);
          restore(copyState(savepoints[index]));
          savepoints = savepoints.slice(0, index + 1);
          aborted = false;
          return ok();
        }
        if (aborted)
          throw Object.assign(
            Error(
              "current transaction is aborted, commands ignored until end of transaction block",
            ),
            { code: "25P02" },
          );
        if (savepoint?.[1] === "SAVEPOINT") {
          statements.push({ text, params });
          savepoints.push({ ...copyState(), name: savepoint[2] });
          return ok();
        }
        if (savepoint?.[1] === "RELEASE SAVEPOINT") {
          statements.push({ text, params });
          savepoints = savepoints.slice(0, savepointIndex(savepoint[2]));
          return ok();
        }
        try {
          return execute(text, params);
        } catch (error) {
          if (snapshot) aborted = true;
          throw error;
        }
      },
      release() {
        if (released) return;
        released = true;
        release();
      },
    };
  }

  return {
    pool: {
      connect,
      async query(text: string, params: unknown[] = []) {
        return execute(text, params);
      },
    },
    hooks,
    statements,
    get transactions() {
      return transactions;
    },
    run(runId: string) {
      return runs.get(runId);
    },
    usage(key: string) {
      return usage.get(key);
    },
    setUsage(key: string, used: number) {
      usage.set(key, used);
    },
    deleteUsage(key: string) {
      usage.delete(key);
    },
    usageSnapshot() {
      return new Map(usage);
    },
    /** Bucket keys in the order this database locked them. */
    bucketLocks() {
      return statements
        .filter(
          ({ text }) =>
            text ===
            "SELECT used FROM orbsie_trial_usage WHERE bucket=$1 FOR UPDATE",
        )
        .map(({ params }) => String(params[0]));
    },
  };
}
