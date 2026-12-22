"""Creates the shapes of Bennu and Eros from the models that their missions measured.

    uv run --with spiceypy==8.4.0 python tools/assets/measured_asteroids.py <sources> --blender <program>

With `--check`, it compares with the files that exist. `<sources>` is a directory with the files that
CREDITS.md lists, under these names:

- `eros.bds`: model of Robert Gaskell from the images of NEAR Shoemaker, 3.1 million triangles;
- `bennu.glb`: model from the laser altimeter of OSIRIS-REx, 17.9 million triangles.

The result has the same grid, meshes and maps as the library (`asteroids.py`), with more detail:
`web/public/belt/<body>.glb`, `<body>-normal.ktx2`, `<body>-horizon.ktx2` and
`web/src/data/measured-asteroids.json`. The axes are those of the body: z is the axis of rotation and
x the prime meridian.
"""

import json
import os
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import asteroid_files as files

FINE = 2048
LEVELS = (256, 128, 64, 32, 16, 8)
# Pixels on each side of the map of normals.
MAP = 1536
# Compression of the normals, see `asteroid_files.encode`: with it, each body needs less than 5 MB.
SAVING = "2.5"
# Positions are multiples of this part of the radius, which compress better.
STEP = 1 / 16384
# Proportions of the ball that the grid covers. Eros is long: with a round one, its ends would have
# large triangles.
BODIES = {"bennu": (1, 1, 1), "eros": (2.4, 1, 0.9)}
OUTPUTS = [
    *(
        f"web/public/belt/{body}{end}"
        for body in BODIES
        for end in (".glb", "-normal.ktx2", "-horizon.ktx2")
    ),
    "web/src/data/measured-asteroids.json",
]


def main():
    parser = files.options("Creates the shapes of Bennu and Eros.")
    parser.add_argument("sources")
    options = parser.parse_args()
    with tempfile.TemporaryDirectory() as folder:
        read_eros(os.path.join(options.sources, "eros.bds"), os.path.join(folder, "eros"))
        read_bennu(os.path.join(options.sources, "bennu.glb"), os.path.join(folder, "bennu"))

        def body(name):
            files.run_blender(options.blender, __file__, folder, name)
            files.encode(folder, f"{name}-normal", [f"normal-{name}.png"], SAVING)
            files.encode(folder, f"{name}-horizon", [f"horizon-{name}-{h}.png" for h in "ab"])

        with ThreadPoolExecutor() as pool:
            list(pool.map(body, BODIES))
        about = {}
        for name in BODIES:
            with open(os.path.join(folder, f"{name}.json")) as file:
                about[name] = json.load(file)
        with open(os.path.join(folder, "measured-asteroids.json"), "w") as file:
            file.write(json.dumps(about, indent=2) + "\n")
        files.publish(folder, OUTPUTS, options.check)


def read_eros(path, output):
    """Reads the first segment of a DSK file, in kilometers."""
    import numpy as np
    import spiceypy

    handle = spiceypy.dasopr(path)
    segment = spiceypy.dlabfs(handle)
    vertices, plates = spiceypy.dskz02(handle, segment)
    points = np.zeros((vertices, 3))
    corners = np.zeros((plates, 3), np.int32)
    step = 100_000
    for start in range(0, vertices, step):
        part = spiceypy.dskv02(handle, segment, start + 1, min(step, vertices - start))
        points[start : start + len(part)] = part
    for start in range(0, plates, step):
        part = spiceypy.dskp02(handle, segment, start + 1, min(step, plates - start))
        corners[start : start + len(part)] = part
    spiceypy.dascls(handle)
    np.savez(output, points=points.astype(np.float32), corners=corners - 1)


def read_bennu(path, output):
    """Reads the only mesh of a binary glTF file, in kilometers."""
    import struct

    import numpy as np

    with open(path, "rb") as file:
        file.seek(12)
        length, _ = struct.unpack("<II", file.read(8))
        about = json.loads(file.read(length))
        start = file.tell() + 8
    (mesh,) = about["meshes"]
    (part,) = mesh["primitives"]

    def values(accessor, kind):
        accessor = about["accessors"][accessor]
        view = about["bufferViews"][accessor["bufferView"]]
        place = start + view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
        return np.fromfile(
            path, kind, accessor["count"] * 3 if kind == "<f4" else accessor["count"], offset=place
        )

    points = values(part["attributes"]["POSITION"], "<f4").reshape(-1, 3)
    corners = values(part["indices"], "<u4").reshape(-1, 3).astype(np.int32)
    np.savez(output, points=points, corners=corners)


def make_body(folder, name):
    """Measures the source with rays towards its center, one for each point of the grid."""
    import asteroid_shapes as shapes
    import bpy
    import numpy as np
    from mathutils import Vector

    for item in list(bpy.data.objects):
        bpy.data.objects.remove(item)
    with np.load(os.path.join(folder, f"{name}.npz")) as file:
        points, corners = file["points"], file["corners"]
    mesh = bpy.data.meshes.new("source")
    mesh.vertices.add(len(points))
    mesh.vertices.foreach_set("co", points.ravel())
    mesh.loops.add(corners.size)
    mesh.loops.foreach_set("vertex_index", corners.ravel())
    mesh.polygons.add(len(corners))
    mesh.polygons.foreach_set("loop_start", np.arange(0, corners.size, 3, dtype=np.int32))
    mesh.update()
    source = bpy.data.objects.new("source", mesh)
    bpy.context.scene.collection.objects.link(source)
    bpy.context.view_layer.update()

    directions = shapes.directions(FINE) * np.asarray(BODIES[name])
    directions = shapes.normalize(directions).reshape(-1, 3)
    far = float(np.linalg.norm(points, axis=1).max()) * 1.1
    found = np.empty_like(directions)
    ray = source.ray_cast
    for k, (x, y, z) in enumerate(directions.tolist()):
        hit, place, _, _ = ray(Vector((x * far, y * far, z * far)), Vector((-x, -y, -z)))
        if not hit:
            raise ValueError(f"{name} is open towards {x}, {y}, {z}")
        found[k] = place
    bpy.data.objects.remove(source)
    bpy.data.meshes.remove(mesh)
    points = found.reshape(FINE + 1, FINE + 1, 3)

    size = np.ptp(points.reshape(-1, 3), axis=0)
    radius = (shapes.volume(points) * 3 / 4 / np.pi) ** (1 / 3)
    points = points / radius
    files.save_maps(folder, name, *shapes.bake(points, MAP, MAP // 64, 256, 256 // 64, 512))
    levels = [np.round(shapes.level(points, n) / STEP) * STEP for n in LEVELS]
    files.add_meshes(name, levels)
    files.export(os.path.join(folder, f"{name}.glb"))
    about = {
        "levels": LEVELS,
        "radiusKm": round(float(radius), 5),
        "sizeKm": [round(float(x), 4) for x in size],
        "reach": round(float(np.linalg.norm(levels[0], axis=-1).max()), 4),
    }
    with open(os.path.join(folder, f"{name}.json"), "w") as file:
        json.dump(about, file)


if __name__ == "__main__":
    if arguments := files.step():
        make_body(*arguments)
    else:
        main()
