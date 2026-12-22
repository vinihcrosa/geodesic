"""Shapes of asteroids on a grid that is the same for all of them. Only needs numpy.

A shape is an array of points, `(n + 1, n + 1, 3)`. The grid covers a square that is folded into a
closed surface, as in an octahedral map: the center of the square is one pole, its corners are the
other one, and each half of an edge is glued to the other half. Every shape and every level of
detail therefore has the same triangles, and the place in the square is also the coordinate of the
textures.
"""

import numpy as np

# ------------------------------------------------------------------------------------ the folded grid


def directions(n):
    """Unit vector of each point of a grid with n cells on each side."""
    line = np.linspace(-1, 1, n + 1)
    u, v = np.meshgrid(line, line)
    return unfold(u, v)


def unfold(u, v):
    z = 1 - np.abs(u) - np.abs(v)
    back = np.maximum(-z, 0)
    x = u - np.where(u >= 0, back, -back)
    y = v - np.where(v >= 0, back, -back)
    d = np.stack([x, y, z], -1)
    return d / np.linalg.norm(d, axis=-1, keepdims=True)


def fold(d):
    """The opposite of unfold: place in the square, from -1 to 1, of a direction."""
    d = d / np.sum(np.abs(d), axis=-1, keepdims=True)
    u, v = d[..., 0], d[..., 1]
    outside = d[..., 2] < 0
    a = np.where(outside, (1 - np.abs(v)) * np.where(u >= 0, 1.0, -1.0), u)
    b = np.where(outside, (1 - np.abs(u)) * np.where(v >= 0, 1.0, -1.0), v)
    return a, b


def extend(data, k):
    """Adds k points on each side of the grid, which continue on the other half of the edge."""
    left = data[::-1, 1 : k + 1][:, ::-1]
    right = data[::-1, -k - 1 : -1][:, ::-1]
    data = np.concatenate([left, data, right], axis=1)
    top = data[1 : k + 1, ::-1][::-1]
    bottom = data[-k - 1 : -1, ::-1][::-1]
    return np.concatenate([top, data, bottom], axis=0)


def sample(data, u, v):
    """Value of the grid between its points."""
    n = data.shape[0] - 1
    x = np.clip((u + 1) / 2 * n, 0, n)
    y = np.clip((v + 1) / 2 * n, 0, n)
    i, j = np.minimum(x.astype(int), n - 1), np.minimum(y.astype(int), n - 1)
    a, b = (x - i)[..., None], (y - j)[..., None]
    if data.ndim == 2:
        a, b = a[..., 0], b[..., 0]
    top = data[j, i] * (1 - a) + data[j, i + 1] * a
    bottom = data[j + 1, i] * (1 - a) + data[j + 1, i + 1] * a
    return top * (1 - b) + bottom * b


def blur(data, sigma):
    """Mean of the points around each one, with a normal distribution of `sigma` cells."""
    k = max(1, min(int(np.ceil(sigma * 2.6)), data.shape[0] - 2))
    weights = np.exp(-0.5 * (np.arange(-k, k + 1) / sigma) ** 2)
    weights /= weights.sum()
    wide = extend(data, k)
    n = data.shape[0]
    across = sum(w * wide[:, i : i + n] for i, w in enumerate(weights))
    return sum(w * across[i : i + n] for i, w in enumerate(weights))


