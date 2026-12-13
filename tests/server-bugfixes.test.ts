import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { zipSync } from "fflate";
import { blankProject, projectSchema, type Entity, type Project } from "../src/lib/protocol";
import { projectPlaybackEntities } from "../src/lib/campaign-world";
import { bundleGeneratedAssets } from "../src/lib/generated-bundle";
import { readOrbArchive } from "../src/lib/orb-archive";
import {
  generatedModelPath,
  type GeneratedModel,
} from "../src/lib/generated-models";
import { generatedGLBBounds } from "../src/lib/generated-glb";
import { assertBrowserProceduralIntegrity } from "../src/lib/server/browser-procedural-integrity";
import {
  makePublicationManifest,
  type PublicationFile,
} from "../src/lib/server/publication-artifact";

const confirmMock = vi.hoisted(() => ({
  confirmInitialDetachedReview: vi.fn(),
  resolveAuthoringRequestIdentity: vi.fn(),
}));

const fixtureGlb = new Uint8Array(
  readFileSync("public/models/kenney/nature-kit/tree_default.glb"),
);
const secondFixtureGlb = new Uint8Array(
  readFileSync("public/models/kenney/nature-kit/rock_largeA.glb"),
);

const minimalGame = {
  instructions: "Press Up to continue.",
  rules: [
    {
      id: "go",
      trigger: { type: "input" as const, action: "up" as const },
      actions: [{ type: "win" as const }],
    },
  ],
};

function makeGeneratedModel(bytes: Uint8Array = fixtureGlb): GeneratedModel {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return {
    glb: bytes,
    metadata: {
      sha256,
      bytes: bytes.byteLength,
      source: "browser-manifold",
      version: 1,
      kernelVersion: "3.3.2",
      bounds: generatedGLBBounds(bytes),
      createdAt: "2026-12-02T00:00:00.000Z",
    },
  };
}

function generatedEntity(id: string, record: GeneratedModel): Entity {
  return {
    id,
    label: id,
    position: [0, 0, 0],
    scale: [1, 1, 1],
    color: "#cc8844",
    stage: "ready",
    geometry: {
      kind: "generated",
      collision: "none",
      detail: "refined",
      job: {
        backend: "browser-manifold",
        recipe: {
          version: 1,
          revision: 1,
          output: "root",
          nodes: [
            {
              id: "root",
              kind: "box",
              size: [1, 1, 1],
            },
          ],
        },
      },
      model: record.metadata,
    },
  };
}

function makeCampaignProject(
  startEntities: Entity[],
  level2Entities: Entity[],
): Project {
  const base = blankProject();
  return projectSchema.parse({
    ...base,
    revision: 3,
    entities: startEntities,
    game: minimalGame,
    campaign: {
      manifest: {
        version: 1,
        startLevelId: "entry",
        levels: [
          { id: "entry", label: "Entry" },
          { id: "stage-2", label: "Stage 2" },
        ],
        transitions: [
          { id: "route-2", fromLevelId: "entry", toLevelId: "stage-2" },
        ],
        finishLevelIds: ["stage-2"],
        carry: { score: false, moduleIds: [] },
      },
      levels: [
        {
          id: "stage-2",
          revision: 2,
          scene: {
            entities: level2Entities,
            environment: base.environment,
            game: minimalGame,
          },
        },
      ],
    },
  });
}

