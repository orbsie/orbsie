import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const script = join(process.cwd(), "scripts/run-blender-job.mjs");
const roots: string[] = [];

function temporary() {
  const root = mkdtempSync(join(tmpdir(), "orbsie-agent-blender-test-"));
  roots.push(root);
  return root;
}

function validJob() {
  return {
    version: 1,
    parts: [{ id: "box", shape: "box", color: "#ffffff" }],
  };
}

function run(args: string[], env = process.env) {
  return spawnSync(process.execPath, [script, ...args], {
    encoding: "utf8",
    env,
    timeout: 15_000,
  });
}

function fixtureSandbox(root: string, blenderVersion = "5.0.1") {
  const launcher = join(root, "fixture-bwrap");
  copyFileSync(
    "public/models/kenney/nature-kit/tree_default.glb",
    join(root, "model.glb"),
  );
  writeFileSync(
    join(root, "result.json"),
    JSON.stringify({
      version: 1,
      blenderVersion,
      bounds: { min: [0, 0, 0], max: [1, 1, 1] },
      materials: [],
      objects: [{ id: "box", shape: "box", vertices: 8, triangles: 12 }],
    }),
  );
  writeFileSync(
    launcher,
    `#!/bin/sh
fixtures=\${0%/*}
for argument do
  if [ "$argument" = "--blend" ] && [ -f "$fixtures/model.blend" ]; then
    exec /usr/bin/cp "$fixtures/model.glb" "$fixtures/result.json" "$fixtures/model.blend" .
  fi
done
exec /usr/bin/cp "$fixtures/model.glb" "$fixtures/result.json" .
`,
    { mode: 0o755 },
  );
  return {
    ...process.env,
    ORBSIE_BLENDER_RUNTIME_DIR: "",
    ORBSIE_BLENDER_PATH: process.execPath,
    ORBSIE_BLENDER_NUMPY_PATH: root,
    ORBSIE_BWRAP_PATH: launcher,
  };
}

afterEach(() => {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});

