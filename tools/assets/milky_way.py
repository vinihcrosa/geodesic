"""Converts the Milky Way map of NASA's Deep Star Maps 2020 into the texture of the application.

Source: https://svs.gsfc.nasa.gov/vis/a000000/a004800/a004851/milkyway_2020_8k.exr

    uv run --with numpy==2.5.5,scipy==1.18.1,openexr==3.4.13,pillow==13.0.0 python -I \
        tools/assets/milky_way.py milkyway_2020_8k.exr web/public/textures/milky-way.webp

The source is linear, with the faint stars that the catalog of `stars.py` does not have. They are
mostly noise at this size, so the script smooths them, and removes the uniform glow that would make
the sky gray. The output keeps the cube root of each value relative to WHITE, so that 8 bits are
enough for the dark areas. Shaders calculate the cube to recover linear light.
"""

import sys

import numpy as np
import OpenEXR
from PIL import Image
from scipy.ndimage import gaussian_filter1d, median_filter

WHITE = 0.25
GLOW = 0.0026
WIDTH = 4096

source, output = sys.argv[1:]
with OpenEXR.File(source) as file:
    color = np.asarray(file.channels()["RGB"].pixels, np.float32)
height, width = color.shape[:2]

# Bright points are stars that the catalog already has.
middle = np.stack([median_filter(color[..., k], 7, mode="nearest") for k in range(3)], -1)
light = middle.mean(-1)
color = np.where((color.mean(-1) > 2.2 * light + 0.004)[..., None], middle, color)

# The columns of the map are closer to each other near the poles, so the noise is wider there. Dark
# areas, which have more noise and no detail, are smoother.
def smooth(image, size):
    image = gaussian_filter1d(image, size, axis=0, mode="nearest")
    rows = np.cos((np.arange(height) + 0.5) / height * np.pi - np.pi / 2)
    for y in range(height):
        image[y] = gaussian_filter1d(image[y], min(size / rows[y], width / 8), axis=0, mode="wrap")
    return image

fine, coarse = smooth(color, 1.1), smooth(color, 7)
detail = np.clip((coarse.mean(-1, keepdims=True) - 0.006) / 0.012, 0, 1)
color = coarse + (fine - coarse) * detail

level = color.mean(-1, keepdims=True)
color = color * np.clip(level - GLOW, 0, None) / np.maximum(level, 1e-6)
print("percentiles 1/10/50/90/99/100:", np.percentile(color, [1, 10, 50, 90, 99, 100]).round(5))

step = width // WIDTH
color = color.reshape(height // step, step, WIDTH, step, 3).mean((1, 3))
encoded = np.cbrt(np.clip(color / WHITE, 0, 1)) * 255
# Half a level of noise hides the steps between levels.
encoded += np.random.default_rng(1).uniform(-0.5, 0.5, encoded.shape)
Image.fromarray(np.clip(encoded + 0.5, 0, 255).astype(np.uint8)).save(output, quality=88, method=6)
