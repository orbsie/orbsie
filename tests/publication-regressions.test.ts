import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  makePublicationManifest,
  PUBLICATION_MANIFEST_FILE,
  PUBLICATION_ARTIFACT_PATHS,
  PUBLICATION_USED_ASSETS_FILE,
  PublicationCapacityError,
  sha256,
  toVercelDeploymentFile,
  verifyPublicationArtifacts,
  type PublicationFile,
} from "../src/lib/server/publication-artifact";
import * as publicationArtifact from "../src/lib/server/publication-artifact";
import {
  MAX_PUBLICATION_ARTIFACT_BYTES,
  MAX_RIGID_BODY_JS_BYTES,
  MAX_RUNTIME_JS_BYTES,
} from "../src/lib/publication-limits";
import { projectSnapshotToken } from "../src/lib/server/project-snapshot-token";
import { assetManifest } from "../src/lib/asset-catalog";
import { projectSchema, type Project } from "../src/lib/protocol";
import { PLAYER_BOOT_SCRIPT_TAG } from "../src/lib/player-boot";
import {
  physicsDoorGame,
  physicsDoorProject,
} from "./fixtures/game-session-physics";

const mock = vi.hoisted(() => ({
  query: vi.fn(),
  connect: vi.fn(),
  boundedJSON: vi.fn(),
  requireUser: vi.fn(),
}));
vi.mock("@/lib/server/auth", () => ({
  requireUser: mock.requireUser,
  database: () => mock,
  checkOrigin: vi.fn(),
  boundedJSON: mock.boundedJSON,
  HttpError: class extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  },
  apiError: (e: Error & { status?: number }) =>
    Response.json({ error: e.message }, { status: e.status ?? 500 }),
}));
vi.mock("@/lib/protocol", async () => import("../src/lib/protocol"));
import { GET, POST } from "../src/app/api/publish/route";

const project = (id = "orb", revision = 2) =>
  JSON.stringify({ id, revision, title: "Test world" });

function artifactFiles(projectData = project()) {
  return [
    {
      file: "index.html",
      data: "<html><script src=runtime.js></script></html>",
    },
    { file: "project.json", data: projectData },
    { file: "runtime.js", data: "console.log('runtime');" },
    { file: "runtime.css", data: "body{margin:0}" },
    { file: "generated-geometry-worker.js", data: "self.onmessage=()=>{}" },
    { file: "asset-geometry-worker.js", data: "self.onmessage=()=>{}" },
  ] as const;
}

const catalogAsset = assetManifest.assets[0];
const catalogSource = assetManifest.sources.find(
  (source) => source.sourceId === catalogAsset.sourceId,
)!;
const catalogAssetFiles = (projectData = projectWithCatalogAsset()) =>
  [
    ...artifactFiles(projectData),
    {
      file: catalogAsset.path.slice(1),
      data: new Uint8Array(readFileSync(`public${catalogAsset.path}`)),
    },
    {
      file: catalogSource.license.textFile,
      data: new Uint8Array(readFileSync(catalogSource.license.textFile)),
    },
    {
      file: PUBLICATION_USED_ASSETS_FILE,
      data: JSON.stringify({
        schemaVersion: assetManifest.schemaVersion,
        catalogVersion: assetManifest.catalogVersion,
        assets: [catalogAsset],
        sources: [catalogSource],
      }),
    },
  ] as const;

function projectWithCatalogAsset() {
  return JSON.stringify({
    id: "orb",
    revision: 2,
    title: "Test world",
    entities: [
      {
        id: "tree",
        label: "Tree",
        position: [0, 0, 0],
        scale: [1, 1, 1],
        color: "#ffffff",
        stage: "ready",
        geometry: {
          kind: "asset",
          assetId: catalogAsset.id,
          detail: "refined",
        },
      },
    ],
  });
}

function mixedPublishSnapshot() {
  return {
    version: 1 as const,
    id: "orb",
    title: "Mixed world",
    seed: 1,
    revision: 2,
    entities: [
      {
        id: "tree",
        label: "Catalog tree",
        position: [-2, 0, 0] as [number, number, number],
        scale: [1, 1, 1] as [number, number, number],
        color: "#6ead60",
        stage: "ready" as const,
        geometry: {
          kind: "asset" as const,
          assetId: catalogAsset.id,
          detail: "refined" as const,
        },
      },
      {
        id: "crystal",
        label: "New crystal",
        position: [2, 0, 0] as [number, number, number],
        scale: [1, 1, 1] as [number, number, number],
        color: "#66ccff",
        stage: "ready" as const,
        geometry: { kind: "crystal" as const, detail: "refined" as const },
      },
    ],
    environment: { sky: "#dceee9", ground: "#91b977", water: "#59bdbb" },
    messages: [],
  };
}

function publicDeployment(
  files: readonly PublicationFile[] = artifactFiles(),
  overrides: { projectId?: string; revision?: number } = {},
) {
  const projectId = overrides.projectId ?? "orb";
  const revision = overrides.revision ?? 2;
  const artifact = makePublicationManifest(projectId, revision, files);
  const responses = new Map<string, Response>([
    [PUBLICATION_MANIFEST_FILE, new Response(artifact.data, { status: 200 })],
    ...files.map(
      ({ file, data }) =>
        [
          file,
          new Response(
            typeof data === "string"
              ? data
              : new Blob([data as unknown as BlobPart]),
            { status: 200 },
          ),
        ] as const,
    ),
  ]);
  return { artifact, responses };
}

function installFetch(
  deployment: ReturnType<typeof publicDeployment>,
  metadata: Record<string, unknown> = {},
) {
  const calls: Array<[string, RequestInit | undefined]> = [];
  const fetchMock = vi.fn(
    async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = String(input);
      calls.push([url, init]);
      if (url.startsWith("https://api.vercel.com"))
        return Response.json({
          readyState: "READY",
          url: "orb.vercel.app",
          meta: {
            orbId: "orb",
            orbRevision: "2",
            artifactDigest: deployment.artifact.digest,
            ...metadata,
          },
        });
      const path = new URL(url).pathname.slice(1);
      return (
        deployment.responses.get(path) ??
        new Response("missing", { status: 404 })
      );
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, calls };
}

function row(overrides: Record<string, unknown> = {}) {
  return {
    deployment_id: "d2",
    public_url: "https://old.example",
    publication_revision: 2,
    published_revision: 1,
    vercel_project_id: "vp",
    ...overrides,
  };
}

function publishSnapshot() {
  return {
    version: 1 as const,
    id: "orb",
    title: "Test world",
    seed: 1,
    revision: 2,
    entities: [],
    environment: { sky: "#dceee9", ground: "#91b977", water: "#59bdbb" },
    messages: [],
  };
}

function physicsPublishSnapshot(laterLevel = false): Project {
  const { entities, environment } = physicsDoorProject();
  const snapshot = { ...publishSnapshot(), title: "Hinged gate" };
  if (!laterLevel)
    return projectSchema.parse({
      ...snapshot,
      entities,
      environment,
      game: physicsDoorGame,
    });
  return projectSchema.parse({
    ...snapshot,
    game: {
      instructions: "Press Up to open the gate level.",
      rules: [
        {
          id: "enter-gate",
          trigger: { type: "input", action: "up" },
          actions: [{ type: "win" }],
        },
      ],
    },
    campaign: {
      manifest: {
        version: 1,
        startLevelId: "entry",
        levels: [
          { id: "entry", label: "Entrance" },
          { id: "gate", label: "Hinged Gate" },
        ],
        transitions: [
          { id: "gate-route", fromLevelId: "entry", toLevelId: "gate" },
        ],
        finishLevelIds: ["gate"],
        carry: { score: false, moduleIds: [] },
      },
      levels: [
        {
          id: "gate",
          revision: 3,
          scene: { entities, environment, game: physicsDoorGame },
        },
      ],
    },
  });
}

