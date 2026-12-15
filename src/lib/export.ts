import {
  AsyncZipDeflate,
  Zip,
  ZipDeflate,
  ZipPassThrough,
  strToU8,
  compressSync,
  decompressSync,
  strFromU8,
} from "fflate";
import { committed, projectSchema, type Project } from "./protocol";
import { projectPlaybackEntities } from "./campaign-world";
import {
  projectNeedsRigidBodies,
  RIGID_BODY_FILES,
} from "./game-rigid-body-files";
import {
  packCatalogAssets,
  referencedCatalogIds,
  USED_CATALOG_PATH,
} from "./catalog-provenance";
import { readCatalogProvenance } from "./catalog-provenance-client";
import { bundleGeneratedAssets } from "./generated-bundle";
import { setOrbSession } from "./orb-session";
import { resolveEditorCatalogForProjects } from "./editor-catalog";
import {
  makeSurfaceMaterialIndex,
  referencedSurfaceMaterials,
  surfaceMaterialPath,
} from "./surface-materials";
import { fetchSurfaceMaterial } from "./surface-material-loader";
import { PLAYER_BOOT_SCRIPT_TAG } from "./player-boot";

const MAX_PLAY_LINK_CHARACTERS = 50_000;
const MAX_PLAY_LINK_JSON_BYTES = 1_000_000;
const OVERSIZED_PLAY_LINK_MESSAGE =
  "This world is too large for a play link. Download it or publish it to share.";

export function encodeWorld(project: Project) {
  if (
    projectPlaybackEntities(project).some(
      (entity) => entity.geometry?.kind === "generated",
    )
  )
    throw Error(
      "Generated models are stored on this device and cannot travel in a quick share link. Download your world to share its complete files, or use publication when generated-model publishing is available.",
    );
  const json = strToU8(JSON.stringify({ ...committed(project), messages: [] }));
  if (json.length > MAX_PLAY_LINK_JSON_BYTES)
    throw Error(OVERSIZED_PLAY_LINK_MESSAGE);
  const bytes = compressSync(json);
  // Unpadded base64 needs four characters for every three bytes.
  if (Math.ceil((bytes.length * 4) / 3) > MAX_PLAY_LINK_CHARACTERS)
    throw Error(OVERSIZED_PLAY_LINK_MESSAGE);
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}
function decodeWorldJSON(encoded: string): unknown {
  if (encoded.length > MAX_PLAY_LINK_CHARACTERS)
    throw Error("World link is too large.");
  const bytes = Uint8Array.from(
    atob(encoded.replaceAll("-", "+").replaceAll("_", "/")),
    (c) => c.charCodeAt(0),
  );
  // fflate can truncate to the output buffer size. Leave one byte to detect overflow.
  const out = new Uint8Array(MAX_PLAY_LINK_JSON_BYTES + 1);
  let result: Uint8Array;
  try {
    result = decompressSync(bytes, { out });
  } catch (error) {
    // A stored DEFLATE block that extends past the buffer throws instead.
    if (error instanceof RangeError) throw Error("World is too large.");
    throw error;
  }
  if (result.length > MAX_PLAY_LINK_JSON_BYTES)
    throw Error("World is too large.");
  return JSON.parse(strFromU8(result));
}
export function decodeWorld(encoded: string) {
  return projectSchema.parse(decodeWorldJSON(encoded));
}
export async function decodeWorldForEditor(
  encoded: string,
  signal?: AbortSignal,
) {
  const project = decodeWorldJSON(encoded);
  await resolveEditorCatalogForProjects([project], signal);
  return projectSchema.parse(project);
}
export function shareWorld(project: Project) {
  const url = setOrbSession(new URL("/", location.origin), project.id);
  url.hash = `orb=${encodeWorld(project)}`;
  return url.href;
}
export function playerHTML(title: string) {
  const safeTitle = title.replace(/[<>&"']/g, "");
  // Browsers block module scripts and fetch from file://, so a double-clicked
  // index.html would stay blank. Explain how to serve it; React replaces this
  // markup when the game mounts.
  const fileHelp = `<div id="orbsie-file-help" hidden style="max-width:34rem;margin:12vh auto;padding:24px;font:16px/1.5 system-ui,sans-serif;color:#31594c"><h1 style="font-size:24px;margin:0 0 12px">${safeTitle}</h1><p>This game runs from a small local web server. Opening index.html straight from your files does not work.</p><ol><li>Open a terminal in this folder.</li><li>Run <code>npx serve</code> (or <code>npm install</code>, then <code>npm run dev</code>).</li><li>Open the address it prints, such as http://localhost:3000.</li></ol></div>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">${PLAYER_BOOT_SCRIPT_TAG}<title>${safeTitle} — Orbsie</title><link rel="stylesheet" href="runtime.css"></head><body><div id="root">${fileHelp}</div><script>if(location.protocol==="file:")document.getElementById("orbsie-file-help").hidden=false</script><script type="module" src="runtime.js"></script></body></html>`;
}

/** Already-compressed payloads are stored; deflating them again only costs time. */
const STORED_ZIP_ENTRY = /\.(glb|pbr|png|jpe?g|webp|avif|ktx2|gz|br|zip)$/i;
/** Larger entries deflate in a worker; smaller ones in short main-thread slices. */
const WORKER_DEFLATE_BYTES = 160_000;
const ZIP_SLICE_MS = 12;

/**
 * Yield to the event loop. Hidden tabs throttle timers to a second or more,
 * so prefer scheduler.yield() or a message, which are not throttled.
 */
function nextTask(): Promise<void> {
  const scheduler = (
    globalThis as { scheduler?: { yield?: () => Promise<void> } }
  ).scheduler;
  if (typeof scheduler?.yield === "function") return scheduler.yield();
  if (typeof MessageChannel === "function")
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        resolve();
      };
      channel.port2.postMessage(null);
    });
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Build a ZIP without long main-thread tasks: big entries deflate in fflate
 * workers, small ones run in time-sliced batches, compressed media is stored.
 */
