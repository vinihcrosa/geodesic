"""Imports the Sun, planets, Pluto and main moons from JPL and saves them in project units.

    python3 tools/data/solar_system.py            download and write the files
    python3 tools/data/solar_system.py --check    download and compare with the files

Sources:
  - positions and velocities: JPL Horizons, https://ssd-api.jpl.nasa.gov/doc/horizons.html
  - masses (as GM) and radii: NAIF text kernels gm_de440.tpc and pck00011.tpc, except the masses
    of Pluto and Charon
  - axes of each body and their rotation: pck00011.tpc
  - flattening of the planets: the constants that JPL used to calculate the positions of their
    moons, published with each ephemeris

Files written:
  - web/src/data/solar-system.json: initial state used by the application
  - core/tests/reference/solar-system.txt: the same state, for the native tests
  - core/tests/reference/horizons.txt: later positions, only to check the physics

The application never contacts these services. Only the standard library is needed.
"""

import argparse
import json
import math
import re
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

HORIZONS = "https://ssd.jpl.nasa.gov/api/horizons.api"
KERNELS = "https://naif.jpl.nasa.gov/pub/naif/generic_kernels/pck/"
MASSES = "gm_de440.tpc"
RADII = "pck00011.tpc"

EPOCH = 2461041.5  # 2026-01-01 00:00 TDB
CHECK_DAYS = (30.0, 365.0, 3652.0)  # moments used to check the physics

KM_PER_AU = 149597870.7
SECONDS_PER_DAY = 86400.0
G = 2.9591220828559115e-4  # GEO_G in core/include/geodesic/geodesic.h

# Horizons and NAIF use the same numbers. Moons are listed with the planet that they orbit.
BODIES = [
    ("sun", "Sun", 10, "star", None),
    ("mercury", "Mercury", 199, "planet", "sun"),
    ("venus", "Venus", 299, "planet", "sun"),
    ("earth", "Earth", 399, "planet", "sun"),
    ("moon", "Moon", 301, "moon", "earth"),
    ("mars", "Mars", 499, "planet", "sun"),
    ("jupiter", "Jupiter", 599, "planet", "sun"),
    ("io", "Io", 501, "moon", "jupiter"),
    ("europa", "Europa", 502, "moon", "jupiter"),
    ("ganymede", "Ganymede", 503, "moon", "jupiter"),
    ("callisto", "Callisto", 504, "moon", "jupiter"),
    ("saturn", "Saturn", 699, "planet", "sun"),
    ("mimas", "Mimas", 601, "moon", "saturn"),
    ("enceladus", "Enceladus", 602, "moon", "saturn"),
    ("tethys", "Tethys", 603, "moon", "saturn"),
    ("dione", "Dione", 604, "moon", "saturn"),
    ("rhea", "Rhea", 605, "moon", "saturn"),
    ("titan", "Titan", 606, "moon", "saturn"),
    ("iapetus", "Iapetus", 608, "moon", "saturn"),
    ("uranus", "Uranus", 799, "planet", "sun"),
    ("miranda", "Miranda", 705, "moon", "uranus"),
    ("ariel", "Ariel", 701, "moon", "uranus"),
    ("umbriel", "Umbriel", 702, "moon", "uranus"),
    ("titania", "Titania", 703, "moon", "uranus"),
    ("oberon", "Oberon", 704, "moon", "uranus"),
    ("neptune", "Neptune", 899, "planet", "sun"),
    ("triton", "Triton", 801, "moon", "neptune"),
    ("pluto", "Pluto", 999, "dwarf-planet", "sun"),
    ("charon", "Charon", 901, "moon", "pluto"),
]

# The kernel has older masses for Pluto and Charon than those used to calculate their positions
# (ephemeris plu060; Brozovic and Jacobson 2024). With them, the pair moves 5 cm/s too fast, which
# adds up to 1.1e-5 AU in one year. These are the values that Horizons publishes for both.
NEWER_GM = {999: 869.326, 901: 106.10}

# Flattening of each planet: log of the ephemeris that Horizons uses for its moons, which lists
# the constants. Those of the Earth are in the header of the planetary ephemeris.
SATELLITES = "https://ssd.jpl.nasa.gov/ftp/eph/satellites/bsp/"
PLANETS = "https://ssd.jpl.nasa.gov/ftp/eph/planets/ascii/de440/header.440"
SHAPES = {
    499: "mar099.spk.log",
    599: "jup365.log",
    699: "sat441l.log",
    799: "ura184.log",
    899: "nep098.spk.log",
}
OBLIQUITY = math.radians(84381.448 / 3600)  # between the ecliptic and the equator of J2000

