"""Calculates paths around a black hole with general relativity, to compare the physics core with.

The program shares nothing with the core: it integrates the geodesics of the Schwarzschild metric
with 30 digits, by Taylor series, and the advance of the pericenter comes from an elliptic integral
(Chandrasekhar 1983, The Mathematical Theory of Black Holes, section 19). It does not contain the
force of the model that is being tested.

Lengths are in radii of the horizon and times in what light needs to cross one of them. Time is the
one of a distant observer at rest.

    python -m pip install mpmath==1.4.1
    python tools/reference/geodesic_reference.py
"""

from pathlib import Path

from mpmath import diff, ellipk, inf, legendre, mp, mpf, pi, polyroots, quad, sqrt, taylor

mp.dps = 30
OUTPUT = Path(__file__).parents[2] / "core/tests/reference/schwarzschild.txt"


def constants_between(near, far):
    """Energy and angular momentum of the orbit between two distances. `far` can be infinite."""
    u1 = mpf(0) if far == inf else 1 / mpf(far)
    u2 = 1 / mpf(near)
    u3 = 1 - u1 - u2
    momentum = 1 / sqrt(u1 * u2 + u1 * u3 + u2 * u3)
    energy = sqrt(1 - u1 * u2 * u3 * momentum**2)
    return energy, momentum, (u1, u2, u3)


def orbit(near, far):
    """Advance of the pericenter, and time between two of them for both clocks."""
    energy, momentum, (u1, u2, u3) = constants_between(near, far)
    modulus = (u2 - u1) / (u3 - u1)
    advance = 4 * ellipk(modulus) / sqrt(u3 - u1) - 2 * pi

    def time_by_angle(x):
        # u = u1 + (u2 - u1) sin(x)^2 removes the zeros of the square root at both ends.
        u = u1 + (u2 - u1) * mp.sin(x) ** 2
        return 2 * energy / (momentum * u**2 * (1 - u) * sqrt(u3 - u))

    def own_time_by_angle(x):
        u = u1 + (u2 - u1) * mp.sin(x) ** 2
        return 2 / (momentum * u**2 * sqrt(u3 - u))

    ends = [0, pi / 4, pi / 2]
    return energy, momentum, advance, 2 * quad(time_by_angle, ends), 2 * quad(own_time_by_angle, ends)


TERMS = 30
STEPS = 8


def series(u, slope, momentum):
    """Taylor series of the path in the angle, from u'' = 1 / (2 L^2) - u + 3/2 u^2."""
    terms = [u, slope]
    for n in range(TERMS - 2):
        square = sum(terms[k] * terms[n - k] for k in range(n + 1))
        second = 3 * square / 2 - terms[n] + (1 / (2 * momentum**2) if n == 0 else 0)
        terms.append(second / ((n + 1) * (n + 2)))
    return terms


def evaluate(terms, x):
    value = mpf(0)
    for term in reversed(terms):
        value = value * x + term
    return value


# Nodes and weights of Gauss and Legendre, for the time of each step.
NODES = [mpf(x.real) for x in polyroots(taylor(lambda x: legendre(20, x), 0, 20)[::-1], 500, extraprec=200)]
WEIGHTS = [2 / ((1 - x**2) * diff(lambda y: legendre(20, y), x) ** 2) for x in NODES]


def follow(energy, momentum, start, inward, angles):
    """Distance and time at some angles, for a path that starts at the angle zero."""
    u = 1 / mpf(start)
    square = energy**2 - (1 - u) * (1 + momentum**2 * u**2)
    slope = mpf(0)
    if square > mpf(10) ** -20:
        slope = sqrt(square) / momentum * (1 if inward else -1)
    previous = time = mpf(0)
    for angle in angles:
        # Steps of at most 1/32 of a turn.
        step = (angle - previous) / STEPS
        for _ in range(STEPS):
            terms = series(u, slope, momentum)
            for node, weight in zip(NODES, WEIGHTS):
                at = evaluate(terms, step * (1 + node) / 2)
                time += weight * step / 2 * energy / ((1 - at) * at**2 * momentum)
            slope = evaluate([n * term for n, term in enumerate(terms)][1:], step)
            u = evaluate(terms, step)
            if u >= 1:
                return
        previous = angle
        yield angle, 1 / u, time


def fall(start, places):
    """Time to fall from rest, straight to the hole."""
    start = mpf(start)
    energy = sqrt(1 - 1 / start)
    for place in map(mpf, places):
        # r = start - x^2 removes the zero of the speed at the start.
        time = quad(
            lambda x: 2
            * energy
            * sqrt(start * (start - x**2))
            / (1 - 1 / (start - x**2)),
            [0, sqrt(start - place) / 2, sqrt(start - place)],
        )
        yield mpf(0), place, time


def text(*values):
    return " ".join(value if isinstance(value, str) else mp.nstr(value, 17) for value in values)


def main():
    lines = [
        "# Calculated by tools/reference/geodesic_reference.py. Lengths in horizon radii, times in",
        "# horizon radii divided by the speed of light, energy in m c^2, momentum in m c rs.",
        "# orbit: closest and farthest distance, energy, momentum, advance of the pericenter in",
        "# radians, time between pericenters, and the same for a clock on the body",
        "# path: name, energy, momentum, distance at the start, 1 if it approaches",
        "# point: angle in radians, distance, time",
    ]
    for near, far in [(1000, 3000), (50, 100), (10, 30), (4, 20), ("2.5", 40), ("2.1", 200)]:
        near = mpf(near)
        lines.append(text("orbit", near, mpf(far), *orbit(near, far)))

    turns = [2 * pi * k / 8 for k in range(1, 33)]
    paths = [
        ("ellipse", *constants_between(10, 30)[:2], mpf(30), False, turns),
        ("close-ellipse", *constants_between(4, 20)[:2], mpf(20), False, turns),
        ("parabola", *constants_between(5, inf)[:2], mpf(60), True, [pi * k / 8 for k in range(1, 20)]),
        ("whirl", *constants_between("2.02", inf)[:2], mpf(30), True, [pi * k / 4 for k in range(1, 20)]),
        ("flyby", mpf("1.1"), mpf("4.5"), mpf(40), True, [pi * k / 8 for k in range(1, 13)]),
        ("plunge", mpf(1), mpf("1.9"), mpf(20), True, [pi * k / 8 for k in range(1, 40)]),
    ]
    for name, energy, momentum, start, inward, angles in paths:
        lines.append(text("path", name, energy, momentum, start, "1" if inward else "0"))
        for angle, distance, time in follow(energy, momentum, start, inward, angles):
            if not mpf("1.02") < distance < 100:
                break
            lines.append(text("point", angle, distance, time))
    lines.append(text("path", "fall", sqrt(1 - mpf(1) / 30), mpf(0), mpf(30), "0"))
    for point in fall(30, [25, 20, 15, 10, 7, 5, 4, 3, "2.5", 2, "1.6", "1.3", "1.1", "1.03"]):
        lines.append(text("point", *point))
    OUTPUT.write_text("\n".join(lines) + "\n")


if __name__ == "__main__":
    main()
