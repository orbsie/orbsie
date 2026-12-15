// Shared by scripts/build-player.mjs, the exported build-source.mjs and
// tests/player-bundle-budget.test.ts so all three bundle the same runtime.
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const stubDirectory = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(stubDirectory, "../..");

// The standalone player loads a finished world straight into the "editing"
// phase and never renders the landing Planet; it is read-only and never calls
// the store's generation run(). These modules are only reachable from those
// paths, so the player bundles a small stand-in instead (see each stub).
/** @type {Readonly<Record<string, string>>} */
export const PLAYER_STUBS = {
  "src/components/landing-orb-landmarks": "landing-art.ts",
  "src/lib/landing-orb-geometry": "landing-art.ts",
  "src/lib/campaign-client": "editor-only.ts",
  "src/lib/game-verification-browser": "editor-only.ts",
  "src/lib/authoring-playtest": "editor-only.ts",
};

const stubbedNames = Object.keys(PLAYER_STUBS).map((path) =>
  path.slice(path.lastIndexOf("/") + 1),
);
const stubFilter = new RegExp(
  `(?:^|[\\\\/])(?:${stubbedNames.join("|")})(?:\\.tsx?)?$`,
);

// Resolve by path arithmetic, not by the filesystem: the exported source
// package omits the stubbed originals, so they must not need to exist.
function stubbedSource({ path, resolveDir }) {
  const target = path.startsWith("@/")
    ? resolve(projectRoot, "src", path.slice(2))
    : path.startsWith("./") || path.startsWith("../")
      ? resolve(resolveDir, path)
      : undefined;
  if (!target) return undefined;
  const key = relative(projectRoot, target)
    .split(sep)
    .join("/")
    .replace(/\.tsx?$/, "");
  return Object.hasOwn(PLAYER_STUBS, key) ? key : undefined;
}

/** @type {import("esbuild").Plugin} */
export const playerStubPlugin = {
  name: "orbsie-player-stubs",
  setup(build) {
    build.onResolve({ filter: stubFilter }, (args) => {
      const source = stubbedSource(args);
      return source
        ? { path: resolve(stubDirectory, PLAYER_STUBS[source]) }
        : undefined;
    });
  },
};

/** @type {import("esbuild").BuildOptions} */
export const PLAYER_RUNTIME_BUILD_OPTIONS = {
  entryPoints: ["src/player/main.tsx"],
  bundle: true,
  metafile: true,
  minify: true,
  jsx: "automatic",
  format: "esm",
  define: {
    ORBSIE_SCOPED_PLAYBACK: "true",
    "process.env.NODE_ENV": '"production"',
    ORBSIE_STANDALONE_PLAYER: "true",
    ORBSIE_STANDALONE_WORKER: JSON.stringify("./generated-geometry-worker.js"),
    ORBSIE_STANDALONE_ASSET_WORKER: JSON.stringify(
      "./asset-geometry-worker.js",
    ),
  },
  alias: { "@": "./src" },
  plugins: [playerStubPlugin],
};
