"""Creates the library of asteroid shapes with Blender, without its interface.

    python3 tools/assets/asteroids.py --blender <program>            create the library
    python3 tools/assets/asteroids.py --blender <program> --check    compare with the files

The environment variable BLENDER can replace the option. The library was made with Blender 5.3.0 and
`basisu` 2.50 (https://github.com/BinomialLLC/basis_universal), which must be installed. With the
same versions, the same seeds give the same files.

This script starts Blender several times with itself. Some of the processes create shapes
(`asteroid_shapes.py`) and their maps, and the last one builds and checks the meshes. The result:

- `web/public/belt/shapes.glb`: a mesh for each shape and level of detail, `<shape>-<level>`. The
  texture coordinate of a vertex is its place in the grid that all shapes share;
- `web/public/belt/shapes-normal.ktx2`: a layer for each shape, with the normal in the directions of
  the body and, in the fourth channel, the part of the sky that is visible;
- `web/public/belt/shapes-horizon.ktx2`: two layers for each shape, with the sine of the height of
  the horizon in eight directions;
- `web/src/data/asteroid-shapes.json`: kind and size of each shape;
- `docs/asteroid-shapes.jpg`: the preview sheet.
"""

import json
import os
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import asteroid_files as files

SHAPES = 30
# The seed of a shape is its number, except where that one gave an ugly result.
SEEDS = {28: 118}
# Cells on each side of the grid: the one that the maps come from, and those of the meshes.
FINE = 1024
LEVELS = (128, 64, 32, 16, 8)
OUTPUTS = (
    "web/public/belt/shapes.glb",
    "web/public/belt/shapes-normal.ktx2",
    "web/public/belt/shapes-horizon.ktx2",
    "web/src/data/asteroid-shapes.json",
    "docs/asteroid-shapes.jpg",
)


def main():
    options = files.options("Creates the library of asteroid shapes.").parse_args()
    with tempfile.TemporaryDirectory() as folder:

        def shape(number):
            files.run_blender(options.blender, __file__, "shape", folder, number)

        maps = {
            "shapes-normal": [f"normal-{k}.png" for k in range(SHAPES)],
            "shapes-horizon": [f"horizon-{k}-{h}.png" for k in range(SHAPES) for h in "ab"],
        }
        with ThreadPoolExecutor(options.processes) as pool:
            list(pool.map(shape, range(SHAPES)))
            encoded = [pool.submit(files.encode, folder, name, maps[name]) for name in maps]
            files.run_blender(options.blender, __file__, "library", folder)
            for file in encoded:
                file.result()
        files.publish(folder, OUTPUTS, options.check)


def make_shape(folder, shape):
    import asteroid_shapes as shapes
    import numpy as np

    points = shapes.create(SEEDS.get(shape, shape), FINE)
    files.save_maps(folder, shape, *shapes.bake(points))
    levels = {f"level{k}": shapes.level(points, n) for k, n in enumerate(LEVELS)}
    np.savez(os.path.join(folder, f"shape-{shape}.npz"), **levels)


def make_library(folder):
    import asteroid_shapes as shapes
    import bpy
    import numpy as np

    for item in list(bpy.data.objects):
        bpy.data.objects.remove(item)
    about, objects = [], []
    for shape in range(SHAPES):
        with np.load(os.path.join(folder, f"shape-{shape}.npz")) as file:
            levels = [file[f"level{k}"] for k in range(len(LEVELS))]
        objects += files.add_meshes(shape, levels)
        flat = levels[0].reshape(-1, 3)
        about.append(
            {
                "kind": shapes.kind_of(shape),
                "seed": SEEDS.get(shape, shape),
                "reach": round(float(np.linalg.norm(flat, axis=1).max()), 4),
                "size": [round(float(x), 4) for x in np.ptp(flat, axis=0)],
            }
        )
    files.export(os.path.join(folder, "shapes.glb"))
    made_with = {"blender": bpy.app.version_string, "levels": LEVELS, "shapes": about}
    with open(os.path.join(folder, "asteroid-shapes.json"), "w") as file:
        file.write(json.dumps(made_with, indent=2) + "\n")
    render_sheet(folder, objects)