function shippedPublicationFiles(): PublicationFile[] {
  return [
    {
      file: "index.html",
      data: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">${PLAYER_BOOT_SCRIPT_TAG}<title>Orbsie world</title><link rel="stylesheet" href="runtime.css"></head><body><div id="root"></div><script type="module" src="runtime.js"></script></body></html>`,
    },
    { file: "project.json", data: JSON.stringify(publishSnapshot()) },
    {
      file: "runtime.js",
      data: readFileSync("public/player/runtime.js", "utf8"),
    },
    {
      file: "runtime.css",
      data: readFileSync("public/player/runtime.css", "utf8"),
    },
    {
      file: "generated-geometry-worker.js",
      data: readFileSync("public/player/generated-geometry-worker.js", "utf8"),
    },
    {
      file: "asset-geometry-worker.js",
      data: readFileSync("public/player/asset-standalone-worker.js", "utf8"),
    },
  ];
}

function versionFive(artifact: ReturnType<typeof makePublicationManifest>) {
  const manifest = { ...artifact.manifest, version: 5 as const };
  const data = JSON.stringify(manifest);
  return { manifest, data, digest: sha256(data) };
}

function forceLargePublicationManifest() {
  const makeManifest = publicationArtifact.makePublicationManifest;
  vi.spyOn(publicationArtifact, "makePublicationManifest").mockImplementation(
    (...args) => versionFive(makeManifest(...args)),
  );
}

function mockPublishRoute(
  snapshot: unknown = publishSnapshot(),
  stored: Record<string, unknown> = {},
) {
  const storedRow = row({
    deployment_id: null,
    publication_revision: null,
    published_revision: null,
    revision: 2,
    snapshot,
    vercel_project_id: "prj_test",
    ...stored,
  });
  const client = { query: vi.fn(), release: vi.fn() };
  mock.connect.mockResolvedValue(client);
  mock.boundedJSON.mockImplementation((request: Request) => request.json());
  client.query.mockImplementation(async (sql: string) => {
    if (sql.includes("SELECT * FROM orbs")) return { rows: [storedRow] };
    if (sql.includes("SELECT count(*)")) return { rows: [{ count: "0" }] };
    return {};
  });
  return client;
}

function preparePublishRoute() {
  const client = mockPublishRoute();
  return {
    client,
    artifact: makePublicationManifest("orb", 2, shippedPublicationFiles()),
  };
}

function publishRequest(snapshotToken?: string) {
  return POST(
    new Request("https://orbsie.test/api/publish", {
      method: "POST",
      body: JSON.stringify({ projectId: "orb", revision: 2, snapshotToken }),
    }),
  );
}

async function get() {
  return GET(new Request("https://orbsie.test/api/publish?projectId=orb"));
}

beforeEach(() => {
  mock.query.mockReset();
  mock.connect.mockReset();
  mock.boundedJSON.mockReset();
  mock.requireUser.mockReset();
  mock.requireUser.mockResolvedValue({ id: "owner" });
  process.env.VERCEL_DEPLOY_TOKEN = "test";
  process.env.VERCEL_TEAM_ID = "test";
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("returns the owned Vercel project mapping for an idempotent publication request", async () => {
  const client = { query: vi.fn(), release: vi.fn() };
  mock.connect.mockResolvedValue(client);
  mock.boundedJSON.mockResolvedValue({ projectId: "orb", revision: 2 });
  client.query.mockResolvedValueOnce({
    rows: [
      row({
        deployment_id: "existing-deployment",
        publication_revision: 2,
        revision: 2,
        vercel_project_id: "prj_existing",
      }),
    ],
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: URL | RequestInfo) => {
      // DB connection must already be released before any external Vercel call.
      expect(client.release).toHaveBeenCalledOnce();
      expect(String(input)).toContain(
        "/v13/deployments/existing-deployment?teamId=test",
      );
      return Response.json({
        id: "existing-deployment",
        readyState: "READY",
        url: "existing.vercel.app",
        meta: {
          orbId: "orb",
          orbRevision: "2",
          artifactDigest: "a".repeat(64),
        },
      });
    }),
  );

  const response = await publishRequest();

  expect(await response.json()).toMatchObject({
    state: "VERIFYING",
    deploymentId: "existing-deployment",
    deploymentUrl: "https://existing.vercel.app",
    vercelProjectId: "prj_existing",
  });
  expect(client.release).toHaveBeenCalledOnce();
});

it("rejects a same-revision cloud save replacement before publication side effects", async () => {
  const snapshot = publishSnapshot();
  const client = mockPublishRoute(
    { ...snapshot, title: "Cloud replacement" },
    { deployment_id: "previous", publication_revision: 2 },
  );
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);

  const response = await publishRequest(projectSnapshotToken(snapshot));

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    error:
      "The cloud save changed. Save or reopen this world, then try publishing again.",
  });
  expect(client.query.mock.calls).toEqual([
    [expect.stringContaining("SELECT * FROM orbs WHERE id=$1 AND owner_id=$2"), ["orb", "owner"]],
  ]);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(client.release).toHaveBeenCalledOnce();
});

it("publishes the pinned artifact beyond an older deployment of the same revision", async () => {
  const previousSnapshot = publishSnapshot();
  const previousToken = projectSnapshotToken(previousSnapshot);
  const snapshot: Project = {
    ...previousSnapshot,
    title: "Newly saved world",
    messages: [{ role: "user", text: "Private draft instructions" }],
  };
  const publicSnapshot = { ...snapshot, messages: [] };
  const publicToken = projectSnapshotToken(publicSnapshot);
  const client = mockPublishRoute(snapshot, {
    deployment_id: "previous",
    publication_revision: 2,
    published_revision: 2,
    published_metadata: {
      title: previousSnapshot.title,
      creator: "Orb maker",
      revision: 2,
      snapshotToken: previousToken,
    },
  });
  const previousArtifact = makePublicationManifest(
    "orb",
    2,
    shippedPublicationFiles(),
  );
  const previousDeployment = {
    id: "previous",
    readyState: "READY",
    url: "previous.vercel.app",
    meta: {
      orbId: "orb",
      orbRevision: "2",
      artifactDigest: previousArtifact.digest,
    },
  };
  const fetchMock = vi.fn(
    async (input: URL | RequestInfo, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      if (path === "/v13/deployments/previous")
        return Response.json(previousDeployment);
      if (path === "/v7/deployments")
        return Response.json({
          deployments: [previousDeployment],
          pagination: { next: null },
        });
      if (path === "/v13/deployments" && init?.method === "POST")
        return Response.json({
          id: "new-deployment",
          readyState: "BUILDING",
          url: "new.vercel.app",
        });
      throw new Error(`Unexpected Vercel call: ${path}`);
    },
  );
  vi.stubGlobal("fetch", fetchMock);

  const response = await publishRequest(projectSnapshotToken(snapshot));

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    state: "BUILDING",
    deploymentId: "new-deployment",
    servedRevision: 2,
    servedSnapshotToken: previousToken,
    url: "/o/orb",
  });
  const posts = fetchMock.mock.calls.filter(
    ([, init]) => init?.method === "POST",
  );
  expect(posts).toHaveLength(1);
  const deployment = JSON.parse(String(posts[0][1]?.body));
  const publishedJSON = deployment.files.find(
    (file: { file: string }) => file.file === "project.json",
  ).data;
  expect(JSON.parse(publishedJSON)).toEqual(publicSnapshot);
  expect(deployment.meta).toEqual({
    orbId: "orb",
    orbRevision: "2",
    artifactDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  expect(deployment.meta.artifactDigest).not.toBe(previousArtifact.digest);
  const updates = client.query.mock.calls.filter(([sql]) =>
    sql.startsWith("UPDATE"),
  );
  expect(updates).toEqual([
    [
      "UPDATE orbs SET vercel_project_id=$1,deployment_id=$2,publication_revision=$3,publication_metadata=$4 WHERE id=$5",
      [
        "prj_test",
        "new-deployment",
        2,
        JSON.stringify({
          title: snapshot.title,
          creator: "Orbsie creator",
          revision: 2,
          snapshotToken: publicToken,
        }),
        "orb",
      ],
    ],
  ]);
});

