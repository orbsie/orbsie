import { beforeEach, describe, expect, it, vi } from "vitest";
import { committed } from "../src/lib/protocol";
import {
  canonicalSnapshotJSON,
  projectSnapshotToken,
} from "../src/lib/server/project-snapshot-token";

const state = vi.hoisted(() => ({
  query: vi.fn(),
  clientQuery: vi.fn(),
  connect: vi.fn(),
  release: vi.fn(),
  user: vi.fn(),
  boundedJSON: vi.fn(),
  checkOrigin: vi.fn(),
  archive: vi.fn(),
  after: [] as Array<() => unknown>,
}));

// Route handlers run after() callbacks once the response is sent; collect them
// so a test can prove the response never waits for the archive.
vi.mock("next/server", () => ({
  after: (callback: () => unknown) => {
    state.after.push(callback);
  },
}));

vi.mock("@/lib/server/auth", () => ({
  requireUser: state.user,
  database: () => ({ query: state.query, connect: state.connect }),
  checkOrigin: state.checkOrigin,
  boundedJSON: state.boundedJSON,
  HttpError: class HttpError extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
    }
  },
  apiError: (error: unknown) =>
    Response.json(
      { error: error instanceof Error ? error.message : "error" },
      {
        status:
          typeof error === "object" && error && "status" in error
            ? Number(error.status)
            : 500,
      },
    ),
}));
vi.mock("@/lib/server/generated-registry", () => ({
  requireCloudGeneratedModels: vi.fn(),
}));
vi.mock("@/lib/server/storage", () => ({
  archiveProjectSnapshot: state.archive,
}));
vi.mock("@/lib/protocol", async () => import("../src/lib/protocol"));
vi.mock(
  "@/lib/server/project-snapshot-token",
  async () => import("../src/lib/server/project-snapshot-token"),
);

import { GET, PUT } from "../src/app/api/projects/route";

const origin = "http://localhost:3000";
const project = {
  version: 1 as const,
  id: "orb",
  title: "Test world",
  seed: 42,
  revision: 2,
  entities: [],
  environment: { sky: "#dceee9", ground: "#91b977", water: "#59bdbb" },
  messages: [],
};
const proceduralSource = {
  version: 1 as const,
  language: "quickjs" as const,
  seed: 4,
  code: `({version:1,revision:0,output:"box",nodes:[{id:"box",kind:"box",size:[2,2,2]}]})`,
};
const proceduralRecipe = {
  version: 1 as const,
  revision: 0,
  output: "box",
  nodes: [
    {
      id: "box",
      kind: "box" as const,
      size: [2, 2, 2] as [number, number, number],
    },
  ],
};

function row(snapshot = project, overrides: Record<string, unknown> = {}) {
  return {
    id: snapshot.id,
    title: snapshot.title,
    revision: snapshot.revision,
    snapshot,
    updated_at: "2026-09-08T00:00:00.000Z",
    public_url: null,
    publication_revision: null,
    owner_id: "owner",
    ...overrides,
  };
}

function request() {
  return new Request(origin + "/api/projects", {
    method: "PUT",
    headers: { Origin: origin, "Content-Type": "application/json" },
  });
}

function installClient(...responses: Array<{ rows: unknown[] }>) {
  state.clientQuery.mockReset();
  state.clientQuery.mockImplementationOnce(async () => ({ rows: [] }));
  for (const response of responses)
    state.clientQuery.mockImplementationOnce(async () => response);
  state.connect.mockResolvedValue({
    query: state.clientQuery,
    release: state.release,
  });
}

beforeEach(() => {
  state.query.mockReset();
  state.clientQuery.mockReset();
  state.connect.mockReset();
  state.release.mockReset();
  state.user.mockReset();
  state.boundedJSON.mockReset();
  state.checkOrigin.mockReset();
  state.archive.mockReset();
  state.after.length = 0;
  state.user.mockResolvedValue({ id: "owner" });
  state.archive.mockResolvedValue(null);
});

describe("project snapshot tokens", () => {
  it("canonicalizes object key order before hashing", () => {
    const first = { z: 3, nested: { b: 2, a: 1 }, a: [2, { d: 4, c: 5 }] };
    const second = { a: [2, { c: 5, d: 4 }], nested: { a: 1, b: 2 }, z: 3 };

    expect(canonicalSnapshotJSON(first)).toBe(canonicalSnapshotJSON(second));
    expect(projectSnapshotToken(first)).toBe(projectSnapshotToken(second));
    expect(projectSnapshotToken(first)).toMatch(/^[a-f0-9]{64}$/);
    expect(projectSnapshotToken({ title: "1" })).not.toBe(
      projectSnapshotToken({ title: "1.0" }),
    );
    expect(projectSnapshotToken({ value: "true" })).not.toBe(
      projectSnapshotToken({ value: true }),
    );
    expect(projectSnapshotToken({ value: "1" })).not.toBe(
      projectSnapshotToken({ value: 1 }),
    );
  });
});

