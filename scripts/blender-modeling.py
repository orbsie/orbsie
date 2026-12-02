"""Trusted Orbsie modeling job runner.

This file is repository-owned and copied into the isolated job directory by
blender-modeling.ts. It consumes only the validated data-only job JSON; model
output never supplies Python, imports, paths, or expressions.
"""

import json
import math
import os
import sys
from struct import pack

import bpy
from bpy_extras import anim_utils
from mathutils import Euler, Matrix, Vector


COORDINATE = Matrix(
    (
        (1.0, 0.0, 0.0, 0.0),
        (0.0, 0.0, 1.0, 0.0),
        (0.0, -1.0, 0.0, 0.0),
        (0.0, 0.0, 0.0, 1.0),
    )
)
DEFAULT_ROUGHNESS = 0.48
DEFAULT_METALNESS = 0.0
ROTATION_MODE = "XZY"


def progress(stage, value, message):
    payload = {"stage": stage, "progress": value, "message": message}
    print("ORBSIE_PROGRESS " + json.dumps(payload, separators=(",", ":")), flush=True)


def source_vector(point):
    """Convert an Orbsie Y-up point to Blender's Z-up coordinates."""
    return (float(point[0]), -float(point[2]), float(point[1]))


def source_matrix(part):
    position = Matrix.Translation(Vector(part["position"]))
    rotation = Euler(part["rotation"], "XYZ").to_matrix().to_4x4()
    scale = Matrix.Diagonal((*part["scale"], 1.0))
    return COORDINATE.inverted() @ position @ rotation @ scale @ COORDINATE


def source_from_blender(point):
    """Convert a Blender Z-up world point to Orbsie's Y-up coordinates."""
    return [float(point.x), float(point.z), float(-point.y)]


def source_scale(scale):
    return (float(scale[0]), float(scale[2]), float(scale[1]))


TRANSFORM_CHANNELS = {
    "position": ("location", source_vector),
    "rotation": ("rotation_euler", source_vector),
    "scale": ("scale", source_scale),
}


def transform_keys(part, first_frame):
    for field, (data_path, convert) in TRANSFORM_CHANNELS.items():
        base = convert(part[field])
        keys = [
            (key["frame"], convert(key[field]))
            for key in part["keyframes"]
            if field in key
        ]
        if keys and keys[0][0] != first_frame:
            keys.insert(0, (first_frame, base))
        yield data_path, base, keys


def transform_curves(obj):
    data = obj.animation_data
    if data is None or data.action is None:
        return ()
    if hasattr(anim_utils, "action_get_channelbag_for_slot"):
        bag = anim_utils.action_get_channelbag_for_slot(data.action, data.action_slot)
        return bag.fcurves if bag is not None else ()
    # Blender 4.0 predates slotted actions.
    return data.action.fcurves


def animate_transform(obj, part, first_frame):
    # The basis conversion maps source X, Y, Z to Blender X, Z, -Y.
    # Reorder the Euler axes instead of decomposing each keyed rotation,
    # so rotations accumulate across authored full turns.
    obj.rotation_mode = ROTATION_MODE
    for data_path, base, keys in transform_keys(part, first_frame):
        setattr(obj, data_path, base)
        for frame, value in keys:
            setattr(obj, data_path, value)
            if not obj.keyframe_insert(
                data_path=data_path, frame=frame, group="Transform"
            ):
                raise RuntimeError("Could not insert Blender transform keyframe")
    obj.animation_data.action.name = part["id"] + " Transform"
    for curve in transform_curves(obj):
        curve.extrapolation = "CONSTANT"
        for key in curve.keyframe_points:
            key.interpolation = "LINEAR"
        curve.update()


def snapshot_pose(part, frame):
    keys = part.get("keyframes")
    # The only baked pose is the first frame, where unkeyed channels use base values.
    return {**part, **keys[0]} if keys and keys[0]["frame"] == frame else part


def color_from_hex(value):
    def srgb_to_linear(channel):
        channel /= 255.0
        return channel / 12.92 if channel <= 0.04045 else ((channel + 0.055) / 1.055) ** 2.4

    return tuple(srgb_to_linear(int(value[index : index + 2], 16)) for index in (1, 3, 5))


def material_for(part, cache):
    color = part["color"]
    roughness = part.get("roughness", DEFAULT_ROUGHNESS)
    metalness = part.get("metalness", DEFAULT_METALNESS)
    key = (color.lower(), roughness, metalness)
    if key not in cache:
        name = "orbsie_" + key[0][1:]
        # Blender assigns unique names to additional finishes of the same color.
        if (roughness, metalness) != (DEFAULT_ROUGHNESS, DEFAULT_METALNESS):
            name += "_finish"
        material = bpy.data.materials.new(name)
        rgba = (*color_from_hex(color), 1.0)
        material.diffuse_color = rgba
        material.use_nodes = True
        principled = material.node_tree.nodes.get("Principled BSDF")
        principled.inputs["Base Color"].default_value = rgba
        principled.inputs["Roughness"].default_value = roughness
        principled.inputs["Metallic"].default_value = metalness
        cache[key] = (color, material)
    return cache[key][1]