it.each([false, true])(
  "reuses an exact pinned deployment with existing fingerprint %s",
  async (hasFingerprint) => {
    const snapshot = publishSnapshot();
    const snapshotToken = projectSnapshotToken(snapshot);
    const legacyPending = {
      title: snapshot.title,
      creator: "Orb maker",
      revision: 2,
    };
    const client = mockPublishRoute(snapshot, {
      deployment_id: "exact",
      publication_revision: 2,
      published_revision: 1,
      publication_metadata: hasFingerprint
        ? { ...legacyPending, snapshotToken }
        : legacyPending,
      published_metadata: {
        title: "Legacy release",
        creator: "Orb maker",
        revision: 1,
      },
    });
    const artifact = makePublicationManifest(
      "orb",
      2,
      shippedPublicationFiles(),
    );
    const fetchMock = vi.fn(async (input: URL | RequestInfo) => {
      expect(new URL(String(input)).pathname).toBe("/v13/deployments/exact");
      return Response.json({
        id: "exact",
        readyState: "READY",
        url: "exact.vercel.app",
        meta: {
          orbId: "orb",
          orbRevision: "2",
          artifactDigest: artifact.digest,
        },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await publishRequest(snapshotToken);

    expect(response.status).toBe(200);
    const responseBody = await response.json();
    expect(responseBody).toMatchObject({
      state: "VERIFYING",
      deploymentId: "exact",
      servedRevision: 1,
      vercelProjectId: "prj_test",
    });
    expect(responseBody).not.toHaveProperty("servedSnapshotToken");
    expect(fetchMock).toHaveBeenCalledOnce();
    const updates = client.query.mock.calls.filter(([sql]) =>
      sql.startsWith("UPDATE"),
    );
    expect(updates).toEqual(
      hasFingerprint
        ? []
        : [
            [
              "UPDATE orbs SET publication_metadata=$1 WHERE id=$2",
              [JSON.stringify({ ...legacyPending, snapshotToken }), "orb"],
            ],
          ],
    );
    expect(client.release).toHaveBeenCalledTimes(hasFingerprint ? 1 : 2);
  },
);

it("does not disclose a Vercel project mapping before owner authentication", async () => {
  mock.requireUser.mockRejectedValue(
    Object.assign(new Error("Please sign in."), { status: 401 }),
  );

  const post = await publishRequest();
  expect(post.status).toBe(401);
  expect(await post.json()).toEqual({ error: "Please sign in." });
  expect(mock.query).not.toHaveBeenCalled();

  const getResponse = await get();
  expect(getResponse.status).toBe(401);
  expect(await getResponse.json()).toEqual({ error: "Please sign in." });
  expect(mock.query).not.toHaveBeenCalled();
});

it.each(["ERROR", "CANCELED"])(
  "retains the last public release when the pending deployment is %s",
  async (readyState) => {
    const previousRelease = {
      title: "Released world",
      creator: "Artist",
      revision: 1,
    };
    const stored = row({
      published_metadata: previousRelease,
      publication_metadata: { title: "Pending draft", revision: 2 },
    });
    const before = structuredClone(stored);
    mock.query.mockResolvedValueOnce({ rows: [stored] });
    const fetchMock = vi.fn(async (input: URL | RequestInfo) => {
      expect(String(input)).toContain("/v13/deployments/d2");
      return Response.json({ readyState, url: "failed-attempt.vercel.app" });
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await get();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      state: readyState,
      deploymentId: "d2",
      servedRevision: 1,
      deploymentUrl: "https://old.example",
      vercelProjectId: "vp",
    });
    expect(mock.query).toHaveBeenCalledTimes(1);
    expect(mock.query.mock.calls[0][0]).toMatch(/^SELECT /);
    expect(mock.query.mock.calls[0][1]).toEqual(["orb", "owner"]);
    expect(stored).toEqual(before);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  },
);

it("verifies the shipped runtime and every immutable artifact before promoting the public URL", async () => {
  mock.query.mockResolvedValueOnce({
    rows: [
      row({
        published_revision: 2,
        published_metadata: {
          title: "Different release at revision 2",
          creator: "Orb maker",
          revision: 2,
          snapshotToken: "a".repeat(64),
        },
      }),
    ],
  });
  mock.query.mockResolvedValueOnce({
    rows: [{ published_revision: 2, published_metadata: null }],
  });
  const deployment = publicDeployment(shippedPublicationFiles());
  expect(deployment.artifact.manifest.version).toBe(4);
  const { calls } = installFetch(deployment);

  const response = await get();

  const responseBody = await response.json();
  expect(responseBody).toMatchObject({
    state: "READY",
    deploymentId: "d2",
    servedRevision: 2,
    deploymentUrl: "https://orb.vercel.app",
    vercelProjectId: "vp",
  });
  expect(responseBody).not.toHaveProperty("servedSnapshotToken");
  expect(mock.query.mock.calls[1][0]).toContain(
    "public_url=$1, published_revision=publication_revision",
  );
  expect(mock.query.mock.calls[1][1]).toEqual([
    "https://orb.vercel.app",
    null,
    "orb",
    "owner",
    "d2",
    2,
    null,
  ]);
  expect(calls.slice(1).every(([, init]) => !init?.headers)).toBe(true);
  expect(calls.slice(1).map(([url]) => new URL(url).pathname)).toEqual(
    expect.arrayContaining([
      "/publication-manifest.json",
      ...PUBLICATION_ARTIFACT_PATHS.map((file) => `/${file}`),
    ]),
  );
});

it("reports the fingerprint of the promoted deployment after verifying a same-revision replacement", async () => {
  const previousSnapshot = publishSnapshot();
  const previousMetadata = {
    title: previousSnapshot.title,
    creator: "Orb maker",
    revision: 2,
    snapshotToken: projectSnapshotToken(previousSnapshot),
  };
  const snapshot = { ...previousSnapshot, title: "Immutable world" };
  const publicationMetadata = {
    title: snapshot.title,
    creator: "Orb maker",
    revision: 2,
    snapshotToken: projectSnapshotToken(snapshot),
  };
  mock.query.mockResolvedValueOnce({
    rows: [
      row({
        publication_metadata: publicationMetadata,
        published_metadata: previousMetadata,
        published_revision: 2,
      }),
    ],
  });
  mock.query.mockResolvedValueOnce({
    rows: [{ published_revision: 2, published_metadata: publicationMetadata }],
  });
  installFetch(publicDeployment(artifactFiles(JSON.stringify(snapshot))));

  const response = await get();

  expect(await response.json()).toMatchObject({
    state: "READY",
    servedRevision: 2,
    servedSnapshotToken: publicationMetadata.snapshotToken,
    vercelProjectId: "vp",
  });
  expect(mock.query.mock.calls[1][1]).toEqual([
    "https://orb.vercel.app",
    JSON.stringify(publicationMetadata),
    "orb",
    "owner",
    "d2",
    2,
    JSON.stringify(publicationMetadata),
  ]);
  expect(mock.query.mock.calls[1][0]).toContain(
    "WHEN public_url=$1 AND published_revision=publication_revision",
  );
});

it("continues to verify historical four-file publication manifests", async () => {
  mock.query.mockResolvedValueOnce({ rows: [row()] });
  mock.query.mockResolvedValueOnce({ rows: [{ published_revision: 2 }] });
  const deployment = publicDeployment();
  const legacyData = JSON.stringify({
    version: 1,
    projectId: "orb",
    revision: 2,
    files: deployment.artifact.manifest.files.slice(0, 4),
  });
  deployment.responses.set(
    PUBLICATION_MANIFEST_FILE,
    new Response(legacyData, { status: 200 }),
  );
  deployment.artifact.digest = sha256(legacyData);
  installFetch(deployment);

  const response = await get();

  expect(await response.json()).toMatchObject({
    state: "READY",
    servedRevision: 2,
  });
});

it("verifies referenced catalog GLBs, licenses, and provenance", async () => {
  mock.query.mockResolvedValueOnce({ rows: [row()] });
  mock.query.mockResolvedValueOnce({ rows: [{ published_revision: 2 }] });
  const deployment = publicDeployment(catalogAssetFiles());
  const { calls } = installFetch(deployment);

  const response = await get();

  expect(await response.json()).toMatchObject({
    state: "READY",
    servedRevision: 2,
  });
  expect(calls.map(([url]) => new URL(url).pathname)).toEqual(
    expect.arrayContaining([
      `/${catalogAsset.path.slice(1)}`,
      `/${catalogSource.license.textFile}`,
      `/${PUBLICATION_USED_ASSETS_FILE}`,
    ]),
  );
});

it("rejects a catalog reference when the model is omitted from the deployment", async () => {
  mock.query.mockResolvedValueOnce({ rows: [row()] });
  const files = catalogAssetFiles().filter(
    ({ file }) => file !== catalogAsset.path.slice(1),
  );
  installFetch(publicDeployment(files));

  const response = await get();

  expect(await response.json()).toMatchObject({
    state: "VERIFYING",
    error: `The public deployment is missing catalog asset ${catalogAsset.id}.`,
  });
  expect(mock.query).toHaveBeenCalledTimes(1);
});

it("rejects catalog model bytes that do not match the checked-in asset hash", async () => {
  mock.query.mockResolvedValueOnce({ rows: [row()] });
  const files = catalogAssetFiles().map((file) =>
    file.file === catalogAsset.path.slice(1)
      ? { ...file, data: new Uint8Array([0, 1, 2, 3]) }
      : file,
  );
  installFetch(publicDeployment(files));

  const response = await get();

  expect(await response.json()).toMatchObject({
    state: "VERIFYING",
    error: `The public deployment catalog asset ${catalogAsset.id} failed its catalog integrity check.`,
  });
  expect(mock.query).toHaveBeenCalledTimes(1);
});

it("does not claim readiness when an in-flight status request loses the deployment compare-and-swap", async () => {
  const pendingMetadata = {
    title: "New release",
    creator: "Orb maker",
    revision: 2,
  };
  mock.query.mockResolvedValueOnce({
    rows: [
      row({ deployment_id: "old", publication_metadata: pendingMetadata }),
    ],
  });
  mock.query.mockResolvedValueOnce({ rows: [] });
  installFetch(publicDeployment());

  const response = await get();

  expect(await response.json()).toEqual({
    state: "VERIFYING",
    deploymentId: "old",
    vercelProjectId: "vp",
  });
  expect(mock.query.mock.calls[1][0]).toContain(
    "AND deployment_id=$5 AND publication_revision=$6",
  );
  expect(mock.query.mock.calls[1][0]).toContain(
    "AND NULLIF(publication_metadata,'null'::jsonb) IS NOT DISTINCT FROM $7::jsonb",
  );
  expect(mock.query.mock.calls[1][1]).toEqual([
    "https://orb.vercel.app",
    JSON.stringify(pendingMetadata),
    "orb",
    "owner",
    "old",
    2,
    JSON.stringify(pendingMetadata),
  ]);
});

it("keeps the previous public release when the shipped runtime has a same-length hash mismatch", async () => {
  const previousToken = "a".repeat(64);
  mock.query.mockResolvedValueOnce({
    rows: [
      row({
        published_revision: 2,
        publication_metadata: {
          title: "Pending release",
          creator: "Orb maker",
          revision: 2,
          snapshotToken: "b".repeat(64),
        },
        published_metadata: {
          title: "Previous release",
          creator: "Orb maker",
          revision: 2,
          snapshotToken: previousToken,
        },
      }),
    ],
  });
  const deployment = publicDeployment(shippedPublicationFiles());
  const corruptRuntime = readFileSync("public/player/runtime.js");
  corruptRuntime[0] ^= 1;
  deployment.responses.set(
    "runtime.js",
    new Response(corruptRuntime, { status: 200 }),
  );
  installFetch(deployment);

  const response = await get();

  expect(await response.json()).toMatchObject({
    state: "VERIFYING",
    servedRevision: 2,
    servedSnapshotToken: previousToken,
    deploymentUrl: "https://old.example",
    vercelProjectId: "vp",
    error: "The public deployment asset runtime.js is missing or corrupt.",
  });
  expect(mock.query).toHaveBeenCalledTimes(1);
});

it("rejects a project snapshot for the wrong world or revision", async () => {
  mock.query.mockResolvedValueOnce({ rows: [row()] });
  const deployment = publicDeployment(artifactFiles(project("other-orb", 2)));
  installFetch(deployment);

  const response = await get();

  expect(await response.json()).toMatchObject({
    state: "VERIFYING",
    error: "The public deployment contains a different world or revision.",
  });
  expect(mock.query).toHaveBeenCalledTimes(1);
});

it("rejects a deployment with missing public assets", async () => {
  mock.query.mockResolvedValueOnce({ rows: [row()] });
  const deployment = publicDeployment();
  deployment.responses.delete("runtime.css");
  installFetch(deployment);

  const response = await get();

  expect(await response.json()).toMatchObject({
    state: "VERIFYING",
    error: "The public deployment did not serve runtime.css (HTTP 404).",
  });
  expect(mock.query).toHaveBeenCalledTimes(1);
});

it("reports Vercel deployment protection without replacing the previous release", async () => {
  mock.query.mockResolvedValueOnce({ rows: [row()] });
  const deployment = publicDeployment();
  deployment.responses.set(
    PUBLICATION_MANIFEST_FILE,
    new Response("protected", { status: 401 }),
  );
  installFetch(deployment);

  const response = await get();

  expect(await response.json()).toMatchObject({
    state: "PROTECTED",
    servedRevision: 1,
    deploymentUrl: "https://old.example",
    vercelProjectId: "vp",
  });
  expect(mock.query).toHaveBeenCalledTimes(1);
});

it("refuses to promote backward deployments that have no integrity metadata", async () => {
  mock.query.mockResolvedValueOnce({ rows: [row()] });
  installFetch(publicDeployment(), { artifactDigest: undefined });

  const response = await get();

  expect(await response.json()).toMatchObject({
    state: "VERIFYING",
    servedRevision: 1,
    error:
      "This deployment is missing immutable integrity metadata. Publish this revision again to create a verifiable release.",
    vercelProjectId: "vp",
  });
  expect(mock.query).toHaveBeenCalledTimes(1);
});

it("rejects redirects from the trusted deployment host", async () => {
  mock.query.mockResolvedValueOnce({ rows: [row()] });
  const deployment = publicDeployment();
  deployment.responses.set(
    PUBLICATION_MANIFEST_FILE,
    new Response(null, {
      status: 302,
      headers: { location: "https://evil.example" },
    }),
  );
  installFetch(deployment);

  const response = await get();

  expect(await response.json()).toMatchObject({
    state: "VERIFYING",
    error:
      "The public deployment redirected while verifying publication-manifest.json; redirects are not accepted.",
  });
  expect(mock.query).toHaveBeenCalledTimes(1);
});

it("recovers an accepted pinned deployment from a later Vercel page without POST", async () => {
  const { artifact: smallArtifact } = preparePublishRoute();
  const artifact = versionFive(smallArtifact);
  forceLargePublicationManifest();
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  let deploymentPosts = 0;
  const fetchMock = vi.fn(
    async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.includes("/v7/deployments?")) {
        const params = new URL(url).searchParams;
        expect(params.get("projectId")).toBe("prj_test");
        expect(params.get("limit")).toBe("100");
        if (!params.has("until"))
          return Response.json({ deployments: [], pagination: { next: 123 } });
        expect(params.get("until")).toBe("123");
        return Response.json({
          deployments: [
            {
              id: "recovered-deployment",
              state: "READY",
              url: "recovered.vercel.app",
              meta: {
                orbId: "orb",
                orbRevision: "2",
                artifactDigest: artifact.digest,
              },
            },
          ],
          pagination: { next: null },
        });
      }
      if (url.includes("/v13/deployments?")) {
        deploymentPosts += 1;
        return Response.json({
          id: "unexpected-new-deployment",
          state: "BUILDING",
          url: "unexpected.vercel.app",
        });
      }
      throw new Error(`Unexpected Vercel call: ${url}`);
    },
  );
  vi.stubGlobal("fetch", fetchMock);

  const response = await publishRequest(
    projectSnapshotToken(publishSnapshot()),
  );

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    state: "VERIFYING",
    deploymentId: "recovered-deployment",
    deploymentUrl: "https://recovered.vercel.app",
    vercelProjectId: "prj_test",
  });
  expect(deploymentPosts).toBe(0);
  expect(calls.some(({ url }) => url.includes("/v2/files?"))).toBe(false);
  expect(
    calls
      .filter(({ url }) => url.includes("/v7/deployments?"))
      .map(({ url }) => Object.fromEntries(new URL(url).searchParams)),
  ).toEqual([
    { projectId: "prj_test", limit: "100", teamId: "test" },
    { projectId: "prj_test", limit: "100", until: "123", teamId: "test" },
  ]);
});

