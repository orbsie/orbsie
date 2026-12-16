/**
 * Page-side helpers for the detail bench. `pageBootstrap` runs as an init
 * script before the app boots: it opts in to the app's look probe
 * (window.__orbsieLookProbe, stripped from the standalone player) and the
 * formation visibility probe, and defines window.__bench.
 *
 * Nothing here changes product code. Camera poses are applied by shadowing
 * the main camera's position.set/lookAt while a bench pose is active, so the
 * app's own per-frame logic (LOD, residency, culling) sees the bench camera.
 */
import { build } from "esbuild";

/** A small three.js subset for bench-only materials (bundled from node_modules). */
export async function benchThreeSource(threeDir) {
  const result = await build({
    stdin: {
      contents: `import { MeshBasicMaterial, Box3, Vector3, Matrix4, WebGLRenderTarget, NearestFilter, LinearSRGBColorSpace, Color } from "three";
window.__benchTHREE = { MeshBasicMaterial, Box3, Vector3, Matrix4, WebGLRenderTarget, NearestFilter, LinearSRGBColorSpace, Color };`,
      resolveDir: threeDir,
      loader: "js",
    },
    bundle: true,
    format: "iife",
    minify: true,
    write: false,
    logLevel: "silent",
  });
  return result.outputFiles[0].text;
}