QUERY = {
    "format": "json",
    "OBJ_DATA": "NO",
    "MAKE_EPHEM": "YES",
    "EPHEM_TYPE": "VECTORS",
    "CENTER": "500@0",  # barycenter of the real solar system
    "REF_PLANE": "ECLIPTIC",
    "REF_SYSTEM": "ICRF",
    "VEC_TABLE": "2",  # position and velocity
    "VEC_CORR": "NONE",  # where the body is, not where it is seen
    "OUT_UNITS": "AU-D",
    "CSV_FORMAT": "YES",
    "TIME_TYPE": "TDB",
}


def download(url):
    request = urllib.request.Request(url, headers={"User-Agent": "python-urllib"})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return response.read().decode("utf-8")
        except (urllib.error.URLError, TimeoutError) as error:
            # A certificate that cannot be checked will not be better in the next attempt.
            certificate = isinstance(getattr(error, "reason", None), ssl.SSLCertVerificationError)
            if attempt == 4 or certificate:
                raise
            print(f"  {error}, trying again", file=sys.stderr)
            time.sleep(2 ** (attempt + 1))


def read_kernel(text):
    """Values of a NAIF text kernel. Only the parts between \\begindata and \\begintext count."""
    values = {}
    for block in re.findall(r"\\begindata(.*?)(?:\\begintext|\Z)", text, re.S):
        for name, numbers in re.findall(r"(\w+)\s*=\s*\(([^)]*)\)", block):
            try:
                values[name] = [float(n.upper().replace("D", "E")) for n in numbers.split()]
            except ValueError:
                continue  # Text values are not needed.
    return values


def query_vectors(command, times):
    """Position and velocity at each time, in AU and AU/day, and the source ephemeris."""
    query = {**QUERY, "COMMAND": f"'{command}'", "TLIST": " ".join(f"'{t}'" for t in times)}
    answer = json.loads(download(f"{HORIZONS}?{urllib.parse.urlencode(query)}"))
    text = answer.get("result", "")
    table = re.search(r"\$\$SOE\n(.*?)\$\$EOE", text, re.S)
    if "error" in answer or not table:
        raise RuntimeError(f"Horizons rejected body {command}: {answer.get('error', text[-500:])}")
    if "Reference frame : Ecliptic of J2000.0" not in text or "Output units    : AU-D" not in text:
        raise RuntimeError("Horizons answered in another frame or in other units")
    rows = [line.split(",") for line in table.group(1).strip().splitlines()]
    if [float(row[0]) for row in rows] != list(times):
        raise RuntimeError(f"Horizons answered for other moments: {rows}")
    source = re.search(r"Target body name:.*\{source: ([^}]*)\}", text).group(1).strip()
    return [[float(value) for value in row[2:8]] for row in rows], source


def pole_vector(right_ascension, declination):
    """Unit vector of a pole given in degrees in the equator of J2000, in the ecliptic frame."""
    ra, dec = math.radians(right_ascension), math.radians(declination)
    x, y, z = math.cos(dec) * math.cos(ra), math.cos(dec) * math.sin(ra), math.sin(dec)
    c, s = math.cos(OBLIQUITY), math.sin(OBLIQUITY)
    return [x, c * y + s * z, c * z - s * y]


def read_shape(code, text):
    """J2, J4, their radius (km) and the pole at the epoch, from the log of an ephemeris."""
    planet = code // 100
    # A log can describe several files. The first one with a gravity field has every constant.
    sections = text.split("Additional Constants on the File:")[1:]
    section = next(part for part in sections if f"J{planet}02" in part)
    values = {}
    for name, value in re.findall(r"(\w+)\s+(-?\d\.\d{15}E[-+]\d\d)", section):
        values.setdefault(name, float(value))
    # Direction of the pole: a constant, a rate per century and a sum of periodic terms.
    centuries = (EPOCH - values["POLTIM"]) / 36525
    angles = []
    for axis, wave in (("RA", math.sin), ("DE", math.cos)):
        angle = values[f"Z{'AC' if axis == 'RA' else 'DE'}PL{planet}"]
        angle += values[f"D{'AC' if axis == 'RA' else 'DE'}PL{planet}"] * centuries
        for term in range(1, 10):
            if f"{axis}_AMPL{term}" in values:
                phase = values[f"{axis}_FAZE{term}"] + values[f"{axis}_FREQ{term}"] * centuries
                angle += values[f"{axis}_AMPL{term}"] * wave(math.radians(phase))
        angles.append(angle)
    return {
        "radius": values["RADIUS"] / KM_PER_AU,
        "j2": values[f"J{planet}02"],
        "j4": values[f"J{planet}04"],
        "pole": pole_vector(*angles),
    }


