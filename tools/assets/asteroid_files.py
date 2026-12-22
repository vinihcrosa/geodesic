"""What the scripts that create asteroids share: running Blender, meshes, maps and comparisons."""

import argparse
import hashlib
import os
import shutil
import struct
import subprocess
import sys
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))

# ------------------------------------------------------------------------------------ outside Blender


def options(description):
    parser = argparse.ArgumentParser(description=description)
    parser.add_argument("--blender", default=os.environ.get("BLENDER", "blender"))
    parser.add_argument("--check", action="store_true", help="compare with the files that exist")
    parser.add_argument("--processes", type=int, default=min(8, os.cpu_count() or 1))
    return parser


def run_blender(program, script, *arguments):
    """Runs a script in Blender without its interface. It reads the arguments with `step`."""
    command = [program, "--background", "--factory-startup", "--python-exit-code", "1"]
    run = subprocess.run(
        [*command, "--python", os.path.abspath(script), "--", *map(str, arguments)],
        env={**os.environ, "OMP_NUM_THREADS": "1", "PYTHONDONTWRITEBYTECODE": "1"},
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    if run.returncode:
        sys.exit(run.stdout)


def step():
    """Arguments of `run_blender`, or nothing outside Blender."""
    return sys.argv[sys.argv.index("--") + 1 :] if "bpy" in sys.modules else None


def publish(folder, outputs, check):
    """Copies the files to their places in the repository, or compares them."""
    different = False
    for output in outputs:
        made, target = os.path.join(folder, os.path.basename(output)), os.path.join(ROOT, output)
        if check:
            same = os.path.exists(target) and digest(made) == digest(target)
            print("same     " if same else "DIFFERENT", output)
            different = different or not same
        else:
            shutil.copyfile(made, target)
            print(f"{os.path.getsize(target) / 1e6:6.2f} MB  {output}")
    if different:
        sys.exit(1)


def digest(path):
    with open(path, "rb") as file:
        return hashlib.sha256(file.read()).hexdigest()


def encode(folder, name, images, saving="0.6"):
    """
    Joins images in a KTX2 file, one in each layer. UASTC keeps the channels independent. A larger
    `saving` gives a smaller file with more noise.
    """
    files = [part for image in images for part in ("-file", os.path.join(folder, image))]
    quality = ["-uastc", "-uastc_level", "2", "-uastc_rdo_l", saving, "-uastc_rdo_m", "-linear"]
    subprocess.run(
        ["basisu", "-tex_type", "2darray", "-mipmap", "-mip_clamp", *quality, *files]
        + ["-output_file", os.path.join(folder, f"{name}.ktx2")],
        check=True,
        stdout=subprocess.DEVNULL,
    )


# ------------------------------------------------------------------------------------- inside Blender


def save_png(path, pixels):
    """Writes values from 0 to 1, `(height, width, 4)`, without the color management of Blender."""
    import numpy as np

    data = (np.clip(pixels, 0, 1) * 255 + 0.5).astype(np.uint8)
    height, width = data.shape[:2]
    rows = np.concatenate([np.zeros((height, 1), np.uint8), data.reshape(height, -1)], 1)

    def chunk(name, content):
        code = zlib.crc32(name + content)
        return struct.pack(">I", len(content)) + name + content + struct.pack(">I", code)

    with open(path, "wb") as file:
        file.write(b"\x89PNG\r\n\x1a\n")
        file.write(chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)))
        file.write(chunk(b"IDAT", zlib.compress(rows.tobytes(), 1)))
        file.write(chunk(b"IEND", b""))


def save_maps(folder, name, normal, horizon):
    """The three images of a shape, from the result of `asteroid_shapes.bake`."""
    save_png(os.path.join(folder, f"normal-{name}.png"), normal)
    save_png(os.path.join(folder, f"horizon-{name}-a.png"), horizon[..., :4])
    save_png(os.path.join(folder, f"horizon-{name}-b.png"), horizon[..., 4:])


def build(name, points):
    """A closed mesh: the points of the border of the square that are the same place are joined."""
    import asteroid_shapes as shapes
    import bmesh
    import bpy
    import numpy as np

    n = points.shape[0] - 1
    index = np.arange((n + 1) ** 2).reshape(n + 1, n + 1)
    first = index.copy()
    for edge in (first[0], first[n], first[:, 0], first[:, n]):
        edge[:] = np.minimum(edge, edge[::-1])
    corner = min(first[0, 0], first[0, n], first[n, 0], first[n, n])
    for j, i in ((0, 0), (0, n), (n, 0), (n, n)):
        first[j, i] = corner
    used, joined = np.unique(first.ravel(), return_inverse=True)
    corners = shapes.triangles(n)
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(points.reshape(-1, 3)[used].tolist(), [], joined.ravel()[corners].tolist())
    place = np.stack([index % (n + 1), index // (n + 1)], -1).reshape(-1, 2) / n
    # Blender counts from the bottom of an image, and glTF from the top.
    place[:, 1] = 1 - place[:, 1]
    layer = mesh.uv_layers.new(name="grid")
    layer.data.foreach_set("uv", place[corners.ravel()].astype(np.float32).ravel())
    mesh.shade_smooth()

    check = bmesh.new()
    check.from_mesh(mesh)
    if not all(edge.is_manifold and edge.is_contiguous for edge in check.edges):
        raise ValueError(f"{name} is not closed")
    if len(check.verts) - len(check.edges) + len(check.faces) != 2:
        raise ValueError(f"{name} has holes or loose parts")
    if min(face.calc_area() for face in check.faces) <= 0:
        raise ValueError(f"{name} has triangles without area")
    size = check.calc_volume(signed=True)
    if abs(size / (4 / 3 * np.pi) - 1) > 1e-3:
        raise ValueError(f"{name} has a volume of {size}: its faces point to the inside")
    check.free()
    return mesh


def add_meshes(name, levels):
    """Adds a mesh for each level of detail, `<name>-<level>`."""
    import bpy

    added = []
    for k, points in enumerate(levels):
        mesh = build(f"{name}-{k}", points)
        added.append(bpy.data.objects.new(mesh.name, mesh))
        bpy.context.scene.collection.objects.link(added[-1])
    return added


def export(path):
    """Writes every mesh of the scene, compressed, with the axes of the simulation."""
    import bpy

    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_materials="NONE",
        export_normals=False,
        export_yup=False,
        export_animations=False,
        export_meshopt_compression_enable=True,
    )
