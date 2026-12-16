/**
 * Corpus loader. Corpus A and the synthetic fixtures come from
 * tests/fixtures/detail-bench (pinned by sha256 in corpus.json). External
 * fixture directories, such as W1-GENCORE's tests/fixtures/detail-generators/
 * gallery/, are accepted by path: any directory holding a project.json (or
 * subdirectories that do), with GLBs named <sha256>.glb anywhere beneath it.
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const BENCH_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const FIXTURE_DIR = join(BENCH_ROOT, "tests/fixtures/detail-bench");

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function generatedModelsOf(project) {
  const out = new Map();
  for (const entity of project.entities ?? []) {
    const model = entity.geometry?.kind === "generated" ? entity.geometry.model : undefined;
    if (model?.sha256 && !out.has(model.sha256)) out.set(model.sha256, model);
  }
  return out;
}

/** Pinned corpus A and synthetic worlds. Throws on any pin mismatch. */
export async function loadPinnedCorpus({ include = ["A", "synthetic"] } = {}) {
  const corpus = JSON.parse(await readFile(join(FIXTURE_DIR, "corpus.json"), "utf8"));
  const worlds = [];
  for (const entry of corpus.worlds) {
    if (!include.includes(entry.corpus)) continue;
    const bytes = await readFile(join(FIXTURE_DIR, entry.project.path));
    if (sha256(bytes) !== entry.project.sha256)
      throw Error(`${entry.name}: project.json does not match its pinned sha256.`);
    const project = JSON.parse(bytes.toString("utf8"));
    const glbs = new Map();
    for (const [hash, model] of generatedModelsOf(project)) {
      const glb = await readFile(join(FIXTURE_DIR, "glb", `${hash}.glb`));
      if (sha256(glb) !== hash) throw Error(`${entry.name}: GLB ${hash} is corrupt.`);
      glbs.set(hash, { metadata: model, glb });
    }
    worlds.push({ name: entry.name, corpus: entry.corpus, source: entry.source, project, glbs });
  }
  return worlds;
}

async function findFiles(dir, predicate, depth = 0, out = []) {
  if (depth > 6) return out;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await findFiles(path, predicate, depth + 1, out);
    else if (predicate(entry.name)) out.push(path);
  }
  return out;
}

/** Worlds from an external fixture directory (one or many project.json). */
export async function loadExternalCorpus(dir, { prefix } = {}) {
  const root = resolve(dir);
  if (!existsSync(root) || !(await stat(root)).isDirectory())
    throw Error(`Fixture directory ${root} does not exist.`);
  const projects = await findFiles(root, (name) => name === "project.json" || /\.project\.json$/.test(name));
  const glbFiles = await findFiles(root, (name) => /^[a-f0-9]{64}\.glb$/.test(name));
  const glbByHash = new Map(glbFiles.map((path) => [basename(path, ".glb"), path]));
  const worlds = [];
  for (const path of projects.sort()) {
    const project = JSON.parse(await readFile(path, "utf8"));
    const glbs = new Map();
    const missing = [];
    for (const [hash, model] of generatedModelsOf(project)) {
      const file = glbByHash.get(hash);
      if (!file) {
        missing.push(hash);
        continue;
      }
      const glb = await readFile(file);
      if (sha256(glb) !== hash) throw Error(`${file} does not match its name.`);
      glbs.set(hash, { metadata: model, glb });
    }
    const rel = dirname(path) === root ? basename(path, ".json") : dirname(path).slice(root.length + 1);
    const name = `${prefix ?? basename(root)}-${rel.replace(/[^a-z0-9]+/gi, "-")}`.replace(/-project$/, "");
    worlds.push({ name, corpus: "external", source: path, project, glbs, missingModels: missing });
  }
  if (!worlds.length) throw Error(`No project.json found under ${root}.`);
  return worlds;
}

/**
 * Resolve the CLI --corpus value: A (corpus A plus synthetic fixtures),
 * A-only, synthetic, gallery (W1-GENCORE's gallery fixture, default path),
 * B (Corpus A rewritten by W3-COMPLETE; requires --corpus-dir), or a path.
 */
export async function resolveCorpus(spec, { corpusDir } = {}) {
  const worlds = [];
  for (const part of String(spec ?? "A").split(",")) {
    if (part === "A") worlds.push(...(await loadPinnedCorpus()));
    else if (part === "A-only") worlds.push(...(await loadPinnedCorpus({ include: ["A"] })));
    else if (part === "synthetic") worlds.push(...(await loadPinnedCorpus({ include: ["synthetic"] })));
    else if (part === "gallery")
      worlds.push(...(await loadExternalCorpus(corpusDir ?? join(BENCH_ROOT, "tests/fixtures/detail-generators/gallery"), { prefix: "gallery" })));
    else if (part === "B") {
      if (!corpusDir) throw Error("--corpus B needs --corpus-dir DIR (Corpus A rewritten by the completion map).");
      worlds.push(...(await loadExternalCorpus(corpusDir, { prefix: "B" })));
    } else worlds.push(...(await loadExternalCorpus(part)));
  }
  return worlds;
}
