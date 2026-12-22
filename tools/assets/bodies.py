"""Creates the textures of the planets and moons from public maps.

    uv run --with numpy==2.5.5,pillow==13.0.0,tifffile==2026.12.12,imagecodecs==2026.11.11 \\
        python -I tools/assets/bodies.py <sources> web/public/textures/bodies [body...]

`<sources>` is a directory with the files that CREDITS.md lists, under the names given there. The encoder
is `basisu`, version 2.50 (https://github.com/BinomialLLC/basis_universal), which must be installed.

Every output is an equirectangular map with the north up and the prime meridian in the center:

- `<body>.ktx2` and `<body>-far.ktx2`: color, in the full size and with 1024 x 512 pixels;
- `saturn-rings.bin`: see `rings`;
- `<body>-normal.ktx2`: slope of the ground towards the east (red) and the north (green).

Color is ETC1S, which is several times smaller. Slopes are UASTC, because their channels are
independent.
"""

import os
import subprocess
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import tifffile
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
FAR = 1024


# ------------------------------------------------------------------------------------------- files
def read(path, width):
    """Loads an image with the given width, as values from 0 to 1 with three channels."""
    if path.endswith((".tif", ".tiff")):
        try:
            data = tifffile.memmap(path, mode="r")
        except ValueError:
            data = tifffile.imread(path)
        if data.ndim == 3 and data.shape[0] in (3, 4):
            data = np.moveaxis(data, 0, -1)
        step = max(1, data.shape[1] // (2 * width))
        data = np.asarray(data[::step, ::step]).astype(np.float32)
        data /= 255.0 if data.max() < 256 else 65535.0
        if data.ndim == 2:
            data = np.repeat(data[..., None], 3, axis=2)
        return resize(data[..., :3], width)
    image = Image.open(path)
    image.draft("RGB", (width, width // 2))
    return np.asarray(
        image.convert("RGB").resize((width, width // 2), Image.LANCZOS), np.float32
    ) / 255.0


def resize(data, width):
    size = (width, width // 2)
    if data.shape[1::-1] == size:
        return data
    planes = data if data.ndim == 3 else data[..., None]
    out = [
        np.asarray(Image.fromarray(planes[..., k]).resize(size, Image.LANCZOS))
        for k in range(planes.shape[2])
    ]
    return np.stack(out, -1) if data.ndim == 3 else out[0]


def save(name, data, output, *options):
    """Encodes values from 0 to 1 as a KTX2 file with smaller versions."""
    pixels = (np.clip(data, 0, 1) * 255 + 0.5).astype(np.uint8)
    with tempfile.TemporaryDirectory() as folder:
        png = os.path.join(folder, "image.png")
        Image.fromarray(pixels).save(png, compress_level=1)
        file = os.path.join(output, f"{name}.ktx2")
        subprocess.run(
            ["basisu", png, "-mipmap", "-output_file", file, *options],
            check=True,
            stdout=subprocess.DEVNULL,
        )
    return f"{name} {data.shape[1]} x {data.shape[0]}, {os.path.getsize(file) / 1e6:.2f} MB"


# ------------------------------------------------------------------------------------------- color
def gray(color):
    return color @ np.array([0.2126, 0.7152, 0.0722], np.float32)


def saturate(color, amount):
    g = gray(color)[..., None]
    return g + (color - g) * amount


def ramp(value, *stops):
    """Colors for the brightness of a gray map. Each stop is a position and a color."""
    where = [p for p, _ in stops]
    return np.stack(
        [np.interp(value, where, [c[k] for _, c in stops]) for k in range(3)], -1
    ).astype(np.float32)


def levels(color, low, high, gamma=1.0):
    return np.clip((color - low) / (high - low), 0, 1) ** gamma


def center(data):
    """Moves the prime meridian from the left edge to the center."""
    # The outer columns of several sources are dark. A few pixels are interpolated across the edge.
    n, data = 3, data.copy()
    for i in range(-n, n):
        k = (i + n + 1) / (2 * n + 1)
        data[:, i] = data[:, -n - 1] * (1 - k) + data[:, n] * k
    return np.roll(data, data.shape[1] // 2, axis=1)


def blur(data, radius):
    """Mean over a square, with the left and right edges connected."""
    for axis in (0, 1):
        pad = [(0, 0)] * data.ndim
        pad[axis] = (radius + 1, radius)
        padded = np.pad(data, pad, mode="wrap" if axis == 1 else "edge")
        total = np.cumsum(padded, axis=axis, dtype=np.float64)
        n = data.shape[axis]
        first = np.take(total, range(0, n), axis=axis)
        last = np.take(total, range(2 * radius + 1, 2 * radius + 1 + n), axis=axis)
        data = ((last - first) / (2 * radius + 1)).astype(np.float32)
    return data


def fill(color, known):
    """
    Completes the parts that no spacecraft has photographed. The color comes from the closest known
    areas and the small details from the opposite latitude, so these parts are invented.
    """
    known = known.astype(np.float32)
    known = np.clip((blur(known, 6) - 0.75) * 4, 0, 1)  # The edges of the photographs are dark.
    layers = []
    c, w = color * known[..., None], known
    while c.shape[0] > 1:
        layers.append((c, w))
        h, l = c.shape[0] // 2 * 2, c.shape[1] // 2 * 2
        c = c[:h, :l].reshape(h // 2, 2, l // 2, 2, 3).sum((1, 3))
        w = w[:h, :l].reshape(h // 2, 2, l // 2, 2).sum((1, 3))
        scale = np.maximum(w, 1)
        c, w = c / scale[..., None], w / scale
    smooth = c / np.maximum(w, 1e-3)[..., None]
    for c, w in reversed(layers):
        h, l = w.shape
        up = np.stack(
            [
                np.asarray(Image.fromarray(smooth[..., k].astype(np.float32)).resize((l, h), Image.BICUBIC))
                for k in range(3)
            ],
            -1,
        )
        smooth = c + up * (1 - np.minimum(w, 1))[..., None]
    smooth = blur(smooth.astype(np.float32), 8)
    radius = color.shape[1] // 100
    details = (color - blur(color, radius)) * blur(known, 4)[..., None]
    details = np.clip(details, -0.12, 0.12)
    mirrored = np.roll(details[::-1], color.shape[1] // 3, axis=1)
    k = known[..., None]
    return color * k + (smooth + mirrored * 0.8) * (1 - k)


# ------------------------------------------------------------------------------------------ relief
def slopes(height, radius, strength):
    """Slopes of the ground from heights in kilometers, `strength` times the real ones."""
    h, w = height.shape
    latitude = (0.5 - (np.arange(h) + 0.5) / h) * np.pi
    north = np.pi / h * radius
    east = 2 * np.pi / w * radius * np.maximum(np.cos(latitude), 0.02)[:, None]
    dx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) / (2 * east)
    padded = np.pad(height, ((1, 1), (0, 0)), mode="edge")
    dy = (padded[:-2] - padded[2:]) / (2 * north)
    n = np.stack([-dx * strength, -dy * strength, np.ones_like(dx)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    n[..., 2] = 0  # Shaders recover it from the other two.
    return (n * 0.5 + 0.5).astype(np.float32)


def waves(seed, width):
    """Irregular brightness without a direction: sums of waves in space, so the poles are normal."""
    random = np.random.default_rng(seed)
    h = width // 2
    lat = (0.5 - (np.arange(h) + 0.5) / h) * np.pi
    lon = (np.arange(width) + 0.5) / width * 2 * np.pi
    x, y = np.cos(lat)[:, None] * np.cos(lon), np.cos(lat)[:, None] * np.sin(lon)
    z = np.repeat(np.sin(lat)[:, None], width, 1)
    total = np.zeros((h, width), np.float32)
    for frequency in (3, 7, 16, 36, 80):
        for _ in range(14):
            d = random.normal(size=3) * frequency
            phase = random.uniform(0, 2 * np.pi)
            total += np.sin(x * d[0] + y * d[1] + z * d[2] + phase) * 0.014
    return total


def craters(seed, width, density):
    """An invented surface with impacts of every size. Returns heights and brightness."""
    random = np.random.default_rng(seed)
    h = width // 2
    lat = (0.5 - (np.arange(h) + 0.5) / h) * np.pi
    lon = (np.arange(width) + 0.5) / width * 2 * np.pi
    x, y = np.cos(lat)[:, None] * np.cos(lon), np.cos(lat)[:, None] * np.sin(lon)
    z = np.repeat(np.sin(lat)[:, None], width, 1)
    height = np.zeros((h, width), np.float32)
    bright = np.zeros((h, width), np.float32)
    # Broad hills.
    for _ in range(60):
        d = random.normal(size=3)
        d /= np.linalg.norm(d)
        size = random.uniform(0.2, 0.7)
        height += random.normal() * 0.004 * np.exp(-(1 - (x * d[0] + y * d[1] + z * d[2])) / size**2)
    sizes = np.sort(0.006 * random.uniform(size=density) ** (-1 / 1.7))[::-1]
    for size in np.minimum(sizes, 0.22):
        sin_lat = random.uniform(-1, 1)
        a, b = np.arcsin(sin_lat), random.uniform(0, 2 * np.pi)
        reach = size * 3.2
        rows = np.flatnonzero(np.abs(lat - a) < reach)
        r0, r1 = rows[0], rows[-1] + 1
        c = np.array([np.cos(a) * np.cos(b), np.cos(a) * np.sin(b), sin_lat])
        dot = x[r0:r1] * c[0] + y[r0:r1] * c[1] + z[r0:r1] * c[2]
        t = np.arccos(np.clip(dot, -1, 1)) / size
        depth = 0.12 * size * (0.02 / max(size, 0.02)) ** 0.35
        bowl = np.where(t < 1, t**2 - 1, 0) * depth
        rim = 0.35 * depth * np.exp(-(((t - 1.0) / 0.22) ** 2))
        height[r0:r1] += bowl + rim
        if random.uniform() < 0.12:
            bright[r0:r1] += np.exp(-((t / 1.7) ** 2)) * random.uniform(0.1, 0.5)
    return height, bright


# ------------------------------------------------------------------------------------------ bodies
def mercury(s):
    c = gray(read(s + "sss_mercury.jpg", 8192))
    return ramp(levels(c, 0.12, 0.88), (0, (0.17, 0.155, 0.14)), (0.5, (0.5, 0.465, 0.43)), (1, (0.93, 0.89, 0.85)))


def venus(s):
    # In visible light the clouds are almost uniform. The source comes from ultraviolet images.
    c = read(s + "sss_venus.jpg", 4096)
    g = gray(c)
    v = np.clip(0.5 + (g - g.mean()) * 1.5, 0, 1)
    return ramp(v, (0, (0.78, 0.67, 0.49)), (0.5, (0.9, 0.82, 0.66)), (1, (0.98, 0.94, 0.84)))


def moon(s):
    c = read(s + "moon_color.tif", 8192)
    # The source exaggerates the differences of color between the plains.
    c = saturate(c, 0.16)
    return levels(c, 0.02, 1.0, 1.35) * np.array([1.0, 0.98, 0.95], np.float32) * 0.92


def earth(s):
    # Blue Marble of December, with its ice and snow. The sea floor only shows a little.
    land = read(s + "bmng_dec.jpg", 8192)
    sea = read(s + "bmng_bathy_jul.jpg", 8192)
    water = np.clip((land[..., 2] - land[..., 0]) * 70 - 0.4, 0, 1) * (gray(land) < 0.16)
    water = np.clip(blur(water.astype(np.float32), 1), 0, 1)[..., None]
    sea = sea * np.array([0.3, 0.52, 0.72], np.float32)
    ground = levels(saturate(land, 1.06), 0.0, 0.94, 0.88)
    # The source is almost black there. Clear and deep water still returns some blue light.
    deep = np.array([0.06, 0.115, 0.185], np.float32) + 0.6 * (0.45 * land + 0.55 * sea)
    return ground * (1 - water) + deep * water


def clouds(s):
    c = gray(read(s + "sss_clouds.jpg", 8192))
    # The rows next to the poles have errors. They become the mean of their latitude.
    latitude = np.abs(np.linspace(-90, 90, c.shape[0]))[:, None]
    mean = np.median(c, axis=1)[:, None]
    polar = np.clip((latitude - 84) / 4, 0, 1)
    return np.repeat((c * (1 - polar) + mean * polar)[..., None], 3, axis=2)


def lights(s):
    # The map also has land and ice in blue under the light of the Moon. Cities are yellow.
    c = read(s + "blackmarble.jpg", 8192)
    city = np.clip((c[..., 0] - 0.62 * c[..., 2] - 0.035) * 0.98, 0, 1)
    return np.repeat(city[..., None], 3, axis=2)


def mars(s):
    c = read(s + "sss_mars.jpg", 8192)
    g = gray(c)
    red = c[..., 0]
    tone = 0.55 * g + 0.45 * red * 0.75
    color = ramp(
        levels(tone, 0.1, 0.72),
        (0, (0.2, 0.135, 0.1)),
        (0.35, (0.45, 0.3, 0.21)),
        (0.65, (0.71, 0.49, 0.33)),
        (0.9, (0.85, 0.66, 0.48)),
        (1, (0.9, 0.72, 0.54)),
    )
    # The polar ice is the only part without color.
    ice = np.clip((c.min(-1) - 0.45) * 3, 0, 1)[..., None]
    return color * (1 - ice) + np.array([0.95, 0.93, 0.9], np.float32) * ice


def jupiter(s):
    c = read(s + "sss_jupiter.jpg", 4096)
    # The poles of the source are green, unlike in the pictures of Juno.
    latitude = np.abs(np.linspace(-90, 90, c.shape[0]))[:, None, None]
    polar = np.clip((latitude - 35) / 25, 0, 1)
    neutral = gray(c)[..., None] * np.array([1.06, 0.99, 0.9], np.float32)
    c = c * (1 - 0.8 * polar) + neutral * 0.8 * polar
    c = saturate(c, 0.9) * np.array([1.03, 0.985, 0.93], np.float32)
    return levels(c, 0.1, 0.98, 1.08)


def saturn(s):
    c = read(s + "sss_saturn.jpg", 4096)
    g = gray(c)[..., None]
    gold = g * np.array([1.06, 0.99, 0.8], np.float32)
    return levels(0.45 * c + 0.55 * gold, 0.08, 1.0, 1.05)


def uranus(s):
    c = read(s + "sss_uranus.jpg", 2048)
    return 0.6 * c + 0.4 * np.array([0.74, 0.88, 0.9], np.float32)


def neptune(s):
    # Paler than the usual pictures, whose contrast was increased: Irwin et al., MNRAS 527 (2024).
    g = gray(read(s + "sss_neptune.jpg", 2048))
    return ramp(levels(g, 0.17, 0.62), (0, (0.3, 0.47, 0.72)), (0.6, (0.43, 0.63, 0.85)), (1, (0.85, 0.92, 0.97)))


def pluto(s):
    c = center(read(s + "pluto.tif", 8192))
    c = fill(c, c[..., 0] > 0.01)
    return ramp(
        levels(gray(c), 0.08, 0.92),
        (0, (0.2, 0.1, 0.07)),
        (0.3, (0.45, 0.29, 0.2)),
        (0.6, (0.74, 0.6, 0.47)),
        (1, (0.97, 0.93, 0.86)),
    )


def charon(s):
    c = read(s + "charon.tif", 4096)
    c = fill(c, c[..., 0] > 0.01)
    color = ramp(levels(gray(c), 0.05, 0.95), (0, (0.17, 0.165, 0.16)), (1, (0.82, 0.81, 0.8)))
    latitude = np.linspace(90, -90, color.shape[0])[:, None, None]
    red = np.clip((latitude - 58) / 22, 0, 1) * 0.75
    return color * (1 - red) + color * red * np.array([1.12, 0.78, 0.6], np.float32)


def io(s):
    c = saturate(read(s + "io.tif", 4096), 0.85) * np.array([1.1, 0.99, 0.82], np.float32)
    return levels(c, 0.02, 0.9, 0.85)


def europa(s):
    c = center(read(s + "europa.tif", 8192))
    c = fill(c, c[..., 0] > 0.02)
    return ramp(
        levels(gray(c), 0.18, 0.85),
        (0, (0.35, 0.23, 0.16)),
        (0.45, (0.68, 0.56, 0.44)),
        (0.75, (0.86, 0.81, 0.73)),
        (1, (0.97, 0.96, 0.94)),
    )


def ganymede(s):
    c = center(read(s + "ganymede.tif", 4096))
    c = saturate(fill(c, c.max(-1) > 0.03), 0.6) * np.array([1.05, 0.98, 0.9], np.float32)
    return levels(c, 0.03, 0.8, 0.95)


def callisto(s):
    c = center(read(s + "callisto.tif", 4096))
    c = fill(c, c[..., 0] > 0.01)
    return ramp(levels(gray(c), 0.03, 0.75, 0.8), (0, (0.13, 0.11, 0.09)), (0.5, (0.44, 0.38, 0.32)), (1, (0.92, 0.88, 0.82)))


def titan(s):
    # Seen from space, the haze hides almost all of the surface.
    c = gray(center(read(s + "titan.tif", 2048)))
    return ramp(0.5 + (blur(c, 3) - c.mean()) * 0.35, (0, (0.62, 0.38, 0.13)), (0.5, (0.83, 0.58, 0.26)), (1, (0.95, 0.76, 0.44)))


def triton(s):
    c = read(s + "triton.tif", 4096)
    c = saturate(fill(c, c.max(-1) > 0.03), 0.12)
    # The source has areas without details, where Voyager 2 only saw the moon from far away.
    g = gray(c)
    details = g - blur(g, 24)
    known = np.clip((blur(np.abs(details), 40) - 0.012) * 90, 0, 1)
    rough = np.clip(np.roll(details[::-1], c.shape[1] // 3, axis=1), -0.1, 0.1)
    c = c + (rough * (1 - known) + waves(16, c.shape[1]) * 0.35 * (1 - known))[..., None]
    return levels(c, 0.05, 0.9, 0.85) * np.array([1.0, 0.93, 0.88], np.float32)


def cassini(name, white, tint=(1.0, 0.985, 0.955), color=0.14, flatten=0.7):
    """
    The maps of Cassini use infrared, green and ultraviolet light. Little of their color is kept, and
    `flatten` reduces their large areas of shade, which are much weaker in visible light.
    """

    def make(s):
        c = saturate(center(read(s + name + ".tif", 4096)), color)
        broad = blur(blur(gray(c), 260), 260)
        c *= (1 - flatten + flatten * broad.mean() / np.maximum(broad, 0.05))[..., None]
        low, middle, high = np.percentile(gray(c)[::8, ::8], [0.3, 50, 99.8])
        c = levels(c, low * 0.5, high)
        middle = (middle - low * 0.5) / (high - low * 0.5)
        gamma = np.log(0.72) / np.log(middle) if flatten else 0.9
        return c**gamma * np.array(tint, np.float32) * white

    return make


def iapetus(s):
    # Reddish dark material covers the side that looks ahead in the orbit.
    g = gray(cassini("iapetus", 1.0, (1, 1, 1), 0.0, 0.0)(s))
    return ramp(g, (0, (0.05, 0.036, 0.026)), (0.3, (0.24, 0.18, 0.14)), (0.6, (0.62, 0.55, 0.47)), (1, (0.95, 0.91, 0.84)))


def invented(seed, dark, light):
    """The moons of Uranus have no global maps. Their craters are random, and their color is real."""

    def make(_):
        height, bright = craters(seed, 2048, 5000)
        noise = waves(seed, 2048)
        return ramp(np.clip(0.4 + noise + bright + height * 6, 0, 1), (0, dark), (1, light))

    return make


def dem_mars(s):
    data = np.fromfile(s + "mars_dem.img", ">i2").reshape(2880, 5760).astype(np.float32) / 1000
    return resize(center(data), 4096), 3389.5, 6


def dem_moon(s):
    # Heights in half meters, above a reference 10 km below the mean radius.
    data = tifffile.imread(s + "moon_dem.tif").astype(np.float32) * 0.0005
    return resize(data, 4096), 1737.4, 2.2


def dem_mercury(s):
    data = tifffile.memmap(s + "mercury_dem.tif", mode="r")[::2, ::2].astype(np.float32) / 1000
    data[data < -20] = 0
    return blur(resize(center(data), 4096), 1), 2439.4, 2.2


URANIAN = {
    "miranda": (11, (0.33, 0.32, 0.31), (0.8, 0.79, 0.77)),
    "ariel": (12, (0.42, 0.4, 0.38), (0.93, 0.9, 0.86)),
    "umbriel": (13, (0.2, 0.195, 0.19), (0.55, 0.54, 0.52)),
    "titania": (14, (0.32, 0.29, 0.27), (0.82, 0.77, 0.72)),
    "oberon": (15, (0.26, 0.23, 0.21), (0.75, 0.68, 0.62)),
}
COLOR = {
    "mercury": mercury,
    "venus": venus,
    "earth": earth,
    "earth-clouds": clouds,
    "earth-lights": lights,
    "moon": moon,
    "mars": mars,
    "jupiter": jupiter,
    "saturn": saturn,
    "uranus": uranus,
    "neptune": neptune,
    "pluto": pluto,
    "charon": charon,
    "io": io,
    "europa": europa,
    "ganymede": ganymede,
    "callisto": callisto,
    "titan": titan,
    "triton": triton,
    "mimas": cassini("mimas", 0.8),
    "enceladus": cassini("enceladus", 1.0, (0.99, 1.0, 1.0), 0.1, 0.92),
    "tethys": cassini("tethys", 0.9),
    "dione": cassini("dione", 0.86),
    "rhea": cassini("rhea", 0.86),
    "iapetus": iapetus,
    **{name: invented(*values) for name, values in URANIAN.items()},
}
RELIEF = {
    "moon": dem_moon,
    "mars": dem_mars,
    "mercury": dem_mercury,
    **{
        name: lambda _, seed=values[0]: (craters(seed, 2048, 5000)[0], 1.0, 1.6)
        for name, values in URANIAN.items()
    },
}


def rings(source, output):
    """Color and opacity of the rings of Saturn from 74,500 to 137,000 km, as 4096 x 4 bytes."""
    data = np.asarray(Image.open(source + "sss_ring.png").convert("RGBA"), np.float32)[250] / 255
    # The rings start at the pixel 505 of the source, and the A ring ends at 7,930.
    radius = np.linspace(74500, 137000, 4096)
    pixel = np.interp(radius, [74500, 136775, 137500], [505, 7930, 8020])
    bright, opaque = (np.interp(pixel, np.arange(len(data)), v) for v in (gray(data[:, :3]), data[:, 3]))
    # The color of the thin parts of the source is not reliable. Thick rings are more yellow.
    tint = np.stack([np.interp(opaque, [0.2, 0.9], c) for c in ((0.88, 1.0), (0.8, 0.86), (0.7, 0.64))], -1)
    color = np.clip(bright[:, None] / 0.55, 0, 1) * tint * (radius < 136900)[:, None]
    pixels = np.concatenate([color, opaque[:, None]], -1)
    (np.clip(pixels, 0, 1) * 255 + 0.5).astype(np.uint8).tofile(os.path.join(output, "saturn-rings.bin"))


def process(task):
    kind, name, source, output = task
    if kind == "relief":
        height, radius, strength = RELIEF[name](source)
        data = slopes(height, radius, strength)
        return save(f"{name}-normal", data, output, "-uastc", "-uastc_rdo_l", "1.5", "-linear")
    data = COLOR[name](source).astype(np.float32)
    preview = os.environ.get("PREVIEW")
    if preview:
        Image.fromarray((np.clip(resize(data, 1024), 0, 1) * 255).astype(np.uint8)).save(f"{preview}/{name}.png")
        return name
    etc = ("-q", "255", "-comp_level", "2", "-max_endpoints", "16128", "-max_selectors", "16128")
    if data.shape[1] < 8192:
        etc = etc[:4]
    return "\n".join(
        [save(name, data, output, *etc), save(f"{name}-far", resize(data, FAR), output, *etc[:4])]
    )


if __name__ == "__main__":
    source, output, *names = sys.argv[1:]
    os.makedirs(output, exist_ok=True)
    if not names or "rings" in names:
        rings(source + "/", output)
    kinds = os.environ.get("KINDS", "color,relief").split(",")
    tasks = [("relief", n) for n in RELIEF if "relief" in kinds] + [("color", n) for n in COLOR if "color" in kinds]
    tasks = [(kind, n, source + "/", output) for kind, n in tasks if not names or n in names]
    with ProcessPoolExecutor(4) as pool:
        for line in pool.map(process, tasks):
            print(line, flush=True)