export async function zipWorldFiles(
  files: Record<string, Uint8Array>,
): Promise<Blob> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let finish = () => {};
  let fail: (error: unknown) => void = () => {};
  const done = new Promise<void>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  done.catch(() => undefined);
  let failed = false;
  const zip = new Zip((error, chunk, final) => {
    if (error) {
      if (failed) return;
      failed = true;
      // Stop the remaining deflate workers too.
      zip.terminate();
      return fail(error);
    }
    parts.push(chunk as Uint8Array<ArrayBuffer>);
    if (final) finish();
  });
  try {
    let sliceStart = performance.now();
    for (const [path, bytes] of Object.entries(files)) {
      if (failed) break;
      if (STORED_ZIP_ENTRY.test(path)) {
        const entry = new ZipPassThrough(path);
        zip.add(entry);
        entry.push(bytes, true);
      } else if (bytes.length >= WORKER_DEFLATE_BYTES) {
        const entry = new AsyncZipDeflate(path, { level: 6 });
        zip.add(entry);
        // The worker takes ownership of the buffer, so hand it a copy.
        entry.push(bytes.slice(), true);
      } else {
        const entry = new ZipDeflate(path, { level: 6 });
        zip.add(entry);
        entry.push(bytes, true);
      }
      if (performance.now() - sliceStart > ZIP_SLICE_MS) {
        await nextTask();
        sliceStart = performance.now();
      }
    }
    zip.end();
  } catch (error) {
    zip.terminate();
    throw error;
  }
  await done;
  return new Blob(parts, { type: "application/zip" });
}
export async function exportWorld(project: Project) {
  if (
    projectPlaybackEntities(project).some(
      (entity) =>
        entity.geometry?.kind === "generated" && !entity.geometry.model,
    )
  )
    throw Error(
      "This world has an unfinished generated model. Finish modeling before exporting it.",
    );
  const snapshot = committed(project);
  const entities = projectPlaybackEntities(snapshot);
  const materials = referencedSurfaceMaterials(entities);
  const usesRigidBodies = projectNeedsRigidBodies(snapshot);
  const [js, css, source, worker, assetWorker, catalog, rigidBodyFiles] =
    await Promise.all([
      fetch("/player/runtime.js"),
      fetch("/player/runtime.css"),
      fetch("/player/source.json"),
      fetch("/player/generated-geometry-worker.js"),
      fetch("/player/asset-standalone-worker.js"),
      readCatalogProvenance(referencedCatalogIds(entities), {
        includeLicenses: true,
      }),
      usesRigidBodies
        ? Promise.all(
            RIGID_BODY_FILES.map(async (path) => {
              const response = await fetch(`/player/${path}`);
              if (!response.ok)
                throw Error(
                  "Physics is temporarily unavailable for downloads.",
                );
              return [
                path,
                new Uint8Array(await response.arrayBuffer()),
              ] as const;
            }),
          )
        : [],
    ]);
  if (!js.ok || !css.ok || !source.ok || !worker.ok || !assetWorker.ok)
    throw Error(
      "The standalone runtime is not ready. Please try again after deployment.",
    );
  const files: Record<string, Uint8Array> = {
    "index.html": strToU8(playerHTML(project.title)),
    "project.json": strToU8(
      JSON.stringify(
        {
          ...snapshot,
          messages: [],
          surfaceMaterialIndex: makeSurfaceMaterialIndex(materials),
        },
        null,
        2,
      ),
    ),
    "runtime.js": new Uint8Array(await js.arrayBuffer()),
    "generated-geometry-worker.js": new Uint8Array(await worker.arrayBuffer()),
    "asset-geometry-worker.js": new Uint8Array(await assetWorker.arrayBuffer()),
    "runtime.css": strToU8(await css.text()),
    "package.json": strToU8(
      JSON.stringify(
        {
          name: "my-orbsie-world",
          version: "1.0.0",
          private: true,
          type: "module",
          license: "Apache-2.0",
          scripts: {
            dev: "vite --host 0.0.0.0",
            build: "node build.mjs",
            preview: "vite preview",
            "build:source": "node build-source.mjs",
          },
          dependencies: {
            react: "19.2.8",
            "react-dom": "19.2.8",
            three: "0.185.1",
            "@react-three/fiber": "9.7.0",
            "@react-three/drei": "10.7.8",
            zustand: "5.0.15",
            zod: "4.5.4",
            fflate: "0.8.3",
            "idb-keyval": "6.3.0",
            ...(usesRigidBodies && {
              "@dimforge/rapier3d-deterministic-compat": "0.21.0",
            }),
          },
          devDependencies: { vite: "8.2.2", esbuild: "0.28.2" },
        },
        null,
        2,
      ),
    ),
    "README.md": strToU8(
      `# ${project.title}\n\nAn independent Orbsie world. No account, AI credentials, editor services, or API is required to play.\n\nRun npm install and npm run dev, or serve this directory with any static HTTP server such as npx serve. Opening index.html directly from disk does not work because browsers block its scripts there. Use WASD/arrow keys and Space to jump; touch controls are included.\n\nThe pinned, bundled runtime.js and runtime.css work directly. Runtime source is included under src. To rebuild from source: npm run build:source. Project content is project.json.\n\nThe Orbsie runtime is Apache-2.0 licensed. Original creator retains their project content rights.\n`,
    ),
  };
  files["build.mjs"] = strToU8(
    "import {execFileSync} from 'node:child_process';import {copyFileSync,cpSync,existsSync} from 'node:fs';execFileSync(process.execPath,['node_modules/vite/bin/vite.js','build'],{stdio:'inherit'});copyFileSync('project.json','dist/project.json');for(const path of ['generated-geometry-worker.js','asset-geometry-worker.js','rigid-body.js','rigid-body-LICENSE.txt','models','assets','materials'])if(existsSync(path))cpSync(path,'dist/'+path,{recursive:true});",
  );
  for (const [path, bytes] of rigidBodyFiles) files[path] = bytes;
  const sources = (await source.json()) as Record<string, string>;
  for (const [path, text] of Object.entries(sources)) {
    if (!path.startsWith("assets/catalog/licenses/"))
      files[path] = strToU8(text);
  }
  const catalogFiles = await packCatalogAssets(
    catalog.provenance,
    async (path) => {
      const license = catalog.licenses.get(path);
      if (license) return license;
      const response = await fetch(`/${path}`, {
        redirect: "error",
        credentials: "omit",
      });
      if (!response.ok)
        throw Error("A model required by this world could not be exported.");
      return new Uint8Array(await response.arrayBuffer());
    },
  );
  Object.assign(files, catalogFiles);
  for (let offset = 0; offset < materials.length; offset += 6) {
    const batch = materials.slice(offset, offset + 6);
    const packages = await Promise.all(
      batch.map(async (material) => ({
        path: surfaceMaterialPath(material),
        bytes: await fetchSurfaceMaterial(material),
      })),
    );
    for (const { path, bytes } of packages) files[path] = bytes;
  }
  const usedCatalog = catalogFiles[USED_CATALOG_PATH];
  const sourceCatalogPath = "assets/catalog/manifest.json";
  if (usedCatalog && sources[sourceCatalogPath]) {
    const provenance = JSON.parse(new TextDecoder().decode(usedCatalog));
    files[sourceCatalogPath] = strToU8(
      JSON.stringify(
        {
          ...JSON.parse(sources[sourceCatalogPath]),
          ...provenance,
        },
        null,
        2,
      ),
    );
  }
  Object.assign(files, await bundleGeneratedAssets({ ...snapshot, entities }));
  const blob = await zipWorldFiles(files);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `orbsie-${project.id.slice(0, 8)}.zip`;
  a.click();
  // Large downloads, notably on Safari and iOS, can still be reading the blob.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
