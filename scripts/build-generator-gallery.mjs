// Bake every detail generator at three seeds and two sizes into fixture
// worlds, one per generator so each stays inside the editor's
// generated-model decode queue:
// tests/fixtures/detail-generators/gallery/{<generator>/project.json,models/*.glb}.
//
//   node scripts/build-generator-gallery.mjs [--out DIR] [--renders FILE.png]
//
// No model calls. The output is reproducible byte for byte; --renders also
// writes a shaded contact sheet from the node rasterizer. Only the default
// gallery directory is replaced; any other --out must be new or empty.
import { build } from "esbuild";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const project = dirname(dirname(fileURLToPath(import.meta.url)));
const argument = (name) => {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : undefined;
};
const defaultOut = join(project, "tests/fixtures/detail-generators/gallery");
const out = resolve(argument("--out") ?? defaultOut);
const renders = argument("--renders");
if (out !== defaultOut) {
  const existing = await readdir(out).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  if (existing.length) {
    console.error(
      `Refusing to write into ${out}: it is not empty. Pass a new or empty directory.`,
    );
    process.exit(1);
  }
}

// Bundle the TypeScript builder next to node_modules so bare imports such as
// manifold-3d resolve from the project.
const cache = join(project, "node_modules/.cache/orbsie-generator-gallery");
await mkdir(cache, { recursive: true });
const bundled = join(cache, "gallery-build.mjs");
await build({
  entryPoints: [
    join(project, "tests/fixtures/detail-generators/gallery-build.ts"),
  ],
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
  outfile: bundled,
  logLevel: "warning",
});
const { buildGeneratorGallery } = await import(pathToFileURL(bundled).href);
const gallery = await buildGeneratorGallery({ renders: Boolean(renders) });

if (out === defaultOut) await rm(out, { recursive: true, force: true });
await mkdir(join(out, "models"), { recursive: true });
for (const world of gallery.worlds) {
  await mkdir(join(out, world.generator), { recursive: true });
  await writeFile(
    join(out, world.generator, "project.json"),
    JSON.stringify(world.project) + "\n",
  );
}
for (const [sha256, glb] of gallery.models)
  await writeFile(join(out, "models", `${sha256}.glb`), glb);
if (renders && gallery.sheet) await writeFile(resolve(renders), gallery.sheet);

const pad = (value, width) => String(value).padStart(width);
console.log(
  "generator         style      seed  size              tris    KB    ms",
);
for (const entry of gallery.entries)
  console.log(
    `${entry.generator.padEnd(17)} ${entry.style.padEnd(10)} ${pad(entry.seed, 4)}  ${entry.size.join("x").padEnd(16)} ${pad(entry.triangles, 5)} ${pad((entry.glbBytes / 1024).toFixed(0), 5)} ${pad(entry.milliseconds.toFixed(0), 5)}`,
  );
console.log(
  `${gallery.entries.length} objects in ${gallery.worlds.length} worlds, ${gallery.models.size} GLBs written to ${out}`,
);