describe("projects route snapshot CAS", () => {
  it("includes the same token from GET that a fresh PUT returns", async () => {
    const oldSnapshot = { ...project, revision: 1 };
    const newSnapshot = { ...project, revision: 2, title: "Updated world" };
    const oldRow = row(oldSnapshot, { revision: 1 });
    state.query.mockResolvedValue({ rows: [oldRow] });
    const getResponse = await GET(new Request(origin + "/api/projects?id=orb"));
    const getBody = await getResponse.json();
    expect(getBody.project.snapshotToken).toBe(
      projectSnapshotToken(oldSnapshot),
    );

    state.boundedJSON.mockResolvedValue({
      project: newSnapshot,
      baseRevision: 1,
      baseSnapshotToken: getBody.project.snapshotToken,
    });
    installClient({ rows: [oldRow] });
    const putResponse = await PUT(request());

    expect(putResponse.status).toBe(200);
    expect(await putResponse.json()).toEqual({
      revision: 2,
      snapshotToken: projectSnapshotToken(committed(newSnapshot)),
    });
    expect(state.clientQuery).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE orbs"),
      expect.any(Array),
    );
  });

  it("answers a cloud save before its best-effort archive finishes", async () => {
    const stored = { ...project, revision: 1 };
    const incoming = { ...project, revision: 2, title: "Updated world" };
    state.boundedJSON.mockResolvedValue({
      project: incoming,
      baseRevision: 1,
      baseSnapshotToken: projectSnapshotToken(stored),
    });
    installClient({ rows: [row(stored, { revision: 1 })] });
    let finishArchive = () => {};
    state.archive.mockImplementation(
      () =>
        new Promise((resolve) => {
          const timer = setTimeout(() => resolve(null), 5_000);
          finishArchive = () => {
            clearTimeout(timer);
            resolve(null);
          };
        }),
    );

    const started = performance.now();
    const response = await PUT(request());
    const elapsed = performance.now() - started;

    expect(response.status).toBe(200);
    expect(elapsed).toBeLessThan(200);
    const body = await response.json();
    expect(body).not.toHaveProperty("archivePending");
    expect(state.archive).not.toHaveBeenCalled();
    expect(state.after).toHaveLength(1);
    const archived = state.after[0]();
    expect(state.archive).toHaveBeenCalledWith("owner", committed(incoming));
    finishArchive();
    await archived;
  });

  it("keeps a saved world saved when its archive fails", async () => {
    const stored = { ...project, revision: 1 };
    state.boundedJSON.mockResolvedValue({
      project: { ...project, revision: 2 },
      baseRevision: 1,
      baseSnapshotToken: projectSnapshotToken(stored),
    });
    installClient({ rows: [row(stored, { revision: 1 })] });
    state.archive.mockRejectedValue(new Error("gcs offline"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const response = await PUT(request());
    await state.after[0]();

    expect(response.status).toBe(200);
    expect(await response.json()).not.toHaveProperty("archivePending");
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0][0])).not.toContain("gcs offline");
    warn.mockRestore();
  });

  it("rejects a stale token even when its base revision is unchanged", async () => {
    const stored = { ...project, revision: 2, title: "Stored" };
    const incoming = { ...project, revision: 3, title: "Incoming" };
    const storedRow = row(stored);
    const latestRow = row(stored);
    state.boundedJSON.mockResolvedValue({
      project: incoming,
      baseRevision: 2,
      baseSnapshotToken: projectSnapshotToken({ ...stored, title: "Stale" }),
    });
    installClient({ rows: [storedRow] }, { rows: [latestRow] });

    const response = await PUT(request());

    expect(response.status).toBe(409);
    expect((await response.json()).conflict.snapshotToken).toBe(
      projectSnapshotToken(stored),
    );
    expect(
      state.clientQuery.mock.calls.some(([sql]) =>
        String(sql).startsWith("UPDATE orbs"),
      ),
    ).toBe(false);
  });

  it("rejects an existing row when the snapshot token is missing", async () => {
    const stored = { ...project, revision: 2 };
    state.boundedJSON.mockResolvedValue({
      project: { ...project, revision: 3 },
      baseRevision: 2,
    });
    installClient({ rows: [row(stored)] }, { rows: [row(stored)] });

    const response = await PUT(request());

    expect(response.status).toBe(409);
    expect(state.clientQuery).toHaveBeenCalledWith("ROLLBACK");
  });

  it("allows a new row with a null base revision and no token", async () => {
    const fresh = { ...project, id: "new-orb", revision: 0 };
    state.boundedJSON.mockResolvedValue({
      project: fresh,
      baseRevision: null,
    });
    installClient({ rows: [] });

    const response = await PUT(request());

    expect(response.status).toBe(200);
    expect((await response.json()).snapshotToken).toBe(
      projectSnapshotToken(committed(fresh)),
    );
    expect(state.clientQuery).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO orbs"),
      expect.any(Array),
    );
  });

  it("rejects a token on a new row because there is no baseline", async () => {
    const fresh = { ...project, id: "new-orb", revision: 0 };
    state.boundedJSON.mockResolvedValue({
      project: fresh,
      baseRevision: null,
      baseSnapshotToken: "a".repeat(64),
    });
    installClient({ rows: [] });

    const response = await PUT(request());

    expect(response.status).toBe(409);
    expect(
      state.clientQuery.mock.calls.some(([sql]) =>
        String(sql).startsWith("INSERT INTO orbs"),
      ),
    ).toBe(false);
  });

  it("rejects a wrong procedural source hash before opening the database", async () => {
    const authored = {
      ...project,
      entities: [
        {
          id: "shape",
          label: "Shape",
          position: [0, 0, 0],
          scale: [1, 1, 1],
          color: "#6ead60",
          stage: "ready",
          geometry: {
            kind: "generated",
            collision: "none",
            detail: "refined",
            job: {
              backend: "browser-manifold",
              recipe: proceduralRecipe,
              authoring: {
                source: proceduralSource,
                sourceHash: "a".repeat(64),
              },
            },
          },
        },
      ],
    };
    state.boundedJSON.mockResolvedValue({
      project: authored,
      baseRevision: 1,
      baseSnapshotToken: "b".repeat(64),
    });
    const response = await PUT(request());
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "Browser authoring metadata failed its integrity check.",
    });
    expect(state.connect).not.toHaveBeenCalled();
    expect(state.query).not.toHaveBeenCalled();
  });
});