describe("offline Blender job CLI", () => {
  it("prints help without requiring a runtime", () => {
    const result = run(["--help"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("JOB.json NEW_OUTPUT_DIRECTORY");
    expect(result.stdout).toContain("--blend");
    expect(result.stderr).toBe("");
  });

  it("rejects an oversized input before creating output", () => {
    const root = temporary();
    const input = join(root, "job.json");
    const output = join(root, "output");
    writeFileSync(input, `{"version":1,"padding":"${"x".repeat(512 * 1024)}"}`);
    const result = run([input, output]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("512 KiB");
    expect(existsSync(output)).toBe(false);
  });

  it("preserves an existing destination and refuses to run", () => {
    const root = temporary();
    const input = join(root, "job.json");
    const output = join(root, "output");
    writeFileSync(input, JSON.stringify(validJob()));
    mkdirSync(output);
    writeFileSync(join(output, "sentinel"), "keep me\n");
    const result = run([input, output]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("already exists");
    expect(readFileSync(join(output, "sentinel"), "utf8")).toBe("keep me\n");
  });

  it("rejects invalid typed jobs and removes its own partial output", () => {
    const root = temporary();
    const input = join(root, "job.json");
    const output = join(root, "output");
    writeFileSync(input, JSON.stringify({ version: 1, parts: [] }));
    const result = run([input, output]);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/invalid|at least one|parts/i);
    expect(existsSync(output)).toBe(false);
  });

  it.each([
    ["crossed", /crossed point correspondence/],
    ["oversized", /estimated construction budget/],
    ["validation-budget", /exhausted the mesh validation budget/],
  ])("rejects a %s loft before starting Blender", (kind, message) => {
    const root = temporary();
    const input = join(root, "job.json");
    const output = join(root, "output");
    const square = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    const star = Array.from({ length: 24 }, (_, index) => {
      const angle = (index / 24) * 2 * Math.PI;
      const radius = index % 2 === 0 ? 90 : 1;
      return [Math.cos(angle) * radius, Math.sin(angle) * radius];
    });
    const sections =
      kind === "crossed"
        ? [
            { position: [0, 0, 0], profile: square },
            {
              position: [0, 0, 2],
              profile: [...square.slice(2), ...square.slice(0, 2)],
            },
          ]
        : Array.from({ length: 12 }, (_, index) => ({
            position: [0, 0, index * 0.1],
            profile: star,
          }));
    const part = { id: "loft", shape: "loft", color: "#ffffff", sections };
    const parts =
      kind === "oversized"
        ? [part, part].map((part, index) => ({
            ...part,
            id: `loft-${index}`,
            subdivision: 2,
            bevel: 0.1,
          }))
        : [part];
    writeFileSync(input, JSON.stringify({ version: 1, parts }));
    const result = run(["--blend", input, output], {
      ...process.env,
      ORBSIE_BLENDER_RUNTIME_DIR: "",
      ORBSIE_BLENDER_PATH: join(root, "missing-blender"),
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(message);
    expect(existsSync(output)).toBe(false);
  });

  it.each([
    ["4.0.2", "BLENDER-v402", 24],
    ["5.0.1", "BLENDER17-01v0500", 32],
  ])(
    "writes the Blender %s artifact and digest only when requested",
    (version, header, endBlockBytes) => {
      const root = temporary();
      const env = fixtureSandbox(root, version);
      const input = join(root, "job.json");
      const defaultOutput = join(root, "default");
      const editableOutput = join(root, "editable");
      // Exercise the executor's file envelope checks without needing Blender.
      const blend = Buffer.alloc(80);
      blend.write(header);
      blend.write("ENDB", blend.length - endBlockBytes);
      writeFileSync(join(root, "model.blend"), blend);
      writeFileSync(input, JSON.stringify(validJob()));

      const plain = run([input, defaultOutput], env);
      expect(plain.stderr).not.toContain("failed");
      expect(plain.status).toBe(0);
      expect(readdirSync(defaultOutput).sort()).toEqual([
        "metadata.json",
        "model.glb",
      ]);
      const defaultMetadata = JSON.parse(
        readFileSync(join(defaultOutput, "metadata.json"), "utf8"),
      );
      expect(defaultMetadata).not.toHaveProperty("blend");

      const editable = run(["--blend", input, editableOutput], env);
      expect(editable.stderr).not.toContain("failed");
      expect(editable.status).toBe(0);
      expect(readdirSync(editableOutput).sort()).toEqual([
        "metadata.json",
        "model.blend",
        "model.glb",
      ]);
      expect(readFileSync(join(editableOutput, "model.glb"))).toEqual(
        readFileSync(join(defaultOutput, "model.glb")),
      );
      expect(readFileSync(join(editableOutput, "model.blend"))).toEqual(blend);
      const expected = {
        file: "model.blend",
        bytes: blend.length,
        sha256: createHash("sha256").update(blend).digest("hex"),
      };
      expect(JSON.parse(editable.stdout).blend).toEqual(expected);
      expect(
        JSON.parse(readFileSync(join(editableOutput, "metadata.json"), "utf8"))
          .blend,
      ).toEqual(expected);
    },
  );

  it("rejects an unknown launcher resource profile and removes partial output", () => {
    const root = temporary();
    const env = fixtureSandbox(root);
    const input = join(root, "job.json");
    const output = join(root, "output");
    writeFileSync(input, JSON.stringify(validJob()));

    const result = run([input, output], {
      ...env,
      ORBSIE_BLENDER_RESOURCE_PROFILE: "unlimited",
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("ORBSIE_BLENDER_RESOURCE_PROFILE");
    expect(existsSync(output)).toBe(false);
  });

  it.each([
    ["missing", "no regular .blend file"],
    ["truncated", "invalid .blend file"],
    ["oversized", "16 MiB output size limit"],
  ])("cleans up after a %s requested project", (kind, message) => {
    const root = temporary();
    const env = fixtureSandbox(root);
    const input = join(root, "job.json");
    const output = join(root, "output");
    const blendPath = join(root, "model.blend");
    if (kind !== "missing") writeFileSync(blendPath, "BLENDER-v402");
    if (kind === "oversized") truncateSync(blendPath, 16 * 1024 * 1024 + 1);
    writeFileSync(input, JSON.stringify(validJob()));

    const result = run(["--blend", input, output], env);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(message);
    expect(existsSync(output)).toBe(false);
  });
});