def read_earth_shape(header, kernel):
    """The same for the Earth, from the header of DE440 and the pole of the NAIF kernel."""
    names, values = re.search(r"GROUP\s+1040(.*?)GROUP\s+1041(.*?)GROUP", header, re.S).groups()
    numbers = [float(value.replace("D", "E")) for value in values.split()[1:]]
    constants = dict(zip(names.split()[1:], numbers))
    centuries = (EPOCH - 2451545.0) / 36525
    pole = [
        kernel[f"BODY399_POLE_{axis}"][0] + kernel[f"BODY399_POLE_{axis}"][1] * centuries
        for axis in ("RA", "DEC")
    ]
    return {
        "radius": constants["RE"] / KM_PER_AU,
        "j2": constants["J2E"],
        "j4": constants["J4E"],
        "pole": pole_vector(*pole),
    }


def read_rotation(code, kernel):
    """
    Axis of rotation, direction of the prime meridian at the epoch and speed in radians per day,
    with the model of the IAU in the NAIF kernel. Vectors are in the ecliptic frame.
    """
    days = EPOCH - 2451545.0
    centuries = days / 36525
    planet = code // 100
    # Angles of the periodic terms. Those of Mars have a quadratic part.
    numbers = kernel.get(f"BODY{planet}_NUT_PREC_ANGLES", [])
    size = 3 if planet == 4 else 2
    angles = [
        math.radians(sum(n * centuries**k for k, n in enumerate(numbers[i : i + size])))
        for i in range(0, len(numbers), size)
    ]

    def value(name, time, wave):
        terms = kernel.get(f"BODY{code}_NUT_PREC_{name}", [])
        total = sum(factor * wave(angle) for factor, angle in zip(terms, angles))
        key = "PM" if name == "PM" else f"POLE_{name}"
        return total + sum(n * time**k for k, n in enumerate(kernel[f"BODY{code}_{key}"]))

    ra, dec = value("RA", centuries, math.sin), value("DEC", centuries, math.cos)
    turn = math.radians(value("PM", days, math.sin) % 360)
    pole = pole_vector(ra, dec)
    node = pole_vector(ra + 90, 0)
    side = [
        pole[1] * node[2] - pole[2] * node[1],
        pole[2] * node[0] - pole[0] * node[2],
        pole[0] * node[1] - pole[1] * node[0],
    ]
    return {
        "pole": pole,
        "meridian": [math.cos(turn) * n + math.sin(turn) * s for n, s in zip(node, side)],
        "speed": math.radians(kernel[f"BODY{code}_PM"][1]),
    }