describe("Bug #3: campaign archive export/import with generated models", () => {
  it("imports a campaign ZIP when generated models exist only in a non-start level", async () => {
    const record = makeGeneratedModel();
    const campaign = makeCampaignProject([], [generatedEntity("level2-model", record)]);
    const bundled = await bundleGeneratedAssets(
      { entities: projectPlaybackEntities(campaign) },
      async (hash) => {
        expect(hash).toBe(record.metadata.sha256);
        return record;
      },
    );
    const archive = zipSync(
      {
        "project.json": new TextEncoder().encode(JSON.stringify(campaign)),
        ...bundled,
      },
      { level: 0 },
    );
    const imported = await readOrbArchive(archive);
    expect(imported.models).toHaveLength(1);
    expect(imported.models[0].metadata.sha256).toBe(record.metadata.sha256);
    expect(bundled[generatedModelPath(record.metadata.sha256)]).toBeDefined();
  });

  it("imports a campaign ZIP when start level and level 2 use distinct generated models", async () => {
    const startRecord = makeGeneratedModel(fixtureGlb);
    const level2Record = makeGeneratedModel(secondFixtureGlb);
    const byHash = new Map([
      [startRecord.metadata.sha256, startRecord],
      [level2Record.metadata.sha256, level2Record],
    ]);
    const campaign = makeCampaignProject(
      [generatedEntity("start-model", startRecord)],
      [generatedEntity("level2-model", level2Record)],
    );
    const bundled = await bundleGeneratedAssets(
      { entities: projectPlaybackEntities(campaign) },
      async (hash) => byHash.get(hash)!,
    );
    const archive = zipSync(
      {
        "project.json": new TextEncoder().encode(JSON.stringify(campaign)),
        ...bundled,
      },
      { level: 0 },
    );
    const imported = await readOrbArchive(archive);
    expect(imported.models.map((m) => m.metadata.sha256).sort()).toEqual(
      [startRecord.metadata.sha256, level2Record.metadata.sha256].sort(),
    );
  });

  it("rejects importing a campaign ZIP with an unfinished entity in a non-start level", async () => {
    const unfinished = makeCampaignProject([], [
      {
        id: "draft-prop",
        label: "Draft",
        position: [0, 0, 0],
        scale: [1, 1, 1],
        color: "#888888",
        stage: "seed",
      },
    ]);
    const archive = zipSync(
      {
        "project.json": new TextEncoder().encode(JSON.stringify(unfinished)),
      },
      { level: 0 },
    );
    await expect(readOrbArchive(archive)).rejects.toThrow("unfinished entities");
  });
});

describe("Bug #6: campaign & surfaceSlots server validation", () => {
  it("rejects tampered browser-procedural sourceHash in a non-start campaign level", () => {
    const project = makeCampaignProject([], [
      {
        id: "tampered",
        label: "Tampered",
        position: [0, 0, 0],
        scale: [1, 1, 1],
        color: "#ffffff",
        stage: "ready",
        geometry: {
          kind: "generated",
          collision: "none",
          detail: "refined",
          job: {
            backend: "browser-manifold",
            recipe: {
              version: 1,
              revision: 1,
              output: "root",
              nodes: [{ id: "root", kind: "box", size: [1, 1, 1] }],
            },
            authoring: {
              source: {
                version: 1,
                language: "quickjs",
                seed: 1,
                code: "export function build() { return { version: 1, revision: 1, output: 'root', nodes: [{ id: 'root', kind: 'box', size: [1, 1, 1] }] }; }",
              },
              sourceHash: "0".repeat(64),
            },
          },
        },
      },
    ]);
    expect(() => assertBrowserProceduralIntegrity(project)).toThrow(
      "integrity check",
    );
  });

  it("rejects publication missing surfaceMaterialIndex when surfaces exist only in surfaceSlots or non-start campaign levels", async () => {
    const base = blankProject();
    const record = makeGeneratedModel(fixtureGlb);
    const slotProject = projectSchema.parse({
      ...base,
      revision: 2,
      entities: [
        {
          id: "wall",
          label: "Wall",
          position: [0, 0, 0],
          scale: [1, 1, 1],
          color: "#aaaaaa",
          stage: "ready",
          geometry: {
            kind: "generated",
            job: {
              backend: "browser-manifold",
              recipe: {
                version: 1,
                revision: 1,
                output: "top",
                nodes: [
                  { id: "root", kind: "box", size: [1, 1, 1] },
                  { id: "top", kind: "material", input: "root", color: "#aaaaaa" },
                ],
              },
            },
            model: record.metadata,
          },
          surfaceSlots: [
            {
              slot: "top",
              surface: { id: "split-slate", repeatMeters: 1.5, projection: "xz" },
            },
          ],
        },
      ],
    });
    const slotBundled = await bundleGeneratedAssets(
      slotProject,
      async () => record,
    );
    const campaignProject = makeCampaignProject([], [
      {
        id: "floor",
        label: "Floor",
        position: [0, 0, 0],
        scale: [1, 1, 1],
        color: "#aaaaaa",
        stage: "ready",
        geometry: { kind: "platform", detail: "refined" },
        surface: { id: "split-slate", repeatMeters: 1.5, projection: "xz" },
      },
    ]);

    for (const [proj, extra] of [
      [slotProject, slotBundled],
      [campaignProject, {}],
    ] as const) {
      const files: PublicationFile[] = [
        { file: "index.html", data: "<html><script src=runtime.js></script></html>" },
        { file: "project.json", data: JSON.stringify(proj) },
        { file: "runtime.js", data: "console.log('ok');" },
        { file: "runtime.css", data: "body{}" },
        { file: "generated-geometry-worker.js", data: "self.onmessage=()=>{}" },
        { file: "asset-geometry-worker.js", data: "self.onmessage=()=>{}" },
        ...Object.entries(extra).map(([file, data]) => ({ file, data })),
      ];
      expect(() =>
        makePublicationManifest(proj.id, proj.revision, files),
      ).toThrow(/surface material index/i);
    }
  });
});