it("uploads large file bytes before one reference-only deployment request", async () => {
  preparePublishRoute();
  forceLargePublicationManifest();
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchMock = vi.fn(
    async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.includes("/v7/deployments?"))
        return Response.json({ deployments: [], pagination: { next: null } });
      if (url.includes("/v2/files?")) return Response.json({ urls: [] });
      if (url.includes("/v13/deployments?")) {
        const uploads = calls.filter(({ url: uploadUrl }) =>
          uploadUrl.includes("/v2/files?"),
        );
        expect(uploads.length).toBeGreaterThan(0);
        const payload = JSON.parse(String(init?.body));
        expect(payload.files).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ file: PUBLICATION_MANIFEST_FILE }),
          ]),
        );
        expect(
          payload.files.every(
            (file: Record<string, unknown>) =>
              typeof file.file === "string" &&
              typeof file.sha === "string" &&
              typeof file.size === "number" &&
              !Object.hasOwn(file, "data"),
          ),
        ).toBe(true);
        return Response.json({
          id: "uploaded-deployment",
          state: "BUILDING",
          url: "uploaded.vercel.app",
        });
      }
      throw new Error(`Unexpected Vercel call: ${url}`);
    },
  );
  vi.stubGlobal("fetch", fetchMock);

  const response = await publishRequest();

  expect(await response.json()).toMatchObject({
    deploymentId: "uploaded-deployment",
    vercelProjectId: "prj_test",
  });
  const lastUpload = calls
    .map(({ url }, index) => (url.includes("/v2/files?") ? index : -1))
    .reduce((latest, current) => Math.max(latest, current), -1);
  const deploymentPost = calls.findIndex(
    ({ url, init }) =>
      url.includes("/v13/deployments?") && init?.method === "POST",
  );
  expect(lastUpload).toBeGreaterThanOrEqual(0);
  expect(deploymentPost).toBeGreaterThan(lastUpload);
});