def import_data():
    gm = read_kernel(download(KERNELS + MASSES))
    radii = read_kernel(download(KERNELS + RADII))
    shapes = {code: read_shape(code, download(SATELLITES + f)) for code, f in SHAPES.items()}
    shapes[399] = read_earth_shape(download(PLANETS), radii)
    times = (EPOCH, *(EPOCH + days for days in CHECK_DAYS))
    bodies, later = [], {}
    for identifier, name, code, kind, parent in BODIES:
        states, source = query_vectors(code, times)
        a, b, c = radii[f"BODY{code}_RADII"]
        gm_km = NEWER_GM.get(code, gm[f"BODY{code}_GM"][0])
        bodies.append(
            {
                "id": identifier,
                "name": name,
                "kind": kind,
                "parent": parent,
                "horizonsId": code,
                "ephemeris": source,
                "gm": gm_km,
                "mass": gm_km * SECONDS_PER_DAY**2 / KM_PER_AU**3 / G,
                "radius": (a * b * c) ** (1 / 3) / KM_PER_AU,
                "axes": [axis / KM_PER_AU for axis in (a, b, c)],
                "rotation": read_rotation(code, radii),
                "shape": shapes.get(code),
                "position": states[0][:3],
                "velocity": states[0][3:],
            }
        )
        later[identifier] = [state[:3] for state in states[1:]]
        print(f"  {name}: {source}")

    # The imported bodies are not the whole solar system: their own center of mass moves slowly.
    total = sum(body["mass"] for body in bodies)
    for field in ("position", "velocity"):
        center = [sum(b["mass"] * b[field][k] for b in bodies) / total for k in range(3)]
        print(f"  center of mass, {field}: {center}")
        for body in bodies:
            body[field] = [value - offset for value, offset in zip(body[field], center)]

    data = {
        "description": "Sun, planets, Pluto and main moons. Generated by "
        "tools/data/solar_system.py. Do not edit.",
        "epoch": EPOCH,
        "date": "2026-01-01T00:00:00 TDB",
        "source": "JPL Horizons, " + HORIZONS,
        "query": QUERY,
        "massSource": KERNELS + MASSES + ". Pluto and Charon: Brozovic and Jacobson (2024), "
        "as published by Horizons",
        "radiusSource": KERNELS + RADII + ", radius of the sphere with the same volume",
        "shapeSource": SATELLITES + " and " + PLANETS + ". Flattening of the gravity field: J2, "
        "J4, their radius and the direction of the north pole at the date of the data",
        "rotationSource": KERNELS + RADII + ". Half the length of each axis of the body, the last "
        "one of rotation, and its rotation: north pole, direction of the prime meridian at the "
        "date of the data, and speed",
        "units": {
            "gm": "km^3/s^2",
            "mass": "solar masses, with G of the physics core",
            "radius": "AU",
            "position": "AU",
            "velocity": "AU/day",
            "speed": "radians/day",
        },
        "frame": "Ecliptic and equinox of J2000: x towards the March equinox, z towards the "
        "north of the Earth's orbit. The origin is the center of mass of the listed bodies.",
        "bodies": bodies,
    }
    # Relative to the Sun, because the origin above is not the one used by Horizons.
    reference = []
    for index, days in enumerate(CHECK_DAYS):
        sun = later["sun"][index]
        for body in bodies[1:]:
            position = later[body["id"]][index]
            reference.append((days, body["id"], [p - s for p, s in zip(position, sun)]))
    return data, reference


def files(data, reference):
    """Path and content of each file."""
    root = Path(__file__).parents[2]
    state = [
        "# Initial state of the solar system. Generated by tools/data/solar_system.py.",
        f"# Source: JPL Horizons and {MASSES}, {RADII} from NAIF. Epoch: JD {EPOCH} TDB.",
        "# name parent mass (solar masses) radius (AU) x y z (AU) vx vy vz (AU/day)",
        "# and the flattening: radius (AU) J2 J4 pole x y z, or zeros",
    ]
    for body in data["bodies"]:
        numbers = [body["mass"], body["radius"], *body["position"], *body["velocity"]]
        shape = body["shape"] or {"radius": 0, "j2": 0, "j4": 0, "pole": [0, 0, 0]}
        numbers += [shape["radius"], shape["j2"], shape["j4"], *shape["pole"]]
        state.append(" ".join([body["id"], body["parent"] or "-", *(f"{n:.17g}" for n in numbers)]))
    later = [
        "# Positions published by JPL Horizons, to check the physics core.",
        "# Generated by tools/data/solar_system.py with the query saved in",
        f"# web/src/data/solar-system.json. Days are counted from JD {EPOCH} TDB.",
        "# days name x y z (AU, relative to the Sun, ecliptic of J2000)",
    ]
    for days, name, position in reference:
        later.append(" ".join([f"{days:.17g}", name, *(f"{p:.17g}" for p in position)]))
    return {
        root / "web/src/data/solar-system.json": json.dumps(data, indent=2) + "\n",
        root / "core/tests/reference/solar-system.txt": "\n".join(state) + "\n",
        root / "core/tests/reference/horizons.txt": "\n".join(later) + "\n",
    }


NUMBER = re.compile(r"[-+]?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?")


def difference(old, new):
    """Largest difference between the numbers of two texts, or None if the words differ."""
    if NUMBER.sub("#", old) != NUMBER.sub("#", new):
        return None
    pairs = zip(NUMBER.findall(old), NUMBER.findall(new))
    return max(abs(float(a) - float(b)) for a, b in pairs)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="compare with the existing files")
    check = parser.parse_args().check
    failed = False
    for path, content in files(*import_data()).items():
        if check:
            change = difference(path.read_text(), content)
            same = change is not None and change < 1e-11
            failed |= not same
            result = "different text" if change is None else f"largest difference {change:.1e}"
            print(f"{'ok' if same else 'CHANGED'}  {path.name}: {result}")
        else:
            path.write_text(content)
            print(f"wrote {path.name}")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
