"""Converts the Milky Way map of NASA's Deep Star Maps 2020 into the texture of the application.

Source: https://svs.gsfc.nasa.gov/vis/a000000/a004800/a004851/milkyway_2020_4k.exr

    blender --background --factory-startup --python tools/assets/milky_way.py -- \
        milkyway_2020_4k.exr web/public/textures/milky-way.webp

The source is linear. The output keeps the square root of each value, relative to WHITE, so that
8 bits are enough for the dark areas. Shaders square the value to recover linear light.
"""

import sys

import bpy
import numpy as np

WHITE = 0.5

source, output = sys.argv[sys.argv.index("--") + 1 :]

image = bpy.data.images.load(source)
width, height = image.size
pixels = np.empty(width * height * 4, dtype=np.float32)
image.pixels.foreach_get(pixels)
color = pixels.reshape(-1, 4)[:, :3]
print("percentiles 0/10/50/90/99/100:", np.percentile(color, [0, 10, 50, 90, 99, 100]))

encoded = np.ones((width * height, 4), dtype=np.float32)
encoded[:, :3] = np.sqrt(np.clip(color / WHITE, 0.0, 1.0))

result = bpy.data.images.new("milky-way", width, height)
result.colorspace_settings.name = "Non-Color"
result.pixels.foreach_set(encoded.ravel())
result.file_format = "WEBP"
result.save(filepath=output, quality=90)