def normalize(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def normals(points):
    wide = extend(points, 1)
    along = wide[1:-1, 2:] - wide[1:-1, :-2]
    across = wide[2:, 1:-1] - wide[:-2, 1:-1]
    result = np.cross(along, across)
    # In the middle of each side of the square, both neighbors along it are the same point.
    n = points.shape[0] - 1
    around = extend(normalize(result), 1)
    for j, i in ((0, n // 2), (n, n // 2), (n // 2, 0), (n // 2, n)):
        result[j, i] = around[j : j + 3, i : i + 3].sum((0, 1))
    return normalize(result)


def triangles(n):
    """Corners of the triangles, with the outside to their left. No triangle crosses a fold."""
    j, i = np.mgrid[0:n, 0:n]
    a = (j * (n + 1) + i).ravel()
    b, c, d = a + 1, a + n + 1, a + n + 2
    # The diagonal of each cell is parallel to the fold of its quarter.
    same = ((i < n // 2) == (j < n // 2)).ravel()
    first = np.where(same[:, None], np.stack([a, b, c], -1), np.stack([a, b, d], -1))
    second = np.where(same[:, None], np.stack([b, d, c], -1), np.stack([a, d, c], -1))
    return np.concatenate([first, second])


def volume(points):
    a, b, c = (points.reshape(-1, 3)[triangles(points.shape[0] - 1)[:, k]] for k in range(3))
    return np.sum(a * np.cross(b, c)) / 6


def level(points, n):
    """The same shape with n cells on each side, without the details that they cannot show."""
    step = (points.shape[0] - 1) // n
    soft = blur(points, step * 0.42) if step > 1 else points
    coarse = soft[::step, ::step]
    # A coarse shape is inside the real one, and would become smaller when the level changes.
    return coarse * (volume(points) / volume(coarse)) ** (1 / 3)


# ---------------------------------------------------------------------------------------------- noise


class Noise:
    """Smooth random waves in space, about from -1 to 1."""

    SIZE = 32

    def __init__(self, random):
        self.values = random.uniform(-1, 1, (self.SIZE,) * 3).astype(np.float32)

    def __call__(self, p, frequency):
        q = p * frequency + 100.37
        cell = np.floor(q).astype(int)
        t = q - cell
        t = t * t * t * (t * (t * 6 - 15) + 10)
        total = 0
        for corner in range(8):
            o = np.array([corner & 1, corner >> 1 & 1, corner >> 2])
            i = (cell + o) % self.SIZE
            total = total + self.values[i[..., 0], i[..., 1], i[..., 2]] * np.prod(
                np.where(o == 1, t, 1 - t), axis=-1
            )
        return total * 1.6

    def layers(self, p, frequency, count, falloff=0.5):
        return sum(falloff**k * self(p, frequency * 2.03**k) for k in range(count))


# ------------------------------------------------------------------------------------------- features


class Surface:
    """A shape that receives craters, boulders and grooves."""

    BLOCK = 16

    def __init__(self, points, random):
        self.points = points
        self.random = random
        self.noise = Noise(random)
        n = points.shape[0]
        starts = np.arange(0, n, self.BLOCK)
        cells = np.minimum(starts[:, None] + np.arange(self.BLOCK), n - 1)
        rows = np.repeat(cells, len(starts), 0)[:, :, None]
        columns = np.tile(cells, (len(starts), 1))[:, None, :]
        self.blocks = (rows * n + columns).reshape(len(starts) ** 2, -1)
        self.settle()

    def settle(self):
        """Measures again which direction is up, after a large change."""
        soft = blur(self.points, self.points.shape[0] / 90)
        self.up = normals(soft).reshape(-1, 3)
        flat = self.points.reshape(-1, 3)
        inside = flat[self.blocks]
        self.centers = inside.mean(1)
        self.sizes = np.linalg.norm(inside - self.centers[:, None], axis=-1).max(1)
        # A place is as probable as its area.
        edge = self.points.shape[0] - 1
        a = np.zeros(self.points.shape[:2])
        cells = np.linalg.norm(
            np.cross(
                self.points[1:, :-1] - self.points[:-1, :-1],
                self.points[:-1, 1:] - self.points[:-1, :-1],
            ),
            axis=-1,
        )
        a[:edge, :edge] = cells
        self.chance = np.cumsum(a.ravel())

    def places(self, count):
        """Random points of the surface."""
        return np.searchsorted(self.chance, self.random.uniform(0, self.chance[-1], count))

    def near(self, center, reach):
        flat = self.points.reshape(-1, 3)
        close = np.linalg.norm(self.centers - flat[center], axis=-1) < self.sizes + reach
        index = np.unique(self.blocks[close])
        offset = flat[index] - flat[center]
        distance = np.linalg.norm(offset, axis=-1)
        # The other side of a thin body is not part of the crater.
        keep = (distance < reach) & (self.up[index] @ self.up[center] > 0.05)
        return index[keep], offset[keep], distance[keep]

    def raise_by(self, index, height, towards=None):
        flat = self.points.reshape(-1, 3)
        up = self.up[index] if towards is None else towards
        flat[index] += up * height[:, None]

    def crater(self, center, radius, depth, rim=0.2, floor=0.0):
        """
        A bowl with a raised edge. `depth` and `rim` are relative to the radius and to the depth, and
        `floor` is the part of the radius that is flat.
        """
        index, _, distance = self.near(center, 2.6 * radius)
        where = self.points.reshape(-1, 3)[index]
        # Real edges are never exact circles.
        t = distance / radius * (1 + 0.09 * self.noise(where, 1.7 / radius))
        inside = np.clip((t - floor) / (1 - floor), 0, 1)
        bowl = (inside * inside - 1) * (t < 1)
        edge = np.where(t < 1, np.exp(-(((t - 1) / 0.2) ** 2)), np.exp(-(((t - 1) / 0.42) ** 2)))
        height = radius * depth * (bowl + rim * edge * (1 + 0.4 * self.noise(where, 4 / radius)))
        # Where the body curves away, the crater ends instead of folding the surface.
        facing = self.up[index] @ self.up[center]
        height *= np.clip((facing - 0.05) / 0.45, 0, 1)
        # A large crater goes straight down, because the surface around it has other directions.
        share = np.clip(radius / 0.3, 0, 1)
        self.raise_by(
            index, height, normalize(self.up[center] * share + self.up[index] * (1 - share))
        )

    def craters(self, count, largest, smallest, power=1.9, depth=(0.16, 0.46)):
        """Many small ones and few large ones, the large ones first."""
        k = np.linspace(0, 1, count)
        sizes = (largest**-power + k * (smallest**-power - largest**-power)) ** (-1 / power)
        for i, (center, size) in enumerate(zip(self.places(count), sizes)):
            if i in (4, 20, 90):
                self.settle()
            # Old craters are shallow and have no edge.
            fresh = self.random.uniform() ** 1.6
            self.crater(
                center,
                size,
                depth[0] + (depth[1] - depth[0]) * fresh,
                0.06 + 0.2 * fresh,
                0.45 * (1 - fresh) * self.random.uniform(),
            )

    def boulders(self, count, largest, smallest, power=2.4):
        k = np.linspace(0, 1, count)
        sizes = (largest**-power + k * (smallest**-power - largest**-power)) ** (-1 / power)
        for center, size in zip(self.places(count), sizes):
            index, offset, _ = self.near(center, 2.2 * size)
            up = self.up[center]
            side = normalize(np.cross(up, self.random.normal(size=3)))
            x, y = offset @ side / (0.75 + 0.5 * self.random.uniform()), offset @ np.cross(up, side)
            # Flat faces, instead of half a ball.
            turn = self.random.uniform(0, np.pi)
            faces = [
                np.abs(x * np.cos(turn + a) + y * np.sin(turn + a)) * w
                for a, w in ((0, 1.0), (1.1, 0.95), (2.2, 1.05))
            ]
            t = np.maximum.reduce(faces) / size
            height = np.clip((1 - t) * 3.2, 0, 1)
            tilt = 1 + 0.45 * (x * np.cos(3 * turn) + y * np.sin(3 * turn)) / size
            self.raise_by(
                index, size * self.random.uniform(0.35, 0.8) * height * tilt.clip(0.2, 1.7)
            )

    def groove(self, width, depth, axis=None):
        """A long line around a part of the body, like the ones of Eros and Phobos."""
        axis = normalize(self.random.normal(size=3) if axis is None else axis)
        flat = self.points.reshape(-1, 3)
        height = flat @ axis - self.random.uniform(-0.45, 0.45)
        height = height + 0.05 * self.noise(flat, 1.5)
        ahead = normalize(np.cross(axis, self.random.normal(size=3)))
        part = np.clip(normalize(flat) @ ahead * 2.2 + 0.4, 0, 1)
        pits = 0.7 + 0.3 * self.noise(flat, 9)
        index = np.nonzero((np.abs(height) < 3 * width) & (part > 0))[0]
        t = height[index] / width
        self.raise_by(index, depth * -part[index] * pits[index] * np.exp(-t * t))

    def roughness(self, frequency, amplitude, layers=5, falloff=0.52):
        flat = self.points.reshape(-1, 3)
        self.raise_by(
            np.arange(len(flat)), amplitude * self.noise.layers(flat, frequency, layers, falloff)
        )

    def ridges(self, frequency, amplitude):
        """Sharp crests between shallow valleys."""
        flat = self.points.reshape(-1, 3)
        crest = 1 - np.abs(self.noise.layers(flat, frequency, 3))
        self.raise_by(np.arange(len(flat)), amplitude * (np.clip(crest, 0, 1) ** 3 - 0.4))


# --------------------------------------------------------------------------------------------- bodies


def fragment(d, random, faces, sharpness, axes):
    """A piece of a broken body: the inside of some random planes, with rounded edges."""
    k = np.arange(faces) + 0.5
    z = 1 - 2 * k / faces
    turn = np.pi * (1 + 5**0.5) * k + random.uniform(0, 6)
    flat = np.sqrt(1 - z * z)
    planes = np.stack([flat * np.cos(turn), flat * np.sin(turn), z], -1)
    planes = normalize(planes + 0.24 * random.normal(size=planes.shape))
    far = random.uniform(0.86, 1.14, faces)
    d = d / np.asarray(axes)
    length = np.linalg.norm(d, axis=-1, keepdims=True)
    facing = np.maximum((d / length) @ planes.T, 0) / far
    # A ball around the planes cuts the corners that would be long points.
    radius = (np.sum(facing**sharpness, axis=-1) + 1.14**-sharpness) ** (-1 / sharpness)
    return radius / length[..., 0]


def ball(d, center, axes):
    """Distance from the origin to the surface of an ellipsoid that contains it."""
    d, c = d / np.asarray(axes), np.asarray(center) / np.asarray(axes)
    a, b, e = np.sum(d * d, -1), d @ c, c @ c - 1
    return (b + np.sqrt(np.maximum(b * b - a * e, 0))) / a


KINDS = ("round", "angular", "long", "double", "rubble", "hollow")


def kind_of(index):
    """The library has more of the shapes that are common."""
    return (
        ["round"] * 3
        + ["angular"] * 10
        + ["long"] * 7
        + ["double"] * 3
        + ["rubble"] * 4
        + ["hollow"] * 3
    )[index % 30]


def create(seed, n):
    """A shape with the volume of a ball of radius 1. The same seed always gives the same one."""
    random = np.random.default_rng([2026, seed])
    kind = kind_of(seed)
    d = directions(n)
    long = random.uniform(1.15, 1.45)
    axes = (long, random.uniform(0.85, 1.05), random.uniform(0.68, 0.88))
    if kind == "round":
        radius = ball(d, (0, 0, 0), (1.04, 1.0, 0.9 + 0.07 * random.uniform()))
    elif kind == "double":
        first = ball(d, (0.62, 0, 0), (0.95, 0.72, 0.68)) * fragment(d, random, 16, 12, (1, 1, 1))
        second = ball(d, (-0.72, 0.1, 0.03), (0.84, 0.56, 0.54))
        radius = np.logaddexp(first * 9, second * 9) / 9
    elif kind == "long":
        axes = (random.uniform(1.55, 2.05), axes[1] * 0.85, axes[2])
        radius = fragment(d, random, 18, 13, axes)
    elif kind == "rubble":
        # Loose rocks that rotate gather at the equator.
        belt = 1 + 0.1 * np.exp(-((d[..., 2] / 0.28) ** 2))
        radius = fragment(d, random, 26, 16, (1.05, 1.0, 0.86)) * belt
    else:
        radius = fragment(d, random, int(random.integers(13, 21)), random.uniform(11, 18), axes)
    points = d * radius[..., None]
    if kind == "long":
        # Bent, like Eros.
        points[..., 1] += random.uniform(0.03, 0.1) * (points[..., 0] ** 2 - 0.8)
    points *= (4 / 3 * np.pi / volume(points)) ** (1 / 3)

    surface = Surface(points, random)
    if kind == "round":
        surface.roughness(1.4, 0.022, 4)
        surface.settle()
        surface.craters(1100, 0.34, 0.013, 1.8, (0.09, 0.3))
        surface.roughness(9, 0.0035, 4)
    else:
        surface.roughness(1.1, 0.07 if kind == "angular" else 0.05, 3)
        surface.settle()
        if kind == "hollow":
            for size in (0.82, 0.66, 0.5):
                surface.crater(surface.places(1)[0], size, 0.4, 0.08, 0.1)
                surface.settle()
        surface.ridges(1.3, 0.022)
        surface.settle()
        if kind in ("long", "angular"):
            base = random.normal(size=3)
            for _ in range(int(random.integers(3, 9))):
                surface.groove(
                    random.uniform(0.008, 0.016),
                    random.uniform(0.004, 0.011),
                    base + 0.35 * random.normal(size=3),
                )
        if kind == "rubble":
            surface.craters(110, 0.42, 0.03, 1.7, (0.06, 0.2))
            surface.boulders(1700, 0.13, 0.011, 2.3)
        else:
            largest = random.uniform(0.3, 0.48)
            surface.craters(900, largest, 0.013, 1.62)
            surface.boulders(int(random.integers(150, 420)), 0.05, 0.009, 2.6)
        surface.roughness(7, 0.008, 5, 0.55)
    points = surface.points
    # The center of mass is the center of rotation.
    corners = points.reshape(-1, 3)[triangles(n)]
    weight = np.sum(corners[:, 0] * np.cross(corners[:, 1], corners[:, 2]), -1)
    points = points - np.sum(corners.sum(1) * weight[:, None], 0) / weight.sum() / 4
    return points * (4 / 3 * np.pi / volume(points)) ** (1 / 3)


# --------------------------------------------------------------------------------------------- baking


def frame(d):
    """Two directions along the surface of the ball of `directions`. The shader has the same ones."""
    helper = np.where(np.abs(d[..., 2:]) < 0.9, [0.0, 0.0, 1.0], [1.0, 0.0, 0.0])
    first = normalize(np.cross(helper, d))
    return first, np.cross(d, first)


STEPS = np.geomspace(0.02, 2.6, 18)
# Large shadows have a clean edge only with many steps.
HORIZON_STEPS = np.geomspace(0.015, 2.8, 44)


def look_around(points, d, azimuths, steps=STEPS):
    """
    For each direction along the surface, the highest point that can be seen: the sine of its height
    over the plane of `up`, for each of the given functions of the points.
    """
    here = sample(points, *fold(d))
    first, second = frame(d)
    for azimuth in azimuths:
        t = first * np.cos(azimuth) + second * np.sin(azimuth)
        views = []
        for step in steps:
            there = sample(points, *fold(d * np.cos(step) + t * np.sin(step)))
            views.append(normalize(there - here))
        yield views


def occlusion(points, d, normal):
    """Part of the sky that is visible from each point."""
    count, total = 12, 0
    for views in look_around(points, d, np.arange(count) * 2 * np.pi / count):
        highest = np.maximum.reduce([np.sum(v * normal, -1) for v in views])
        total = total + 1 - np.clip(highest, 0, 1) ** 2
    return total / count


def horizons(points, d):
    """Sine of the height of the horizon in eight directions, over the plane of the ball."""
    fine = 48
    first, second = frame(d)
    highest = np.full((*d.shape[:-1], fine), -1.0)
    turns = np.arange(fine) * 2 * np.pi / fine
    for views in look_around(points, d, turns, HORIZON_STEPS):
        for view in views:
            # In a long shape, a point is not seen in the direction that led to it on the ball.
            azimuth = np.arctan2(np.sum(view * second, -1), np.sum(view * first, -1))
            place = np.rint(azimuth * fine / (2 * np.pi)).astype(int)[..., None] % fine
            height = np.maximum(
                np.take_along_axis(highest, place, -1), np.sum(view * d, -1)[..., None]
            )
            np.put_along_axis(highest, place, height, -1)
    # Directions where no point was seen take the value of those around them.
    around = np.maximum(np.roll(highest, 1, -1), np.roll(highest, -1, -1))
    highest = np.where(highest > -1, highest, around)
    # The mean of the directions around each of the eight.
    part = fine // 8
    near = np.arange(1 - part, part)
    weights = (part - np.abs(near)) / part**2
    mean = sum(w * np.roll(highest, -k, -1)[..., ::part] for k, w in zip(near, weights))
    # And of the points around, because the edge of a shadow shows every small difference.
    for axis in (0, 1):
        wide = np.concatenate(
            [np.take(mean, [0], axis), mean, np.take(mean, [-1], axis)], axis=axis
        )
        lower, upper = (np.delete(wide, ends, axis) for ends in ([-1, -2], [0, 1]))
        mean = (lower + 2 * mean + upper) / 4
    return mean


def texels(size, border):
    """
    Direction of each pixel of a map. The square of the grid is inside a border, where the image
    continues, so that smaller versions of the map have no visible edge.
    """
    line = ((np.arange(size) + 0.5) - border) / (size - 2 * border) * 2 - 1
    u, v = np.meshgrid(line, line)
    # Over an edge, the square continues on the other half of the same edge.
    over = np.abs(u) > 1
    u, v = np.where(over, np.sign(u) * 2 - u, u), np.where(over, -v, v)
    over = np.abs(v) > 1
    return np.where(over, -u, u), np.where(over, np.sign(v) * 2 - v, v)


def bake(points, size=512, border=8, small=128, small_border=2, cells=256):
    """Normals with the visible part of the sky in the fourth channel, and horizons. From 0 to 1."""
    normal = blur(normals(points), max((points.shape[0] - 1) / size / 2.4, 0.3))
    u, v = texels(size, border)
    n = normalize(sample(normal, u, v))
    half = points[::2, ::2]
    lines = np.linspace(-1, 1, cells + 1)
    d = unfold(*np.meshgrid(lines, lines))
    sky = occlusion(half, d, normalize(sample(normal, *fold(d))))
    color = np.concatenate([n * 0.5 + 0.5, sample(sky, u, v)[..., None]], -1)
    soft = blur(points, points.shape[0] / 256)[::4, ::4]
    around = horizons(soft, unfold(*texels(small, small_border))) * 0.5 + 0.5
    return color, around
