import { createHash } from "node:crypto";
import { Color, Matrix4 } from "three";
import { afterEach, describe, expect, it } from "vitest";
import { inspectCatalogGlb } from "../scripts/lib/catalog-glb-inspection.mjs";
import { AssetGeometryLoader } from "../src/lib/asset-geometry";
import {
  assetManifest,
  type AssetId,
  type CatalogAsset,
} from "../src/lib/asset-catalog";
import {
  installWorldPlaybackAssets,
  parsePlaybackAsset,
} from "../src/lib/asset-playback-catalog";
import {
  assertAuthoringEditCommand,
  assertAuthoringEditResult,
  deriveAuthoringEditScope,
} from "../src/lib/authoring-edit-scope";
import {
  applyOperation,
  blankProject,
  parseModelCommandForProcessing,
  projectSchema,
  type Command,
  type Project,
} from "../src/lib/protocol";
import { CATALOG_ARTICULATION_PROFILE } from "../src/lib/catalog-runtime-profile.mjs";
import {
  resolveRuntimeScene,
  runtimeEntityMatrix,
} from "../src/lib/scene-runtime";
import {
  packCatalogAssets,
  USED_CATALOG_PATH,
} from "../src/lib/catalog-provenance";
import { decodeStrictSceneCommand } from "../src/lib/server/strict-scene-schema";
import {
  catalogArticulationFixture,
  catalogEditableAssemblyFixture,
} from "./fixtures/catalog-articulation";

const bytes = catalogEditableAssemblyFixture();
const profileOptions = {
  runtimeProfile: CATALOG_ARTICULATION_PROFILE,
  editableNodeIndices: [0, 3],
  nodeIndices: [3],
};
const inspected = await inspectCatalogGlb(bytes, profileOptions);
const id = "fixture.editable-assembly" as AssetId;
const sha256 = createHash("sha256").update(bytes).digest("hex");
const record = {
  id,
  path: `/models/catalog/${sha256}.glb`,
  sizeBytes: bytes.byteLength,
  sha256,
  tags: [],
  ...inspected,
};
const used = { schemaVersion: assetManifest.schemaVersion, assets: [record] };
const assemblyEdits = [
  {
    partId: "node-3",
    tint: "#0090ff",
    offset: [0.25, 0, 0] as [number, number, number],
    scale: [2, 1, 1] as [number, number, number],
  },
];

afterEach(() => {
  installWorldPlaybackAssets(
    assetManifest,
    assetManifest.assets.map(({ id }) => id),
  );
});

function scene(): Project {
  installWorldPlaybackAssets(used, [id]);
  return projectSchema.parse({
    ...blankProject(),
    entities: [
      {
        id: "assembly",
        label: "Ribbon assembly",
        stage: "ready",
        position: [1, 0, 0],
        geometry: { kind: "asset", detail: "refined", assetId: id },
      },
      {
        id: "lamp",
        label: "Lantern",
        stage: "ready",
        position: [0, 0, 0],
        attachment: { parentEntityId: "assembly", nodeId: "node-3" },
      },
    ],
    game: {
      rules: [
        {
          id: "sway",
          trigger: { type: "click", entityId: "assembly" },
          actions: [
            { type: "set_animation", entityId: "assembly", clipId: "clip-1" },
          ],
        },
      ],
    },
  });
}

function apply(project: Project, command: Command): Project {
  return applyOperation(
    project,
    {
      version: 1,
      projectId: project.id,
      runId: "edit",
      operationId: "one",
      sequence: 1,
      baseRevision: project.revision,
      command,
    },
    { runId: "edit", sequence: 0, seen: new Set() },
  ).project;
}

