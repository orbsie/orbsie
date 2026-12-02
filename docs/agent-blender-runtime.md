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
procedural primitives, mesh vertices/faces, extrusions, lathes, partial
revolves, lofts, and per-part transform keyframes. The raw input file and
prepared job payload are each limited to 512 KiB. The CLI delegates schema
validation, resource isolation, runtime resolution, GLB validation, and
cancellation to the existing executor.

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

A loft joins corresponding points across 2 to 12 sections and caps both
ends. Each section supplies a simple, counterclockwise polygon with 3 to 24
points in its local XY plane. Close the polygon implicitly and keep the
same point count and matching point order in every section. Supply a
Y-up `position` and optionally an XYZ Euler `rotation` in radians for each
section. The browser loft validator checks that the sections advance
consistently and that the generated mesh forms one closed solid within
±100 meters per axis before any whole-part transform.

### Example loft part

```json
{
  "id": "tapered-duct",
  "shape": "loft",
  "color": "#4a92c5",
  "sections": [
    {
      "position": [0, 0, 0],
      "profile": [
        [-2, -1],
        [2, -1],
        [2, 1],
        [-2, 1]
      ]
    },
    {
      "position": [0.4, 0.3, 3],
      "rotation": [0.15, -0.12, 0.25],
      "profile": [
        [-1, -0.6],
        [1, -0.6],
        [1, 0.6],
        [-1, 0.6]
      ]
    }
  ]
}
```

The Blender project stores the loft as an editable triangle mesh with its
part ID. Section profiles belong to the input job. Change a profile in the
JSON and rerun the job in a new destination to regenerate that part with
the other parts in the job.

## Per-part transform keyframes

Add `keyframes` to any part and run the job with `--blend` to save editable
transform curves on that part's Blender object.

```json
{
  "version": 1,
  "parts": [
    {
      "id": "signal-arm",
      "shape": "box",
      "color": "#ff8844",
      "position": [1, 2, 3],
      "scale": [1, 0.5, 1.5],
      "keyframes": [
        { "frame": 1, "position": [1.5, 2, 3] },
        { "frame": 13, "scale": [1, 2, 1.5] },
        { "frame": 25, "position": [2, 3, -4], "rotation": [0, 6.4, 0] }
      ]
    },
    {
      "id": "pedestal",
      "shape": "box",
      "color": "#3333ff",
      "position": [-3, 0, 1]
    }
  ]
}
```

Frames are integers from 1 through 601. Frame 1 is time zero, and frame 25
is one second at 24 frames per second. List frames in strictly increasing
order. Each frame must provide at least one of `position`, `rotation`, or
`scale`, and each provided value must contain all three components. A part
can supply 1 to 64 keys. A job can supply at most 256 authored keys across
all parts.

Use the same Y-up coordinates as the base transform. Positions are in
meters, rotations are XYZ Euler angles in radians, and scale factors range
from 0.001 to 20. Position and rotation components range from −100 to 100.
Each property with keys interpolates linearly between its own values and
holds its last value. If its first authored key is after frame 1, the
executor adds a frame-1 key from the base part value. Properties without
keys retain their base values. The base defaults are zero position, zero
rotation, and unit scale. The runner converts rotations to Blender's Z-up
Euler basis without discarding full turns.

The saved `.blend` opens at frame 1 and runs through the last authored
frame. Select the part by its ID to edit the keys in Blender's Dope Sheet
or Graph Editor. The runner reopens the file and checks the curve frames,
values, interpolation, and initial pose. The GLB bakes geometry and the
frame-1 pose as a static asset. Its bounds describe that pose.

Animated jobs add an `animation` record to `metadata.json` with the frame
rate, scene range, the GLB snapshot frame, and authored keyframe numbers by
part ID. This record describes the input timeline even when the job is run
without `--blend`. Static jobs keep the existing metadata shape.

## Output files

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
