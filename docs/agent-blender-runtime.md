# Offline agent Blender jobs

`scripts/run-blender-job.mjs` runs one bounded, typed modeling job through the
existing isolated Blender executor. It is local agent tooling. It does not
download software, call a model, accept Python, or provide a portable Blender
release.

The command requires an input JSON file and a destination directory that does
not already exist:

```sh
node scripts/run-blender-job.mjs /tmp/crystal-job.json /tmp/orbsie-model-output
```

To also save an editable Blender project, use a new output directory.

```sh
node scripts/run-blender-job.mjs --blend /tmp/crystal-job.json /tmp/orbsie-editable-output
```

Example `/tmp/crystal-job.json`:

```json
{
  "version": 1,
  "parts": [
    {
      "id": "crystal",
      "shape": "cone",
      "position": [0, 0.8, 0],
      "scale": [0.8, 1.6, 0.8],
      "color": "#8dd9ff",
      "segments": 16
    }
  ]
}
```

The typed data-only schema is `src/lib/modeling.ts`. It permits bounded
procedural primitives, mesh vertices/faces, extrusions, lathes, and partial
revolves. The raw input file is limited to 512 KiB. The existing executor
performs schema validation, resource isolation, runtime resolution, GLB
validation, and cancellation; this CLI does not duplicate that sandbox.

A partial revolve sweeps a simple, closed radius/height polygon around Y,
from +X toward −Z. Both ends of the sweep are capped. Supply 3 to 128 distinct
`[radius, height]` points in either winding, with the closing edge implicit.
Radii range from 0 to 100 and heights from −100 to 100. A radius of zero
places that vertex on the axis. `sweepDegrees` must be greater than 0 and
less than 360. `segments` divides the sweep into 3 to 64 equal steps and
defaults to 16. The legacy `lathe` continues to rotate an open profile
through a full turn.

Example `/tmp/sector-job.json`:

```json
{
  "version": 1,
  "parts": [
    {
      "id": "annular-sector",
      "shape": "revolve",
      "profile": [
        [1, 2],
        [3, 2],
        [3, 5],
        [1, 5]
      ],
      "sweepDegrees": 90,
      "segments": 32,
      "color": "#c08040"
    }
  ]
}
```

The standard output contains two files.

```text
model.glb
metadata.json
```

With `--blend`, the directory also contains `model.blend`. It preserves each
part as a distinct object, its mesh and material, and modifiers such as bevel
and subdivision. Objects carry the original ID in `orbsie_part_id`. The
runner validates the native artifact and caps it at 16 MiB. The GLB still
carries the baked result.

Each part can set `roughness` and `metalness` from 0 to 1. They default to
0.48 and 0. Parts with the same color and finish share a material. Different
finishes keep separate materials in both the GLB and editable project. For
editable exports, the isolated executor reopens the saved file and checks
the material assignment on each part.

`metadata.json` records the result schema/version, GLB SHA-256, canonical
bounds, materials, object statistics, and Blender version. When present, the
`blend` record carries the native file's name, size, and SHA-256. It contains no
temporary work paths, input paths, secrets, or executable Python. A failed or
cancelled run removes only the output directory created by that invocation.

The executor resolves Blender using the existing `ORBSIE_BLENDER_RUNTIME_DIR`,
`ORBSIE_BLENDER_PATH`, and NumPy settings. The runtime must already be
installed and configured on the host. The disposable bundle contains the
trusted repository Python program and bundled TypeScript executor only; it does
not contain Blender, Node, a repository checkout, or a network client.

The default `standard` profile allows 2 GiB of address space and 4,096
processes and threads per user. A local operator can set
`ORBSIE_BLENDER_RESOURCE_PROFILE=workstation` for 4 GiB and 8,192 processes
and threads. Both profiles apply the runner's CPU, wall time, file, mount,
and network limits. The profile is configured in the runner's environment.

`--help` is available without a Blender runtime:

```sh
node scripts/run-blender-job.mjs --help
```

This is an offline component check and a convenient agent boundary. A real
installed-Blender run demonstrates local artifact production only; it does not
certify a portable release, clean-host compatibility, licensing/source
completeness, or a production modeling service.