export function pageBootstrap() {
  window.__orbsieLookProbe = {};
  window.__orbsieFormationVisibilityProbe = {};
  // Game countdowns and keyframed animations read performance.now(). While
  // the bench has scene time frozen, the page sees a virtual time that only
  // advances in bench.step(), so play captures do not depend on load speed.
  const realNow = performance.now.bind(performance);
  const time = (window.__benchTime = { virtual: null, realNow });
  performance.now = () => (time.virtual === null ? realNow() : time.virtual);
  const frames = (window.__benchFrames = { times: new Float64Array(1 << 17), count: 0 });
  const perf = (window.__benchPerf = {
    longTasks: [],
    frameInfo: [],
    gpu: [],
    acc: { calls: 0, triangles: 0, renders: 0 },
  });
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        perf.longTasks.push({ start: entry.startTime, duration: entry.duration });
    }).observe({ type: "longtask", buffered: true });
  } catch {}
  const loop = (time) => {
    if (frames.count < frames.times.length) frames.times[frames.count++] = time;
    if (perf.acc.renders) {
      perf.frameInfo.push({ t: time, calls: perf.acc.calls, triangles: perf.acc.triangles });
      if (perf.frameInfo.length > 4096) perf.frameInfo.splice(0, 2048);
    }
    perf.acc = { calls: 0, triangles: 0, renders: 0 };
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  const SKIP = (child) =>
    child.name === "formation-glow" ||
    child.name.startsWith("formation-selection") ||
    child.name.startsWith("formation-ground");
  const isDrawable = (o) => o.isMesh || o.isPoints || o.isLine || o.isSprite;
  const webgl = () => window.__orbsieLookProbe?.webgl;

  const bench = (window.__bench = {
    pose: null,
    installed: null,
    gpuQuery: null,
    forceShadows: false,

    probeReady() {
      return Boolean(webgl());
    },

    /** Shadow position.set/lookAt on the main camera; wrap gl.render once. */
    install() {
      const { camera, gl } = webgl().three();
      if (bench.installed?.camera === camera) return true;
      const T = window.__benchTHREE;
      const set = Object.getPrototypeOf(camera.position).set;
      const lookAt = Object.getPrototypeOf(Object.getPrototypeOf(camera)).lookAt ?? camera.lookAt;
      const applyPose = () => {
        const pose = bench.pose;
        set.call(camera.position, ...pose.position);
        camera.up.set(0, 1, 0);
        lookAt.call(camera, ...pose.target);
        if (pose.fov && camera.fov !== pose.fov) {
          camera.fov = pose.fov;
          camera.updateProjectionMatrix();
        }
        if (pose.near && camera.near !== pose.near) {
          camera.near = pose.near;
          camera.updateProjectionMatrix();
        }
      };
      camera.position.set = function (...args) {
        if (bench.pose) {
          applyPose();
          return this;
        }
        return set.apply(this, args);
      };
      camera.lookAt = function (...args) {
        if (bench.pose) {
          applyPose();
          return;
        }
        return lookAt.apply(this, args);
      };
      if (!gl.__benchWrapped) {
        const render = gl.render.bind(gl);
        const ext = gl.getContext().getExtension("EXT_disjoint_timer_query_webgl2");
        gl.__benchWrapped = true;
        gl.render = (scene, cam) => {
          const ctx = gl.getContext();
          let query = null;
          if (ext && bench.gpuQuery === "on" && !perf.pendingQuery && gl.getRenderTarget() === null) {
            query = ctx.createQuery();
            ctx.beginQuery(ext.TIME_ELAPSED_EXT, query);
          }
          // While frozen, every frame redraws the shadow map, so a capture
          // never shows a shadow map left over from an earlier camera.
          if (bench.forceShadows) gl.shadowMap.needsUpdate = true;
          render(scene, cam);
          if (query) {
            ctx.endQuery(ext.TIME_ELAPSED_EXT);
            perf.pendingQuery = query;
          } else if (perf.pendingQuery) {
            const q = perf.pendingQuery;
            if (ctx.getQueryParameter(q, ctx.QUERY_RESULT_AVAILABLE)) {
              if (!ctx.getParameter(ext.GPU_DISJOINT_EXT))
                perf.gpu.push(ctx.getQueryParameter(q, ctx.QUERY_RESULT) / 1e6);
              ctx.deleteQuery(q);
              perf.pendingQuery = null;
            }
          }
          perf.acc.calls += gl.info.render.calls;
          perf.acc.triangles += gl.info.render.triangles;
          perf.acc.renders++;
        };
      }
      bench.installed = { camera, T };
      return true;
    },

    setPose(pose) {
      bench.install();
      const { camera, gl } = webgl().three();
      bench.pose = pose;
      if (pose) {
        camera.position.set(0, 0, 0);
        camera.updateMatrixWorld(true);
      }
      gl.shadowMap.needsUpdate = true;
      webgl().three().invalidate();
    },

    /**
     * Shift the projection by dx drawing-buffer pixels (sub-pixel jitter for
     * the flicker metric). The app resets camera.view, so the projection
     * matrix is offset directly and restored with updateProjectionMatrix().
     */
    shiftProjection(dx) {
      const { camera, gl } = webgl().three();
      const size = gl.getDrawingBufferSize(new (webgl().Vector2)());
      camera.updateProjectionMatrix();
      if (dx) {
        camera.projectionMatrix.elements[8] += (2 * dx) / size.x;
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      }
      webgl().three().invalidate();
    },

    async frames(n = 3) {
      for (let i = 0; i < n; i++) {
        webgl()?.three().invalidate();
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      await new Promise((resolve) => requestAnimationFrame(resolve));
    },

    /**
     * Stop scene time at a canonical elapsed time, so clock-driven pulses
     * and paths render identically whatever the load time was.
     */
    freeze(at = 12) {
      const { clock } = webgl().three();
      clock.elapsedTime = at;
      clock.getDelta = () => 0;
      time.virtual ??= realNow();
      bench.forceShadows = true;
      // Editor crystals spin by accumulated frame time; restart them so
      // their pose does not depend on how long the world took to load.
      const roots = bench.roots();
      for (const entity of webgl().project().entities) {
        if (entity.geometry?.kind !== "crystal") continue;
        const root = roots.get(entity.id);
        for (const child of root?.children ?? []) if (child.isMesh || child.isPoints) child.rotation.y = 0;
      }
    },
    thaw() {
      const { clock } = webgl().three();
      delete clock.getDelta;
      time.virtual = null;
      bench.forceShadows = false;
      clock.oldTime = performance.now();
    },
    /** Advance scene time by n frames of dt seconds, one drawn frame each. */
    async step(n, dt = 1 / 60) {
      const { clock } = webgl().three();
      for (let i = 0; i < n; i++) {
        let pending = true;
        clock.getDelta = () => {
          if (!pending) return 0;
          pending = false;
          clock.elapsedTime += dt;
          if (time.virtual !== null) time.virtual += dt * 1000;
          return dt;
        };
        webgl().three().invalidate();
        await new Promise((resolve) => requestAnimationFrame(resolve));
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      clock.getDelta = () => 0;
    },

    /** Programs, textures and geometries in use: changes while anything still loads. */
    resourceSignature() {
      const { gl } = webgl().three();
      return `${gl.info.programs?.length ?? 0}/${gl.info.memory.textures}/${gl.info.memory.geometries}`;
    },

    markCanvas() {
      const { gl } = webgl().three();
      gl.domElement.dataset.benchMain = "1";
      return true;
    },

    /** Entity roots (top-most objects tagged with an entity id). */
    roots() {
      const { scene } = webgl().three();
      const out = new Map();
      scene.traverse((o) => {
        const id = o.userData?.orbsieEntityId;
        if (!id || out.has(id)) return;
        out.set(id, o);
      });
      return out;
    },

    readiness() {
      const probe = webgl();
      const project = probe.project();
      const roots = bench.roots();
      const expected = project.entities.filter((e) => e.geometry || e.geometrySourceId).map((e) => e.id);
      const proxies = new Set();
      probe.three().scene.traverse((o) => {
        if (o.userData?.orbsieFormationProxy) proxies.add(o.userData.orbsieFormationProxy);
      });
      const notReady = [];
      let full = 0;
      for (const id of expected) {
        if (proxies.has(id)) continue;
        const root = roots.get(id);
        if (!root) {
          notReady.push(`${id}:missing`);
          continue;
        }
        let solid = false;
        let shell = false;
        let points = false;
        root.traverse((child) => {
          if (child.name === "formation-glow" && child.visible) shell = true;
          if (!child.visible || SKIP(child)) return;
          if (child.isPoints) points = true;
          else if (child.isMesh) solid = true;
        });
        if (solid && !shell && !points) full++;
        else notReady.push(`${id}:${shell ? "shell" : points ? "points" : "empty"}`);
      }
      return {
        expected: expected.length,
        full,
        proxies: proxies.size,
        notReady,
        settled: probe.three().gl.domElement.dataset.navigationSettled ?? null,
        transition: probe.transition?.snapshot
          ? { settled: probe.transition.snapshot.settled, progress: probe.transition.snapshot.progress }
          : null,
      };
    },

    /** World AABBs (render-local) and triangle counts per entity root. */
    sceneInfo() {
      const T = window.__benchTHREE;
      const { scene, camera, gl, size } = webgl().three();
      scene.updateMatrixWorld(true);
      const entities = [];
      for (const [id, root] of bench.roots()) {
        const box = new T.Box3();
        let triangles = 0;
        let meshes = 0;
        const looks = [];
        root.traverse((child) => {
          if (!child.isMesh || SKIP(child)) return;
          if (!child.visible) return;
          const geometry = child.geometry;
          if (!geometry?.attributes?.position) return;
          meshes++;
          const materials = Array.isArray(child.material) ? child.material : [child.material];
          looks.push(
            `${geometry.attributes.position.count}:${Object.keys(geometry.attributes).sort().join("+")}|` +
              materials
                .map((m) => `${m?.type}${m?.transparent ? ":t" : ""}${m?.flatShading ? ":flat" : ""}${m?.map ? ":map" : ""}${m?.normalMap ? ":nmap" : ""}${m?.opacity < 1 ? `:o${m.opacity.toFixed(2)}` : ""}${m?.visible === false ? ":hidden" : ""}`)
                .join(","),
          );
          const count = geometry.index ? geometry.index.count : geometry.attributes.position.count;
          const instances = child.isInstancedMesh ? child.count : 1;
          triangles += Math.floor(count / 3) * instances;
          geometry.computeBoundingBox?.();
          if (geometry.boundingBox) box.union(geometry.boundingBox.clone().applyMatrix4(child.matrixWorld));
        });
        let proxy = false;
        root.traverse((child) => {
          if (child.userData?.orbsieFormationProxy) proxy = true;
        });
        entities.push({
          id,
          visible: root.visible,
          proxy,
          meshes,
          triangles,
          looks,
          min: box.isEmpty() ? null : box.min.toArray(),
          max: box.isEmpty() ? null : box.max.toArray(),
        });
      }
      const dir = camera.getWorldDirection(new T.Vector3());
      const buffer = gl.getDrawingBufferSize(new (webgl().Vector2)());
      // Residency proxies are drawn apart from entity roots, so count them
      // scene-wide (read-only; captures and labels are unchanged).
      const proxyIds = new Set();
      scene.traverse((o) => {
        if (o.userData?.orbsieFormationProxy) proxyIds.add(o.userData.orbsieFormationProxy);
      });
      return {
        entities,
        proxies: proxyIds.size,
        camera: {
          position: camera.position.toArray(),
          direction: dir.toArray(),
          fov: camera.fov,
          near: camera.near,
          far: camera.far,
          aspect: camera.aspect,
        },
        css: { width: size.width, height: size.height },
        buffer: { width: buffer.x, height: buffer.y },
        pixelRatio: gl.getPixelRatio(),
        shadowMapSize: webgl().key()?.shadow?.mapSize?.x ?? null,
        info: {
          programs: gl.info.programs?.length ?? null,
          geometries: gl.info.memory.geometries,
          textures: gl.info.memory.textures,
        },
        heap: performance.memory?.usedJSHeapSize ?? null,
        lights: bench.lightState(),
      };
    },

    /** Shadow-casting lights (position, target, shadow frustum), rounded. */
    lightState() {
      const { scene } = webgl().three();
      const r = (v) => Math.round(v * 1000) / 1000;
      const out = [];
      scene.traverse((o) => {
        if (!o.isLight || !o.castShadow) return;
        const c = o.shadow?.camera;
        out.push({
          type: o.type,
          position: o.getWorldPosition(new window.__benchTHREE.Vector3()).toArray().map(r),
          target: o.target ? o.target.getWorldPosition(new window.__benchTHREE.Vector3()).toArray().map(r) : null,
          frustum: c ? [c.left, c.right, c.top, c.bottom, c.near, c.far].map((v) => (v === undefined ? null : r(v))) : null,
          bias: o.shadow ? [r(o.shadow.bias * 1e5) / 1e5, r(o.shadow.normalBias)] : null,
        });
      });
      return out;
    },

    /** Camera matrices for projecting in Node (render-local world -> NDC). */
    cameraMatrices() {
      const { camera } = webgl().three();
      camera.updateMatrixWorld(true);
      return {
        projection: camera.projectionMatrix.toArray(),
        view: camera.matrixWorldInverse.toArray(),
        world: camera.matrixWorld.toArray(),
        position: camera.position.toArray(),
      };
    },

    /**
     * ID pass: every entity's meshes in a flat label colour (1..250 in red),
     * other scene meshes as 255 so they still occlude. Returns a top-row-
     * first label map (base64) at drawing-buffer size and the id order.
     */
    idPass() {
      const T = window.__benchTHREE;
      const probe = webgl();
      const { scene, camera, gl } = probe.three();
      const buffer = gl.getDrawingBufferSize(new probe.Vector2());
      const target = (bench.idTarget ??= new T.WebGLRenderTarget(buffer.x, buffer.y, {
        minFilter: T.NearestFilter,
        magFilter: T.NearestFilter,
        depthBuffer: true,
      }));
      if (target.width !== buffer.x || target.height !== buffer.y) target.setSize(buffer.x, buffer.y);
      const roots = bench.roots();
      const ids = [...roots.keys()];
      const labelOf = new Map(ids.map((id, i) => [id, i + 1]));
      const materials = new Map();
      const material = (label, side) => {
        const key = `${label}:${side}`;
        let m = materials.get(key);
        if (!m) {
          m = new T.MeshBasicMaterial({ side });
          m.color.setRGB(label / 255, 0, 0, T.LinearSRGBColorSpace);
          m.toneMapped = false;
          m.fog = false;
          materials.set(key, m);
        }
        return m;
      };
      const restore = [];
      const entityOf = (o) => {
        for (let p = o; p; p = p.parent) if (p.userData?.orbsieEntityId) return p.userData.orbsieEntityId;
        return null;
      };
      scene.traverse((o) => {
        if (!isDrawable(o)) return;
        const id = entityOf(o);
        if (o.isPoints || o.isLine || o.isSprite || SKIP(o) || (o.isInstancedMesh && !id)) {
          restore.push([o, "visible", o.visible]);
          o.visible = false;
          return;
        }
        const label = id ? labelOf.get(id) ?? 255 : 255;
        const original = o.material;
        const side = Array.isArray(original) ? original[0]?.side ?? 0 : original?.side ?? 0;
        const anyVisible = Array.isArray(original) ? original.some((m) => m?.visible) : original?.visible !== false;
        // Entity meshes with hidden materials are drawn by a catalog batch
        // (catalog-static-batch.tsx); label them. Other hidden meshes stay hidden.
        if (!id && !anyVisible) return;
        restore.push([o, "material", original]);
        o.material = Array.isArray(original) ? original.map(() => material(label, side)) : material(label, side);
      });
      const background = scene.background;
      const fog = scene.fog;
      const environment = scene.environment;
      const previousTarget = gl.getRenderTarget();
      const clearAlpha = gl.getClearAlpha();
      const clearColor = gl.getClearColor(new T.Color());
      const shadowAuto = gl.shadowMap.autoUpdate;
      scene.background = null;
      scene.fog = null;
      gl.shadowMap.autoUpdate = false;
      try {
        gl.setRenderTarget(target);
        gl.setClearColor(0x000000, 0);
        gl.clear(true, true, true);
        gl.render(scene, camera);
        const pixels = new Uint8Array(buffer.x * buffer.y * 4);
        gl.readRenderTargetPixels(target, 0, 0, buffer.x, buffer.y, pixels);
        const labels = new Uint8Array(buffer.x * buffer.y);
        for (let y = 0; y < buffer.y; y++) {
          const row = (buffer.y - 1 - y) * buffer.x;
          for (let x = 0; x < buffer.x; x++) {
            const p = (y * buffer.x + x) * 4;
            labels[row + x] = pixels[p + 3] ? pixels[p] : 0;
          }
        }
        let binary = "";
        for (let i = 0; i < labels.length; i += 0x8000)
          binary += String.fromCharCode(...labels.subarray(i, i + 0x8000));
        return { width: buffer.x, height: buffer.y, ids, data: btoa(binary) };
      } finally {
        gl.setRenderTarget(previousTarget);
        gl.setClearColor(clearColor, clearAlpha);
        gl.shadowMap.autoUpdate = shadowAuto;
        scene.background = background;
        scene.fog = fog;
        scene.environment = environment;
        for (let i = restore.length - 1; i >= 0; i--) {
          const [o, key, value] = restore[i];
          o[key] = value;
        }
      }
    },

    /** Top-level non-entity objects with meshes: uuid -> world AABB. */
    looseObjects() {
      const T = window.__benchTHREE;
      const { scene } = webgl().three();
      scene.updateMatrixWorld(true);
      const out = {};
      const visit = (o, depth) => {
        if (o.userData?.orbsieEntityId) return;
        let has = false;
        const box = new T.Box3();
        o.traverse((child) => {
          if (child.userData?.orbsieEntityId) return;
          if (!child.isMesh || !child.visible || SKIP(child) || child.isInstancedMesh) return;
          child.geometry?.computeBoundingBox?.();
          if (!child.geometry?.boundingBox) return;
          box.union(child.geometry.boundingBox.clone().applyMatrix4(child.matrixWorld));
          has = true;
        });
        if (has && !box.isEmpty()) {
          const size = box.getSize(new T.Vector3());
          if (size.length() < 6)
            out[o.uuid] = { depth, min: box.min.toArray(), max: box.max.toArray(), position: o.getWorldPosition(new T.Vector3()).toArray() };
        }
        if (depth < 6) for (const child of o.children) visit(child, depth + 1);
      };
      for (const child of scene.children) visit(child, 1);
      return out;
    },
  });
}
