"""Prepares the stars of the application, from two sources:

- stars up to magnitude 6.5: the Yale Bright Star Catalogue,
  http://tdc-www.harvard.edu/catalogs/bsc5.dat.gz
- fainter ones: the points of NASA's Deep Star Maps 2020,
  https://svs.gsfc.nasa.gov/vis/a000000/a004800/a004851/starmap_2020_4k.exr

    uv run --with numpy==2.5.5,scipy==1.18.1,openexr==3.4.13 python -I \
        tools/assets/stars.py bsc5.dat.gz starmap_2020_4k.exr web/public/textures/stars.bin

The map is white for every star brighter than magnitude 4.5, so it cannot give their brightness.
The stars that are in both sources calibrate the color of the rest. The light of the faint points is
not proportional to the one of the stars, so it only gives their order, and the magnitude comes
from the number of stars that the sky has up to each one.

The output has the stars from the brightest to the faintest, in the ecliptic frame of the
simulation, as four lists: longitude and latitude (16 bits), magnitude and temperature (8 bits).
`web/src/render/star-catalog.ts` reads it.
"""

import gzip
import sys

import numpy as np
import OpenEXR
from scipy.ndimage import maximum_filter, median_filter
from scipy.spatial import cKDTree

OBLIQUITY = np.radians(23.4392911)
YEARS = 26
COUNT = 65000
# Number of stars of the whole sky that are brighter than each magnitude.
STAR_COUNTS = ((6.5, 9000), (7, 15500), (7.5, 26000), (8, 42000), (8.5, 68000))


def direction(ra, dec):
    ra, dec = np.radians(ra), np.radians(dec)
    return np.stack([np.cos(dec) * np.cos(ra), np.cos(dec) * np.sin(ra), np.sin(dec)], -1)


def catalog(path):
    """Right ascension, declination, magnitude and color B-V of each star, on 1 January 2026."""
    stars = []
    with gzip.open(path, "rt", encoding="latin1") as file:
        for line in file:
            if not line[75:90].strip() or not line[102:107].strip():
                continue  # Objects that are not stars.
            ra = 15 * (float(line[75:77]) + float(line[77:79]) / 60 + float(line[79:83]) / 3600)
            dec = float(line[84:86]) + float(line[86:88]) / 60 + float(line[88:90]) / 3600
            dec *= -1 if line[83] == "-" else 1
            motion = [float(line[a:b].strip() or 0) * YEARS / 3600 for a, b in ((148, 154), (154, 160))]
            ra += motion[0] / np.cos(np.radians(dec))
            stars.append((ra, dec + motion[1], float(line[102:107]), float(line[109:114].strip() or 0.5)))
    return np.array(stars)


def points(path):
    """Right ascension, declination, light and color of each point of the map."""
    with OpenEXR.File(path) as file:
        image = np.asarray(file.channels()["RGB"].pixels, np.float32)
    height, width = image.shape[:2]
    image -= np.stack([median_filter(image[..., k], 9) for k in range(3)], -1)
    light = image.mean(-1)
    peaks = (light == maximum_filter(light, 3)) & (light > 0.015)
    peaks[:4] = peaks[-4:] = False
    y, x = np.nonzero(peaks)
    offset = np.arange(-2, 3)
    window = image[y[:, None, None] + offset[:, None], (x[:, None, None] + offset) % width].clip(0)
    light = window.mean(-1)
    total = light.sum((1, 2))
    x = x + (light * offset).sum((1, 2)) / total
    y = y + (light * offset[:, None]).sum((1, 2)) / total
    # Right ascension grows to the left, with 0 h at the center of the map.
    ra, dec = (0.5 - (x + 0.5) / width) % 1 * 360, (0.5 - (y + 0.5) / height) * 180
    color = window.sum((1, 2))
    # Near the poles a star covers more columns.
    return ra, dec, total * np.cos(np.radians(dec)), np.log(color[:, 2].clip(1e-4) / color[:, 0].clip(1e-4))


bright = catalog(sys.argv[1])
ra, dec, light, color = points(sys.argv[2])

tree = cKDTree(direction(ra, dec))
distance, match = tree.query(direction(bright[:, 0], bright[:, 1]))
same = (np.degrees(distance) < 0.06) & (bright[:, 2] > 5) & (bright[:, 2] < 6.4)
steps = np.arange(-0.2, 1.61, 0.2)
ratios = [np.median(color[match][same & (abs(bright[:, 3] - step) < 0.06)]) for step in steps]
print("blue / red:", np.round(ratios, 2))

# Points that are the stars of the catalog, or their glare.
distance, nearest = cKDTree(direction(bright[:, 0], bright[:, 1])).query(direction(ra, dec))
own = np.degrees(distance) > np.clip(0.5 - 0.08 * bright[nearest, 2], 0.1, 0.5)
rank = len(bright) + np.argsort(np.argsort(-light[own]))
magnitude = np.interp(np.log10(rank), np.log10([number for _, number in STAR_COUNTS]), [m for m, _ in STAR_COUNTS])
faint = np.stack([ra[own], dec[own], magnitude, np.interp(-color, -np.array(ratios), steps)[own]], -1)
stars = np.concatenate([bright, faint])
stars = stars[np.argsort(stars[:, 2], kind="stable")][:COUNT]

x, y, z = direction(stars[:, 0], stars[:, 1]).T
c, s = np.cos(OBLIQUITY), np.sin(OBLIQUITY)
longitude = np.arctan2(y * c + z * s, x) % (2 * np.pi)
latitude = np.arcsin(z * c - y * s)
# Temperature from the difference between blue and visible light: Ballesteros (2012).
blue = np.clip(stars[:, 3], -0.4, 2.0)
temperature = 4600 * (1 / (0.92 * blue + 1.7) + 1 / (0.92 * blue + 0.62))

parts = [
    (np.round(longitude / (2 * np.pi) * 65536) % 65536).astype("<u2"),
    np.round((latitude / np.pi + 0.5) * 65535).astype("<u2"),
    np.clip(np.round((stars[:, 2] + 2) * 24), 0, 255).astype(np.uint8),
    np.clip(np.round(np.log(temperature / 2000) / np.log(20) * 255), 0, 255).astype(np.uint8),
]
with open(sys.argv[3], "wb") as file:
    for part in parts:
        file.write(part.tobytes())
print(len(stars), "stars,", len(bright), "from the catalog, magnitudes", stars[0, 2], "to", stars[-1, 2])
print("stars of each magnitude:", np.histogram(stars[:, 2], np.arange(-2, 10))[0])