def mesh_from_source(part, vertices, faces):
    mesh = bpy.data.meshes.new("orbsie_" + part["shape"] + "_" + part["id"])
    mesh.from_pydata([source_vector(point) for point in vertices], [], faces)
    mesh.update()
    obj = bpy.data.objects.new(part["id"], mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    return obj


def partial_revolve(part):
    profile = part["profile"]
    twice_area = sum(
        radius * next_height - next_radius * height
        for (radius, height), (next_radius, next_height) in zip(
            profile, profile[1:] + profile[:1]
        )
    )
    if twice_area < 0:
        profile = profile[::-1]

    vertices = []
    rings = []
    segments = part["segments"]
    sweep = math.radians(part["sweepDegrees"])
    for segment in range(segments + 1):
        angle = sweep * segment / segments
        cosine = math.cos(angle)
        sine = math.sin(angle)
        ring = []
        for index, (radius, height) in enumerate(profile):
            # All angular rings share the same vertex for each pole.
            if radius == 0 and rings:
                ring.append(rings[0][index])
            else:
                ring.append(len(vertices))
                # Match browser Y-up revolve: +X toward -Z.
                vertices.append((radius * cosine, height, -radius * sine))
        rings.append(ring)

    faces = [rings[0], rings[-1][::-1]]
    for start, end in zip(rings, rings[1:]):
        for index in range(len(profile)):
            following = (index + 1) % len(profile)
            # At the axis a quad reduces to a triangle or an omitted edge.
            face = list(
                dict.fromkeys((start[index], end[index], end[following], start[following]))
            )
            if len(face) >= 3:
                faces.append(face)
    obj = mesh_from_source(part, vertices, faces)
    obj.data.calc_loop_triangles()
    if any(triangle.area <= 0 for triangle in obj.data.loop_triangles):
        raise ValueError("Revolve sweep or profile collapses at Blender mesh precision")
    return obj


def mesh_object(part):
    shape = part["shape"]
    segments = part["segments"]
    if shape == "box":
        bpy.ops.mesh.primitive_cube_add(size=2.0)
    elif shape == "sphere":
        bpy.ops.mesh.primitive_uv_sphere_add(
            segments=max(16, segments * 2),
            ring_count=max(8, segments),
            radius=1.0,
        )
    elif shape == "cylinder":
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=segments,
            radius=1.0,
            depth=2.0,
        )
    elif shape == "cone":
        bpy.ops.mesh.primitive_cone_add(
            vertices=segments,
            radius1=1.0,
            radius2=0.0,
            depth=2.0,
        )
    elif shape == "torus":
        bpy.ops.mesh.primitive_torus_add(
            major_segments=segments,
            minor_segments=max(6, min(32, segments // 2)),
            major_radius=1.0,
            minor_radius=0.3,
        )
    elif shape in ("mesh", "loft"):
        faces = [list(face) for face in part["faces"]]
        return mesh_from_source(part, part["vertices"], faces)
    elif shape == "extrude":
        profile = part["profile"]
        depth = part["depth"]
        count = len(profile)
        source_vertices = [
            [point[0], point[1], -depth / 2.0] for point in profile
        ] + [[point[0], point[1], depth / 2.0] for point in profile]
        faces = [list(reversed(range(count))), list(range(count, count * 2))]
        for index in range(count):
            next_index = (index + 1) % count
            faces.append(
                [index, next_index, count + next_index, count + index]
            )
        return mesh_from_source(part, source_vertices, faces)
    elif shape == "lathe":
        profile = part["profile"]
        count = len(profile)
        source_vertices = []
        for segment in range(segments):
            angle = 2.0 * math.pi * segment / segments
            cosine = math.cos(angle)
            sine = math.sin(angle)
            for radius, height in profile:
                source_vertices.append(
                    [radius * cosine, height, radius * sine]
                )
        faces = []
        for segment in range(segments):
            next_segment = (segment + 1) % segments
            for index in range(count - 1):
                faces.append(
                    [
                        segment * count + index,
                        segment * count + index + 1,
                        next_segment * count + index + 1,
                        next_segment * count + index,
                    ]
                )
        if profile[0][0] > 0:
            faces.append([segment * count for segment in range(segments)])
        if profile[-1][0] > 0:
            faces.append(
                list(
                    reversed(
                        [segment * count + count - 1 for segment in range(segments)]
                    )
                )
            )
        return mesh_from_source(part, source_vertices, faces)
    elif shape == "revolve":
        return partial_revolve(part)
    else:
        raise ValueError("Unsupported modeling shape")

    return bpy.context.object


def configure_modifiers(obj, part, *, bake):
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    if part["bevel"] > 0:
        modifier = obj.modifiers.new("orbsie_bevel", "BEVEL")
        modifier.width = part["bevel"]
        modifier.segments = 2
        modifier.limit_method = "ANGLE"
        if bake:
            bpy.ops.object.modifier_apply(modifier=modifier.name)
    if part["subdivision"] > 0:
        modifier = obj.modifiers.new("orbsie_subdivision", "SUBSURF")
        modifier.subdivision_type = "CATMULL_CLARK"
        modifier.levels = part["subdivision"]
        modifier.render_levels = part["subdivision"]
        if bake:
            bpy.ops.object.modifier_apply(modifier=modifier.name)


def bounds_for(objects):
    points = []
    for obj in objects:
        points.extend(
            source_from_blender(obj.matrix_world @ Vector(corner))
            for corner in obj.bound_box
        )
    return {
        "min": [min(point[index] for point in points) for index in range(3)],
        "max": [max(point[index] for point in points) for index in range(3)],
    }


def build_scene(parts, animation, *, bake):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    materials = {}
    objects = []
    if bake:
        progress("modeling", 0.05, "Starting procedural modeling")
    for index, part in enumerate(parts):
        obj = mesh_object(part)
        configure_modifiers(obj, part, bake=bake)
        obj.name = part["id"]
        obj.data.materials.append(material_for(part, materials))
        obj["orbsie_part_id"] = part["id"]
        obj["orbsie_shape"] = part["shape"]
        if not part.get("keyframes"):
            obj.matrix_world = source_matrix(part)
        elif bake:
            obj.matrix_world = source_matrix(snapshot_pose(part, animation["glbFrame"]))
        else:
            animate_transform(obj, part, animation["firstFrame"])
        objects.append(obj)
        if bake:
            progress(
                "modeling",
                0.1 + 0.75 * (index + 1) / len(parts),
                "Built " + part["id"],
            )

    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    if animation and not bake:
        scene = bpy.context.scene
        scene.render.fps = animation["framesPerSecond"]
        scene.render.fps_base = 1.0
        scene.frame_start = animation["firstFrame"]
        scene.frame_end = animation["lastFrame"]
        scene.frame_set(scene.frame_start)
    return objects, materials


def verify_saved_animation(scene, objects, parts, animation):
    first_frame = animation["firstFrame"]
    if (
        scene.frame_start != first_frame
        or scene.frame_current != first_frame
        or scene.frame_end != animation["lastFrame"]
        or scene.render.fps != animation["framesPerSecond"]
        or scene.render.fps_base != 1.0
    ):
        raise RuntimeError("Saved Blender project has an unexpected animation timeline")
    for part in parts:
        obj = objects.get(part["id"])
        if obj is None:
            raise RuntimeError("Saved Blender project is missing an animation job part")
        if not part.get("keyframes"):
            if obj.animation_data is not None:
                raise RuntimeError("Saved Blender project animated a static part")
            continue
        expected_keys = {
            (path, axis): [(frame, pack("f", value[axis])) for frame, value in keys]
            for path, _, keys in transform_keys(part, first_frame)
            if keys
            for axis in range(3)
        }
        curves = transform_curves(obj)
        if obj.rotation_mode != ROTATION_MODE or len(curves) != len(expected_keys):
            raise RuntimeError("Saved Blender project is missing editable transform curves")
        for curve in curves:
            actual = [(key.co.x, pack("f", key.co.y)) for key in curve.keyframe_points]
            if (
                actual != expected_keys.pop((curve.data_path, curve.array_index), None)
                or curve.extrapolation != "CONSTANT"
                or any(key.interpolation != "LINEAR" for key in curve.keyframe_points)
            ):
                raise RuntimeError("Saved Blender project has unexpected transform keys")
        pose = source_matrix(snapshot_pose(part, first_frame))
        if any(
            not math.isclose(actual, expected, rel_tol=1e-5, abs_tol=1e-5)
            for actual_row, expected_row in zip(obj.matrix_world, pose)
            for actual, expected in zip(actual_row, expected_row)
        ):
            raise RuntimeError("Saved Blender project has an unexpected first-frame pose")


def verify_saved_project(path, parts, material_stats, animation):
    # Reopen only the project generated in this job, with script loading disabled.
    opened = bpy.ops.wm.open_mainfile(filepath=path, load_ui=False, use_scripts=False)
    if "FINISHED" not in opened:
        raise RuntimeError("Could not reopen the editable Blender project")
    scene = bpy.context.scene
    objects = {obj.get("orbsie_part_id"): obj for obj in scene.objects}
    if animation:
        verify_saved_animation(scene, objects, parts, animation)
    for part in parts:
        if part["shape"] != "loft":
            continue
        obj = objects.get(part["id"])
        if obj is None or obj.type != "MESH" or obj.get("orbsie_shape") != "loft":
            raise RuntimeError("Saved Blender project is missing an editable loft")
        # The validated loft arrives as Float32 vertices and indexed triangles.
        mesh = obj.data
        if (
            len(mesh.vertices) != len(part["vertices"])
            or len(mesh.polygons) != len(part["faces"])
            or any(
                tuple(vertex.co) != source_vector(point)
                for vertex, point in zip(mesh.vertices, part["vertices"])
            )
            or any(
                list(polygon.vertices) != face
                for polygon, face in zip(mesh.polygons, part["faces"])
            )
        ):
            raise RuntimeError("Saved Blender loft has unexpected mesh topology")
    for stats in material_stats:
        material = bpy.data.materials.get(stats["name"])
        principled = (
            material.node_tree.nodes.get("Principled BSDF")
            if material and material.node_tree
            else None
        )
        if principled is None:
            raise RuntimeError("Saved Blender project is missing a Principled material")
        for socket, field, default in (
            ("Roughness", "roughness", DEFAULT_ROUGHNESS),
            ("Metallic", "metalness", DEFAULT_METALNESS),
        ):
            actual = principled.inputs[socket].default_value
            # Blender stores these socket values as single-precision floats.
            if pack("f", actual) != pack("f", stats.get(field, default)):
                raise RuntimeError("Saved Blender project has an unexpected " + field)
        for part_id in stats["parts"]:
            obj = objects.get(part_id)
            if obj is None or obj.active_material != material:
                raise RuntimeError("Saved Blender project has an unexpected part material")


def main(include_blend):
    with open("/work/job.json", "r", encoding="utf-8") as handle:
        job = json.load(handle)
    if job.get("version") != 1 or not job.get("parts"):
        raise ValueError("Invalid modeling job")

    parts = job["parts"]
    animation = job.get("animation")
    objects, materials = build_scene(parts, animation, bake=True)
    progress("exporting", 0.9, "Exporting validated GLB")
    output_path = os.path.abspath("/work/model.glb")
    bpy.ops.export_scene.gltf(
        filepath=output_path,
        export_format="GLB",
        export_materials="EXPORT",
        export_yup=True,
        use_selection=True,
    )

    material_stats = []
    for (_, roughness, metalness), (color, material) in materials.items():
        stats = {
            "name": material.name,
            "color": color,
            "parts": [
                obj["orbsie_part_id"]
                for obj in objects
                if obj.data.materials[0] == material
            ],
        }
        # Default finishes keep the existing version 1 metadata shape.
        if roughness != DEFAULT_ROUGHNESS:
            stats["roughness"] = roughness
        if metalness != DEFAULT_METALNESS:
            stats["metalness"] = metalness
        material_stats.append(stats)
    object_stats = [
        {
            "id": obj.get("orbsie_part_id"),
            "shape": obj.get("orbsie_shape"),
            "vertices": len(obj.data.vertices),
            "triangles": sum(len(poly.vertices) - 2 for poly in obj.data.polygons),
        }
        for obj in objects
    ]
    bounds = bounds_for(objects)
    if include_blend:
        progress("exporting", 0.95, "Saving editable Blender project")
        # Start a fresh scene from the same inputs and keep the modifier stacks live.
        build_scene(parts, animation, bake=False)
        blend_path = "/work/model.blend"
        saved = bpy.ops.wm.save_as_mainfile(
            filepath=blend_path,
            check_existing=False,
            copy=True,
            compress=False,
        )
        if "FINISHED" not in saved:
            raise RuntimeError("Could not save the editable Blender project")
        progress("exporting", 0.98, "Verifying saved Blender project")
        verify_saved_project(blend_path, parts, material_stats, animation)
    with open("/work/result.json", "w", encoding="utf-8") as handle:
        json.dump(
            {
                "version": 1,
                "blenderVersion": bpy.app.version_string,
                "bounds": bounds,
                "materials": material_stats,
                "objects": object_stats,
                "output": output_path,
            },
            handle,
            indent=2,
            sort_keys=True,
        )
    progress(
        "exporting",
        1.0,
        "Blender exports complete" if include_blend else "GLB export complete",
    )


main(sys.argv[-2:] == ["--", "--blend"])