describe("Bug #7: /api/generate/review/confirm accepts valid non-UUID projectId", () => {
  beforeEach(() => {
    vi.stubEnv("BETTER_AUTH_URL", "https://orbsie.test");
    confirmMock.confirmInitialDetachedReview.mockReset().mockResolvedValue(undefined);
    confirmMock.resolveAuthoringRequestIdentity.mockReset().mockResolvedValue({
      identityHash: "a".repeat(64),
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("accepts a 1-80 character non-UUID projectId and rejects control characters", async () => {
    vi.doMock("@/lib/server/authoring-run-ledger", () => ({
      confirmInitialDetachedReview: confirmMock.confirmInitialDetachedReview,
    }));
    vi.doMock("@/lib/server/authoring-run-identity", () => ({
      resolveAuthoringRequestIdentity: confirmMock.resolveAuthoringRequestIdentity,
    }));
    vi.resetModules();
    const { POST } = await import("../src/app/api/generate/review/confirm/route");

    const ok = await POST(
      new Request("https://orbsie.test/api/generate/review/confirm", {
        method: "POST",
        headers: {
          origin: "https://orbsie.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          runId: "11111111-1111-4111-8111-111111111111",
          projectId: "shared-world-abc-123",
          revision: 5,
          digest: "b".repeat(64),
        }),
      }),
    );
    expect(ok.status).toBe(204);
    expect(confirmMock.confirmInitialDetachedReview).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: "shared-world-abc-123" }),
    );

    const bad = await POST(
      new Request("https://orbsie.test/api/generate/review/confirm", {
        method: "POST",
        headers: {
          origin: "https://orbsie.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          runId: "11111111-1111-4111-8111-111111111111",
          projectId: "bad\nid",
          revision: 5,
          digest: "b".repeat(64),
        }),
      }),
    );
    expect(bad.status).toBe(400);
  });
});

describe("Bug #9: /api/chatgpt/cancel clears durable intent even when remote host fails", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.doUnmock("@/lib/server/chatgpt-connector-policy");
    vi.resetModules();
  });

  it("calls durable.cancelIntent before throwing 502 on remote cancel failure", async () => {
    vi.stubEnv("ORBSIE_CHATGPT_HOSTED", "1");
    vi.stubEnv("BETTER_AUTH_URL", "https://orbsie.test");
    vi.doMock("@/lib/server/chatgpt-connector-policy", () => ({
      CHATGPT_CONNECTOR_ENABLED: true,
    }));
    const cancelIntent = vi.fn(async () => undefined);
    const disconnect = vi.fn(async () => true);

    vi.doMock("@/lib/server/auth", async () => {
      const actual = await vi.importActual<typeof import("../src/lib/server/auth")>(
        "../src/lib/server/auth",
      );
      return {
        ...actual,
        checkOrigin: vi.fn(),
        getAuth: () => ({
          api: {
            getSession: async () => ({
              user: { id: "user-1" },
              session: { id: "sess-1" },
            }),
          },
        }),
      };
    });
    vi.doMock("@/lib/server/chatgpt-host-manager", () => ({
      ChatGPTHostStaleError: class extends Error {},
      createChatGPTHostManager: () => ({
        read: async () => ({
          hostId: "h1",
          url: "http://127.0.0.1:9999",
          token: "tok",
        }),
        fetchHost: async () => {
          throw new Error("remote host unreachable");
        },
        disconnect,
        disconnectCapturedHosts: vi.fn(),
      }),
    }));
    vi.doMock("@/lib/server/chatgpt-durable-service", () => ({
      createChatGPTDurableService: () => ({
        cancelIntent,
      }),
    }));

    vi.resetModules();
    const { POST } = await import("../src/app/api/chatgpt/[action]/route");
    const response = await POST(
      new Request("https://orbsie.test/api/chatgpt/cancel", {
        method: "POST",
        headers: { origin: "https://orbsie.test" },
      }),
      { params: Promise.resolve({ action: "cancel" }) },
    );
    expect(response.status).toBe(502);
    expect(disconnect).toHaveBeenCalledOnce();
    expect(cancelIntent).toHaveBeenCalledOnce();
  });
});