def render_sheet(folder, objects):
    """The library as it was exported: the most detailed mesh of each shape, with its maps."""
    import bpy
    import numpy as np

    scene = bpy.context.scene
    columns, count = 6, len(LEVELS)
    rows = (SHAPES + columns - 1) // columns + 1
    for shape in range(SHAPES):
        material = bpy.data.materials.new(f"rock-{shape}")
        material.use_nodes = True
        nodes, links = material.node_tree.nodes, material.node_tree.links
        surface = nodes["Principled BSDF"]
        surface.inputs["Roughness"].default_value = 1
        surface.inputs["Specular IOR Level"].default_value = 0
        picture = nodes.new("ShaderNodeTexImage")
        picture.image = bpy.data.images.load(os.path.join(folder, f"normal-{shape}.png"))
        picture.image.colorspace_settings.name = "Non-Color"
        picture.image.alpha_mode = "CHANNEL_PACKED"
        # The square is inside a border of 8 of the 512 pixels.
        place, fit = nodes.new("ShaderNodeUVMap"), nodes.new("ShaderNodeMapping")
        fit.inputs["Location"].default_value = (8 / 512, 8 / 512, 0)
        fit.inputs["Scale"].default_value = (496 / 512, 496 / 512, 1)
        links.new(place.outputs[0], fit.inputs[0])
        links.new(fit.outputs[0], picture.inputs[0])
        normal = nodes.new("ShaderNodeNormalMap")
        normal.space = "OBJECT"
        links.new(picture.outputs["Color"], normal.inputs["Color"])
        links.new(normal.outputs[0], surface.inputs["Normal"])
        shade = nodes.new("ShaderNodeMix")
        shade.data_type = "RGBA"
        shade.inputs["A"].default_value = (0, 0, 0, 1)
        shade.inputs["B"].default_value = (0.3, 0.29, 0.28, 1)
        links.new(picture.outputs["Alpha"], shade.inputs["Factor"])
        links.new(shade.outputs["Result"], surface.inputs["Base Color"])
        for level in range(count):
            item = objects[shape * count + level]
            item.data.materials.append(material)
            last = shape == 11  # Its levels of detail are the last row.
            item.hide_render = level > 0 and not last
            item.rotation_euler = (1.1 + shape, 0.3 * shape, 0.8 * shape)
            item.location = (3.4 * (shape % columns), 0, -3.0 * (shape // columns))
            if last and level > 0:
                item.location = (3.4 * level, 0, -3.0 * (rows - 1))
        if shape == 11:
            copy = objects[shape * count].copy()
            copy.location = (0, 0, -3.0 * (rows - 1))
            scene.collection.objects.link(copy)

    camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = 3.4 * columns
    camera.location = (1.7 * (columns - 1), -20, -1.5 * (rows - 1))
    camera.rotation_euler = (np.pi / 2, 0, 0)
    scene.collection.objects.link(camera)
    scene.camera = camera
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy, sun.data.angle = 6, 0.004
    sun.rotation_euler = (np.radians(55), 0, np.radians(-38))
    scene.collection.objects.link(sun)
    scene.world.color = (0, 0, 0)
    if scene.world.node_tree:
        scene.world.node_tree.nodes["Background"].inputs[1].default_value = 0
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1800
    scene.render.resolution_y = 1800 * 30 * rows // (34 * columns)
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = 85
    # Without these, the file would say who made it, where and when.
    for name in dir(scene.render):
        if name.startswith("use_stamp"):
            setattr(scene.render, name, False)
    scene.render.filepath = os.path.join(folder, "asteroid-shapes.jpg")
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    if arguments := files.step():
        name, where, *numbers = arguments
        make_shape(where, int(numbers[0])) if name == "shape" else make_library(where)
    else:
        main()