it("does not create a deployment after any Vercel file upload fails", async () => {
  preparePublishRoute();
  forceLargePublicationManifest();
  const calls: string[] = [];
  const fetchMock = vi.fn(async (input: URL | RequestInfo) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("/v7/deployments?"))
      return Response.json({ deployments: [], pagination: { next: null } });
    if (url.includes("/v2/files?"))
      return Response.json({ error: "upload failed" }, { status: 500 });
    if (url.includes("/v13/deployments?"))
      return Response.json({ id: "must-not-exist", state: "BUILDING" });
    throw new Error(`Unexpected Vercel call: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);

  const response = await publishRequest();

  expect(response.status).toBe(502);
  expect(await response.json()).toMatchObject({
    error: expect.stringContaining("could not upload"),
  });
  expect(calls.some((url) => url.includes("/v2/files?"))).toBe(true);
  expect(calls.some((url) => url.includes("/v13/deployments?"))).toBe(false);
});

it("fails closed on uncertain Vercel pagination without POST", async () => {
  preparePublishRoute();
  let deploymentPosts = 0;
  const fetchMock = vi.fn(
    async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/v7/deployments?"))
        return Response.json({ deployments: [] });
      if (url.includes("/v13/deployments?")) {
        deploymentPosts += 1;
        return Response.json({
          id: "unexpected",
          state: "BUILDING",
          url: "unexpected.vercel.app",
        });
      }
      throw new Error(`Unexpected Vercel call: ${url}`);
    },
  );
  vi.stubGlobal("fetch", fetchMock);

  const response = await publishRequest();

  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({
    error: expect.stringContaining("search was inconclusive"),
  });
  expect(deploymentPosts).toBe(0);
});

it("republishes a legacy READY deployment with a new integrity manifest", async () => {
  const storedRow = {
    id: "orb",
    revision: 2,
    snapshot: {
      version: 1,
      id: "orb",
      title: "Test world",
      seed: 1,
      revision: 2,
      entities: [
        {
          id: "tree",
          label: "Tree",
          position: [0, 0, 0],
          scale: [1, 1, 1],
          color: "#ffffff",
          stage: "ready",
          geometry: {
            kind: "asset",
            assetId: catalogAsset.id,
            detail: "refined",
          },
        },
      ],
      environment: {
        sky: "#dceee9",
        ground: "#91b977",
        water: "#59bdbb",
      },
      messages: [],
    },
    deployment_id: "legacy",
    publication_revision: 2,
    published_revision: 1,
    vercel_project_id: "vp",
  };
  const client = { query: vi.fn(), release: vi.fn() };
  mock.connect.mockResolvedValue(client);
  mock.boundedJSON.mockResolvedValue({ projectId: "orb", revision: 2 });
  client.query.mockImplementation(async (sql: string) => {
    if (sql.includes("SELECT * FROM orbs")) return { rows: [storedRow] };
    if (sql.includes("SELECT count(*)")) return { rows: [{ count: "0" }] };
    return {};
  });
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchMock = vi.fn(
    async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.includes("/v13/deployments/legacy"))
        return Response.json({
          readyState: "READY",
          url: "legacy.vercel.app",
          meta: { orbId: "orb", orbRevision: "2" },
        });
      if (url.includes("/v7/deployments?"))
        return Response.json({
          deployments: [],
          pagination: { next: null },
        });
      if (url.includes("/v13/deployments?"))
        return Response.json({
          id: "new-deployment",
          uid: "new-deployment",
          readyState: "BUILDING",
          url: "new.vercel.app",
        });
      throw new Error(`Unexpected Vercel call: ${url}`);
    },
  );
  vi.stubGlobal("fetch", fetchMock);

  const response = await POST(
    new Request("https://orbsie.test/api/publish", {
      method: "POST",
      body: JSON.stringify({ projectId: "orb", revision: 2 }),
    }),
  );

  expect(await response.json()).toMatchObject({
    state: "BUILDING",
    deploymentId: "new-deployment",
    vercelProjectId: "vp",
  });
  const deploymentCall = calls.find(
    ({ url, init }) =>
      url.includes("/v13/deployments?") && init?.method === "POST",
  );
  expect(deploymentCall).toBeDefined();
  const body = JSON.parse(String(deploymentCall?.init?.body));
  expect(body.meta).toMatchObject({ orbId: "orb", orbRevision: "2" });
  expect(body.meta.artifactDigest).toMatch(/^[a-f0-9]{64}$/);
  const deployedHtml = body.files.find(
    (file: { file?: string }) => file.file === "index.html",
  );
  expect(deployedHtml?.data).toContain("viewport-fit=cover");
  expect(body.files).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ file: PUBLICATION_MANIFEST_FILE }),
    ]),
  );
  const deployedModel = body.files.find(
    (file: { file?: string }) => file.file === catalogAsset.path.slice(1),
  );
  expect(deployedModel).toMatchObject({ encoding: "base64" });
  expect(Buffer.from(deployedModel.data, "base64")).toEqual(
    readFileSync(`public${catalogAsset.path}`),
  );
  expect(body.files).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ file: catalogSource.license.textFile }),
      expect.objectContaining({ file: PUBLICATION_USED_ASSETS_FILE }),
    ]),
  );
  const deployedSnapshot = projectSchema.parse(
    JSON.parse(
      body.files.find((file: { file: string }) => file.file === "project.json")
        .data,
    ),
  );
  expect(client.query).toHaveBeenCalledWith(
    expect.stringContaining("UPDATE orbs SET vercel_project_id"),
    [
      "vp",
      "new-deployment",
      2,
      JSON.stringify({
        title: "Test world",
        creator: "Orbsie creator",
        revision: 2,
        snapshotToken: projectSnapshotToken(deployedSnapshot),
      }),
      "orb",
    ],
  );
});

it("publishes mixed catalog and procedural scenes with exact asset provenance", async () => {
  const snapshot = mixedPublishSnapshot();
  const client = mockPublishRoute(snapshot);
  mock.boundedJSON.mockResolvedValue({ projectId: "orb", revision: 2 });

  let deploymentPayload: {
    files: Array<{ file: string; data: string; encoding?: string }>;
    meta: { artifactDigest: string };
  } | null = null;
  const fetchMock = vi.fn(
    async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/v7/deployments?"))
        return Response.json({ deployments: [], pagination: { next: null } });
      if (url.includes("/v13/deployments?")) {
        deploymentPayload = JSON.parse(String(init?.body));
        return Response.json({
          id: "mixed-deployment",
          state: "BUILDING",
          url: "mixed.vercel.app",
        });
      }
      throw new Error(`Unexpected Vercel call: ${url}`);
    },
  );
  vi.stubGlobal("fetch", fetchMock);

  const response = await publishRequest();

  const result = await response.json();
  expect(response.status, JSON.stringify(result)).toBe(200);
  expect(result).toMatchObject({
    state: "BUILDING",
    deploymentId: "mixed-deployment",
    vercelProjectId: "prj_test",
  });
  expect(deploymentPayload).not.toBeNull();
  const files = deploymentPayload!.files;
  expect(files.map(({ file }) => file)).not.toContain("rigid-body.js");
  expect(files.map(({ file }) => file)).not.toContain("rigid-body-LICENSE.txt");
  const shippedRuntime = readFileSync("public/player/runtime.js");
  const runtime = files.find(({ file }) => file === "runtime.js")!;
  expect(Buffer.from(runtime.data, "utf8").equals(shippedRuntime)).toBe(true);
  const manifest = files.find(
    ({ file }) => file === PUBLICATION_MANIFEST_FILE,
  )!;
  expect(JSON.parse(manifest.data)).toMatchObject({
    version: 4,
    files: expect.arrayContaining([
      {
        file: "runtime.js",
        bytes: shippedRuntime.length,
        sha256: sha256(shippedRuntime),
      },
    ]),
  });
  expect(deploymentPayload!.meta.artifactDigest).toBe(sha256(manifest.data));
  const publishedProject = JSON.parse(
    files.find(({ file }) => file === "project.json")!.data,
  );
  expect(
    publishedProject.entities.map(
      (entity: { geometry?: { kind?: string } }) => entity.geometry?.kind,
    ),
  ).toEqual(["asset", "crystal"]);

  const model = files.find(({ file }) => file === catalogAsset.path.slice(1));
  expect(model).toMatchObject({ encoding: "base64" });
  expect(Buffer.from(model!.data, "base64")).toEqual(
    readFileSync(`public${catalogAsset.path}`),
  );
  const license = files.find(
    ({ file }) => file === catalogSource.license.textFile,
  );
  expect(license).toMatchObject({ encoding: "base64" });
  expect(Buffer.from(license!.data, "base64")).toEqual(
    readFileSync(catalogSource.license.textFile),
  );
  const usedAssets = JSON.parse(
    new TextDecoder().decode(
      Buffer.from(
        files.find(({ file }) => file === PUBLICATION_USED_ASSETS_FILE)!.data,
        "base64",
      ),
    ),
  );
  expect(usedAssets).toEqual({
    schemaVersion: assetManifest.schemaVersion,
    catalogVersion: assetManifest.catalogVersion,
    assets: [catalogAsset],
    sources: [catalogSource],
  });
});

const physicsFiles = ["rigid-body.js", "rigid-body-LICENSE.txt"] as const;

it.each([
  { location: "the opening scene", laterLevel: false },
  { location: "a later campaign level", laterLevel: true },
])(
  "publishes and verifies Rapier when $location declares physics",
  async ({ laterLevel }) => {
    mockPublishRoute(physicsPublishSnapshot(laterLevel));
    const uploads = new Map<string, Buffer>();
    const published = new Map<string, Buffer>();
    let artifactDigest = "";
    const fetchMock = vi.fn(
      async (input: URL | RequestInfo, init?: RequestInit) => {
        const url = new URL(String(input));
        if (url.hostname === "physics.vercel.app") {
          expect(init?.headers).toBeUndefined();
          const bytes = published.get(url.pathname.slice(1));
          return bytes
            ? new Response(Buffer.from(bytes))
            : new Response(null, { status: 404 });
        }
        expect(url.hostname).toBe("api.vercel.com");
        if (url.pathname === "/v7/deployments")
          return Response.json({ deployments: [], pagination: { next: null } });
        if (url.pathname === "/v2/files") {
          uploads.set(
            new Headers(init?.headers).get("x-vercel-digest")!,
            Buffer.from(init?.body as Buffer),
          );
          return Response.json({ urls: [] });
        }
        if (url.pathname === "/v13/deployments") {
          const payload = JSON.parse(String(init?.body));
          artifactDigest = payload.meta.artifactDigest;
          for (const { file, sha, size, data } of payload.files) {
            expect(data).toBeUndefined();
            const bytes = uploads.get(sha)!;
            expect(bytes.length).toBe(size);
            published.set(file, bytes);
          }
          return Response.json({
            id: "physics-deployment",
            readyState: "BUILDING",
            url: "physics.vercel.app",
          });
        }
        throw new Error(`Unexpected Vercel call at ${url.pathname}`);
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const response = await publishRequest();
    const result = await response.json();
    expect(response.status, JSON.stringify(result)).toBe(200);
    const manifestBytes = published.get(PUBLICATION_MANIFEST_FILE)!;
    const manifest = JSON.parse(manifestBytes.toString("utf8"));
    expect(manifest.version).toBe(5);
    for (const file of physicsFiles) {
      const shippedBytes = readFileSync(`public/player/${file}`);
      expect(published.get(file)?.equals(shippedBytes)).toBe(true);
      expect(manifest.files).toContainEqual({
        file,
        bytes: shippedBytes.length,
        sha256: sha256(shippedBytes),
      });
    }

    const verify = (expectedDigest = artifactDigest) =>
      verifyPublicationArtifacts({
        deploymentUrl: "https://physics.vercel.app",
        projectId: "orb",
        revision: 2,
        expectedDigest,
      });
    await expect(verify()).resolves.toBeUndefined();

    for (const file of physicsFiles) {
      const original = published.get(file)!;
      const corrupt = Buffer.from(original);
      corrupt[0] ^= 1;
      published.set(file, corrupt);
      await expect(verify()).rejects.toThrow(
        `asset ${file} is missing or corrupt`,
      );
      published.set(file, original);

      const incomplete = JSON.stringify({
        ...manifest,
        files: manifest.files.filter(
          (entry: { file: string }) => entry.file !== file,
        ),
      });
      published.set(PUBLICATION_MANIFEST_FILE, Buffer.from(incomplete));
      await expect(verify(sha256(incomplete))).rejects.toThrow(file);
      published.set(PUBLICATION_MANIFEST_FILE, manifestBytes);
    }
  },
);

const fileLimits = [
  ["runtime.js", MAX_RUNTIME_JS_BYTES],
  ["rigid-body.js", MAX_RIGID_BODY_JS_BYTES],
  ["runtime.css", MAX_PUBLICATION_ARTIFACT_BYTES],
  [`models/generated/${"a".repeat(64)}.glb`, MAX_PUBLICATION_ARTIFACT_BYTES],
] as const;

it("never lowers a publication verification ceiling", () => {
  // Raising a ceiling only loosens verification; lowering one would make
  // already-published worlds fail their status check.
  expect(MAX_RUNTIME_JS_BYTES).toBeGreaterThanOrEqual(2560 * 1024);
  expect(MAX_RIGID_BODY_JS_BYTES).toBeGreaterThanOrEqual(5 * 1024 * 1024);
  expect(MAX_PUBLICATION_ARTIFACT_BYTES).toBeGreaterThanOrEqual(
    2 * 1024 * 1024,
  );
});

it.each(fileLimits)(
  "rejects oversized %s before producing a manifest",
  (file, limit) => {
    const oversized = { file, data: new Uint8Array(limit + 1) };
    const files: PublicationFile[] = [...artifactFiles()];
    const index = files.findIndex((entry) => entry.file === file);
    if (index === -1) files.push(oversized);
    else files[index] = oversized;
    expect(() => makePublicationManifest("orb", 2, files)).toThrow(
      new PublicationCapacityError(
        `Publication asset ${file} is larger than the publication verification limit.`,
      ),
    );
  },
);

it.each(fileLimits)(
  "rejects an oversized %s declaration before fetching assets",
  async (file, limit) => {
    const { manifest } = makePublicationManifest("orb", 2, artifactFiles());
    const oversized = { file, bytes: limit + 1, sha256: sha256("") };
    const index = manifest.files.findIndex((entry) => entry.file === file);
    if (index === -1) manifest.files.push(oversized);
    else manifest.files[index] = oversized;
    const data = JSON.stringify(manifest);
    const fetchMock = vi.fn(async () => new Response(data));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      verifyPublicationArtifacts({
        deploymentUrl: "https://orb.vercel.app",
        projectId: "orb",
        revision: 2,
        expectedDigest: sha256(data),
      }),
    ).rejects.toThrow("The public deployment manifest is invalid.");
    expect(fetchMock).toHaveBeenCalledOnce();
  },
);

it("bounds the signed-out runtime body even without Content-Length", async () => {
  mock.query.mockResolvedValueOnce({ rows: [row()] });
  const deployment = publicDeployment(shippedPublicationFiles());
  deployment.responses.set(
    "runtime.js",
    new Response(new Uint8Array(MAX_RUNTIME_JS_BYTES + 1)),
  );
  installFetch(deployment);

  const response = await get();

  expect(await response.json()).toMatchObject({
    state: "VERIFYING",
    error: "runtime.js is larger than the publication verification limit.",
  });
  expect(mock.query).toHaveBeenCalledTimes(1);
});

it("rejects arbitrary publication paths", () => {
  expect(() =>
    makePublicationManifest("orb", 2, [
      ...artifactFiles(),
      { file: "../../secrets.txt", data: "nope" },
    ]),
  ).toThrow(
    "Publication files must contain the immutable runtime set and only known local catalog paths.",
  );
});

it("encodes binary catalog files for the Vercel deployment API", () => {
  const file = toVercelDeploymentFile({
    file: catalogAsset.path.slice(1),
    data: new Uint8Array([0, 255, 1, 254]),
  });

  expect(file).toEqual({
    file: catalogAsset.path.slice(1),
    data: Buffer.from([0, 255, 1, 254]).toString("base64"),
    encoding: "base64",
  });
});

describe("already-promoted publication status", () => {
  const promotedMetadata = {
    title: "Test world",
    creator: "Orbsie creator",
    revision: 2,
    snapshotToken: "b".repeat(64),
  };
  function promotedFetch(deployment: ReturnType<typeof publicDeployment>) {
    const fetchMock = vi.fn(async (input: URL | RequestInfo) => {
      const url = String(input);
      if (url.startsWith("https://api.vercel.com"))
        return Response.json({
          id: "d2",
          readyState: "READY",
          url: "orb.vercel.app",
          meta: {
            orbId: "orb",
            orbRevision: "2",
            artifactDigest: deployment.artifact.digest,
          },
        });
      return (
        deployment.responses.get(new URL(url).pathname.slice(1)) ??
        new Response("missing", { status: 404 })
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    const fileFetches = () =>
      fetchMock.mock.calls.filter(
        ([input]) => !String(input).startsWith("https://api.vercel.com"),
      ).length;
    return { fetchMock, fileFetches };
  }

  it("answers READY without re-downloading a verified, promoted release", async () => {
    mock.query.mockResolvedValueOnce({
      rows: [
        row({
          public_url: "https://orb.vercel.app",
          published_revision: 2,
          publication_metadata: promotedMetadata,
          published_metadata: { ...promotedMetadata },
        }),
      ],
    });
    const { fetchMock, fileFetches } = promotedFetch(
      publicDeployment(shippedPublicationFiles()),
    );

    const response = await get();

    expect(await response.json()).toEqual({
      state: "READY",
      deploymentId: "d2",
      servedRevision: 2,
      servedSnapshotToken: promotedMetadata.snapshotToken,
      url: "/o/orb",
      deploymentUrl: "https://orb.vercel.app",
      vercelProjectId: "vp",
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fileFetches()).toBe(0);
    expect(mock.query).toHaveBeenCalledOnce();
  });

  it.each([
    [
      "a newer pending attempt",
      {
        public_url: "https://old.vercel.app",
        published_revision: 1,
        publication_metadata: promotedMetadata,
        published_metadata: { ...promotedMetadata, revision: 1 },
      },
    ],
    [
      "a same-revision metadata repair",
      {
        public_url: "https://orb.vercel.app",
        published_revision: 2,
        publication_metadata: { ...promotedMetadata, title: "Renamed" },
        published_metadata: promotedMetadata,
      },
    ],
  ])("still verifies a release with %s", async (_, stored) => {
    mock.query.mockResolvedValueOnce({ rows: [row(stored)] });
    mock.query.mockResolvedValueOnce({
      rows: [{ published_revision: 2, published_metadata: promotedMetadata }],
    });
    const { fileFetches } = promotedFetch(
      publicDeployment(shippedPublicationFiles()),
    );

    const response = await get();

    expect((await response.json()).state).toBe("READY");
    expect(fileFetches()).toBeGreaterThan(PUBLICATION_ARTIFACT_PATHS.length);
    expect(mock.query.mock.calls[1][0]).toContain("UPDATE orbs");
  });
});

describe("publication quota reservations", () => {
  type FakeOrb = {
    id: string;
    owner_id: string;
    revision: number;
    snapshot: unknown;
    vercel_project_id: string | null;
    deployment_id: string | null;
    publication_revision: number | null;
    published_revision: number | null;
    publication_metadata: unknown;
    published_metadata: unknown;
  };
  type Attempt = {
    id: string;
    owner_id: string;
    orb_id: string;
    state: "reserved" | "committed";
  };

  // A small in-memory Postgres stand-in: per-transaction advisory locks plus
  // the orbs and publish_attempts rows the publish route reads and writes.
  function fakeDatabase(orbs: FakeOrb[], options = { tableReady: true }) {
    const attempts: Attempt[] = [];
    const locks = new Map<string, Promise<void>>();
    const run = async (
      held: Array<() => void>,
      sql: string,
      params: unknown[] = [],
    ) => {
      if (sql === "BEGIN") return { rows: [] };
      if (sql.includes("to_regclass('public.publish_attempts')"))
        return { rows: [{ ready: options.tableReady }] };
      if (!options.tableReady && sql.includes("publish_attempts"))
        throw new Error('relation "publish_attempts" does not exist');
      if (sql === "COMMIT" || sql === "ROLLBACK") {
        held.splice(0).forEach((unlock) => unlock());
        return { rows: [] };
      }
      if (sql.includes("pg_advisory_xact_lock")) {
        const key = String(params[0]);
        while (locks.has(key)) await locks.get(key);
        let unlock!: () => void;
        locks.set(
          key,
          new Promise<void>((resolve) => {
            unlock = () => {
              locks.delete(key);
              resolve();
            };
          }),
        );
        held.push(unlock);
        return { rows: [] };
      }
      if (sql.startsWith("SELECT * FROM orbs"))
        return {
          rows: orbs.filter(
            (orb) => orb.id === params[0] && orb.owner_id === params[1],
          ),
        };
      if (sql.startsWith("DELETE FROM publish_attempts WHERE id=$1")) {
        const index = attempts.findIndex(
          (attempt) => attempt.id === params[0] && attempt.state === "reserved",
        );
        if (index >= 0) attempts.splice(index, 1);
        return { rows: [] };
      }
      if (sql.startsWith("DELETE FROM publish_attempts")) return { rows: [] };
      if (sql.includes("count(DISTINCT a.orb_id)")) {
        const [owner, orbId] = params;
        const published = orbs.filter(
          (orb) =>
            orb.owner_id === owner &&
            orb.id !== orbId &&
            orb.vercel_project_id !== null,
        ).length;
        const reserved = new Set(
          attempts
            .filter(
              (attempt) =>
                attempt.owner_id === owner &&
                attempt.orb_id !== orbId &&
                attempt.state === "reserved" &&
                !orbs.some(
                  (orb) =>
                    orb.id === attempt.orb_id && orb.vercel_project_id !== null,
                ),
            )
            .map((attempt) => attempt.orb_id),
        ).size;
        return { rows: [{ count: String(published + reserved) }] };
      }
      if (sql.startsWith("SELECT count(*) FROM publish_attempts"))
        return { rows: [{ count: String(attempts.length) }] };
      if (sql.startsWith("SELECT count(*) FROM orbs"))
        return {
          rows: [
            {
              count: String(
                orbs.filter(
                  (orb) =>
                    orb.owner_id === params[0] &&
                    orb.vercel_project_id !== null,
                ).length,
              ),
            },
          ],
        };
      if (sql.startsWith("INSERT INTO publish_attempts")) {
        attempts.push({
          id: String(params[0]),
          owner_id: String(params[1]),
          orb_id: String(params[2]),
          state: "reserved",
        });
        return { rows: [] };
      }
      if (sql.startsWith("UPDATE publish_attempts SET state='committed'")) {
        for (const attempt of attempts)
          if (attempt.id === params[0]) attempt.state = "committed";
        return { rows: [] };
      }
      if (sql.startsWith("UPDATE orbs SET vercel_project_id")) {
        const orb = orbs.find((candidate) => candidate.id === params[4])!;
        orb.vercel_project_id = String(params[0]);
        orb.deployment_id = String(params[1]);
        orb.publication_revision = Number(params[2]);
        return { rows: [] };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    };
    mock.connect.mockImplementation(async () => {
      const held: Array<() => void> = [];
      return {
        query: (sql: string, params?: unknown[]) => run(held, sql, params),
        release: vi.fn(),
      };
    });
    mock.query.mockImplementation((sql: string, params?: unknown[]) =>
      run([], sql, params),
    );
    return { attempts };
  }

  function world(id: string, published = false): FakeOrb {
    return {
      id,
      owner_id: "owner",
      revision: 2,
      snapshot: { ...publishSnapshot(), id },
      vercel_project_id: published ? `prj_${id}` : null,
      deployment_id: null,
      publication_revision: null,
      published_revision: null,
      publication_metadata: null,
      published_metadata: null,
    };
  }

  const projectName = (id: string) =>
    `orb-${createHash("sha256").update(id).digest("hex").slice(0, 20)}`;

  function vercelApi({ failDeployment = false } = {}) {
    const fetchMock = vi.fn(
      async (input: URL | RequestInfo, init?: RequestInit) => {
        const url = new URL(String(input));
        const method = init?.method ?? "GET";
        if (method === "GET" && url.pathname.startsWith("/v9/projects/"))
          return Response.json({ error: "missing" }, { status: 404 });
        if (method === "POST" && url.pathname === "/v11/projects")
          return Response.json({
            id: `prj_${JSON.parse(String(init?.body)).name}`,
          });
        if (method === "GET" && url.pathname === "/v7/deployments")
          return Response.json({ deployments: [], pagination: { next: null } });
        if (method === "POST" && url.pathname === "/v13/deployments")
          return failDeployment
            ? Response.json({ error: "boom" }, { status: 500 })
            : Response.json({
                id: "dpl_new",
                readyState: "BUILDING",
                url: "new.vercel.app",
              });
        throw new Error(`Unexpected Vercel call: ${method} ${url.pathname}`);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    const createProjectCalls = () =>
      fetchMock.mock.calls.filter(
        ([input, init]) =>
          init?.method === "POST" &&
          new URL(String(input)).pathname === "/v11/projects",
      );
    return { fetchMock, createProjectCalls };
  }

  const publishWorld = (projectId: string) =>
    POST(
      new Request("https://orbsie.test/api/publish", {
        method: "POST",
        body: JSON.stringify({ projectId, revision: 2 }),
      }),
    );

  beforeEach(() => {
    mock.boundedJSON.mockImplementation((request: Request) => request.json());
    vi.stubEnv("MAX_PUBLISHED_ORBS", undefined);
    vi.stubEnv("ORBSIE_PUBLISH_DAILY_LIMIT", undefined);
  });
  afterEach(() => vi.unstubAllEnvs());

  const atFourPublished = () => [
    world("first", true),
    world("second", true),
    world("third", true),
    world("fourth", true),
  ];

  it("lets only one of two concurrent first publishes take the last slot", async () => {
    const db = fakeDatabase([
      ...atFourPublished(),
      world("left"),
      world("right"),
    ]);
    const { fetchMock, createProjectCalls } = vercelApi();

    const [left, right] = await Promise.all([
      publishWorld("left"),
      publishWorld("right"),
    ]);

    expect(left.status).toBe(200);
    expect(right.status).toBe(429);
    expect(await right.json()).toEqual({
      error: "Your account has reached its published-world limit.",
    });
    expect(createProjectCalls()).toHaveLength(1);
    expect(JSON.parse(String(createProjectCalls()[0][1]?.body)).name).toBe(
      projectName("left"),
    );
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).includes(projectName("right")),
      ),
    ).toBe(false);
    expect(db.attempts).toEqual([
      expect.objectContaining({ orb_id: "left", state: "committed" }),
    ]);
  });

  it("keeps publishing on the legacy quota path before publish_attempts is migrated", async () => {
    const db = fakeDatabase([world("fresh")], { tableReady: false });
    const { createProjectCalls } = vercelApi();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await publishWorld("fresh");

    expect(response.status).toBe(200);
    expect(createProjectCalls()).toHaveLength(1);
    expect(db.attempts).toEqual([]);
    expect(error).toHaveBeenCalledWith(
      JSON.stringify({ event: "publish-reservations-unavailable" }),
    );
    error.mockRestore();
  });

  it("still enforces the world limit at commit before publish_attempts is migrated", async () => {
    fakeDatabase([...atFourPublished(), world("fifth"), world("sixth")], {
      tableReady: false,
    });
    vercelApi();
    vi.spyOn(console, "error").mockImplementation(() => {});

    expect((await publishWorld("fifth")).status).toBe(200);
    const over = await publishWorld("sixth");

    expect(over.status).toBe(429);
    vi.mocked(console.error).mockRestore();
  });

  it("fails closed with a daily ceiling but no publish_attempts table", async () => {
    vi.stubEnv("ORBSIE_PUBLISH_DAILY_LIMIT", "10");
    fakeDatabase([world("fresh")], { tableReady: false });
    const { fetchMock } = vercelApi();
    vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await publishWorld("fresh");

    expect(response.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.mocked(console.error).mockRestore();
  });

  it("releases the reservation when the deployment fails", async () => {
    const db = fakeDatabase([
      ...atFourPublished(),
      world("left"),
      world("right"),
    ]);
    vercelApi({ failDeployment: true });

    const failed = await publishWorld("left");

    expect(failed.status).toBe(502);
    expect(db.attempts).toEqual([]);

    const { createProjectCalls } = vercelApi();
    const retried = await publishWorld("right");
    expect(retried.status).toBe(200);
    expect(createProjectCalls()).toHaveLength(1);
  });

  it("enforces the optional global daily ceiling before any Vercel request", async () => {
    vi.stubEnv("ORBSIE_PUBLISH_DAILY_LIMIT", "1");
    const db = fakeDatabase([world("left"), world("right", true)]);
    const { fetchMock } = vercelApi();

    expect((await publishWorld("left")).status).toBe(200);
    const calls = fetchMock.mock.calls.length;
    const limited = await publishWorld("right");

    expect(limited.status).toBe(429);
    expect((await limited.json()).error).toContain("today's publishing limit");
    expect(fetchMock.mock.calls.length).toBe(calls);
    expect(db.attempts).toHaveLength(1);
  });

  it("fails closed on an invalid daily ceiling", async () => {
    vi.stubEnv("ORBSIE_PUBLISH_DAILY_LIMIT", "lots");
    vi.spyOn(console, "error").mockImplementation(() => {});
    fakeDatabase([world("left")]);
    const { fetchMock } = vercelApi();

    expect((await publishWorld("left")).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