describe("editable named catalog mesh parts", () => {
  it("records only distinct rigid source leaves and rejects fabricated part choices", async () => {
    expect(inspected.runtimeProfile!.parts).toEqual([
      { id: "node-0", name: "Ribbon" },
      { id: "node-3", name: "Attachment" },
    ]);
    expect(parsePlaybackAsset(record).runtimeProfile?.parts).toEqual(
      inspected.runtimeProfile!.parts,
    );
    await expect(
      inspectCatalogGlb(bytes, { ...profileOptions, editableNodeIndices: [3] }),
    ).rejects.toThrow(/two to eight/);
    await expect(
      inspectCatalogGlb(bytes, {
        ...profileOptions,
        editableNodeIndices: [1, 3],
      }),
    ).rejects.toThrow(/rigid leaf/);
    await expect(
      inspectCatalogGlb(catalogArticulationFixture(), profileOptions),
    ).rejects.toThrow(/rigid leaf/);
  });

  it("changes one mesh, its selected socket and formation particles on its own instance", async () => {
    installWorldPlaybackAssets(used, [id]);
    const loader = new AssetGeometryLoader({ fetchBytes: async () => bytes });
    const lease = await loader.load(id);
    const edited = lease.geometry.clone();
    const untouched = lease.geometry.clone();
    const first = lease.articulation!.createInstance({
      partEdits: assemblyEdits,
    });
    const second = lease.articulation!.createInstance();
    first.applyPartEdits(edited);
    expect(edited.getAttribute("formationColor").array).not.toEqual(
      lease.geometry.getAttribute("formationColor").array,
    );
    first.sample(edited, "clip-0", 0.5);
    second.sample(untouched, "clip-0", 0.5);

    const color = new Color("#0090ff");
    const editedPosition = edited.getAttribute("position");
    const editedColor = edited.getAttribute("color");
    const originalPosition = untouched.getAttribute("position");
    const originalColor = untouched.getAttribute("color");
    expect(editedPosition.array.slice(0, 18)).toEqual(
      originalPosition.array.slice(0, 18),
    );
    expect(editedColor.array.slice(0, 18)).toEqual(
      originalColor.array.slice(0, 18),
    );
    expect(editedPosition.getX(6)).toBeCloseTo(1.6 + 0.25 - 2 * 0.08);
    expect(originalPosition.getX(6)).toBeCloseTo(1.6 - 0.08);
    expect(editedColor.getX(6)).toBeCloseTo(color.r);
    expect(editedColor.getY(6)).toBeCloseTo(color.g);
    expect(editedColor.getZ(6)).toBeCloseTo(color.b);
    expect(originalColor.getZ(6)).not.toBeCloseTo(color.b);
    expect(lease.geometry.getAttribute("position").getX(6)).toBeCloseTo(-0.08);
    const socket = new Matrix4();
    expect(first.readNodeMatrix(3, socket)).toBe(true);
    expect(socket.elements[12]).toBeCloseTo(1.85);
    expect(second.readNodeMatrix(3, socket)).toBe(true);
    expect(socket.elements[12]).toBeCloseTo(1.6);
    edited.dispose();
    untouched.dispose();
    first.dispose();
    second.dispose();
    lease.release();
    loader.dispose();
  });

  it("keeps another part, the asset ID, authored attachments and game actions during a partial edit", () => {
    const baseline = scene();
    const other = apply(baseline, {
      type: "set_catalog_part",
      id: "assembly",
      partId: "node-0",
      edit: { tint: "#333333" },
    });
    const edited = apply(other, {
      type: "set_catalog_part",
      id: "assembly",
      partId: "node-3",
      edit: { offset: [0.5, 0, 0] },
    });
    const recolored = apply(edited, {
      type: "set_catalog_part",
      id: "assembly",
      partId: "node-3",
      edit: { tint: "#00ff00" },
    });
    expect(recolored.entities[0]).toMatchObject({
      id: "assembly",
      position: [1, 0, 0],
      geometry: {
        assetId: id,
        partEdits: [
          { partId: "node-0", tint: "#333333" },
          { partId: "node-3", offset: [0.5, 0, 0], tint: "#00ff00" },
        ],
      },
    });
    expect(recolored.entities[1]).toEqual(baseline.entities[1]);
    expect(recolored.game).toEqual(baseline.game);
    const lamp = recolored.entities[1];
    expect(
      runtimeEntityMatrix(resolveRuntimeScene(recolored), lamp, 0).elements[12],
    ).toBeCloseTo(1.5);
    const cleared = apply(recolored, {
      type: "set_catalog_part",
      id: "assembly",
      partId: "node-3",
      edit: null,
    });
    expect(cleared.entities[0].geometry).toMatchObject({
      partEdits: [{ partId: "node-0", tint: "#333333" }],
    });
  });

  it("allows tint but rejects transform edits on collision-critical geometry", () => {
    const baseline = scene();
    const collision = projectSchema.parse({
      ...baseline,
      game: {
        rules: [
          {
            id: "contact",
            trigger: { type: "collision", entityId: "assembly" },
            actions: [{ type: "win" }],
          },
        ],
      },
    });
    expect(() =>
      apply(collision, {
        type: "set_catalog_part",
        id: "assembly",
        partId: "node-3",
        edit: { scale: [2, 1, 1] },
      }),
    ).toThrow(/source collision bounds/);
    expect(
      apply(collision, {
        type: "set_catalog_part",
        id: "assembly",
        partId: "node-3",
        edit: { tint: "#00ff00" },
      }).game,
    ).toEqual(collision.game);
    expect(() =>
      apply(baseline, {
        type: "set_catalog_part",
        id: "assembly",
        partId: "node-2",
        edit: { tint: "#00ff00" },
      }),
    ).toThrow(/source mesh part/);
  });

  it("accepts a structured catalog part recolor in a material-only selected edit", () => {
    const baseline = scene();
    const scope = deriveAuthoringEditScope(
      "Change the ribbon material to blue.",
      "assembly",
      baseline,
    );
    const wire = {
      type: "set_catalog_part",
      id: "assembly",
      partId: "node-0",
      edit: {
        offset: { present: false },
        rotation: { present: false },
        scale: { present: false },
        tint: { present: true, value: "#0000ff" },
      },
    };
    const command = parseModelCommandForProcessing(
      decodeStrictSceneCommand(wire),
      false,
      true,
    );
    expect(command).toEqual({
      type: "set_catalog_part",
      id: "assembly",
      partId: "node-0",
      edit: { tint: "#0000ff" },
    });
    expect(() =>
      assertAuthoringEditCommand(scope, baseline, command),
    ).not.toThrow();
    assertAuthoringEditResult(scope, apply(baseline, command as Command));
    if (command.type !== "set_catalog_part")
      throw Error("Expected a part edit.");
    expect(() =>
      assertAuthoringEditCommand(scope, baseline, {
        ...command,
        edit: { scale: [2, 1, 1] },
      }),
    ).toThrow(/shape|behavior/);
  });

  it("reparses the exact source GLB and persisted part overrides in an offline world", async () => {
    const baseline = scene();
    const modified = apply(baseline, {
      type: "set_catalog_part",
      id: "assembly",
      partId: "node-3",
      edit: { tint: "#0066cc" },
    });
    const asset: CatalogAsset = {
      ...assetManifest.assets[0],
      ...record,
      bounds: { ...record.bounds, origin: "fixture rest pose" },
    };
    const files = await packCatalogAssets(
      { ...used, catalogVersion: "fixture", assets: [asset], sources: [] },
      async () => bytes,
    );
    expect(files[record.path.slice(1)]).toEqual(bytes);
    installWorldPlaybackAssets(
      JSON.parse(new TextDecoder().decode(files[USED_CATALOG_PATH])),
      [id],
    );
    expect(
      projectSchema.parse(JSON.parse(JSON.stringify(modified))).entities,
    ).toEqual(modified.entities);
  });
});
