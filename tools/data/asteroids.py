"""Imports the largest known asteroids of the main belt from JPL.

    uv run --with numpy==2.5.5 python tools/data/asteroids.py            download and write the files
    uv run --with numpy==2.5.5 python tools/data/asteroids.py --check    compare with the files

    --answers <folder>    keeps the answers of the services there, and uses the ones that it already
                          has instead of the connection: the result is the same, byte by byte

Sources:
  - orbits and physical data: JPL Small-Body Database (SBDB),
    https://ssd-api.jpl.nasa.gov/doc/sbdb_query.html
  - positions of the Sun and planets, and of the asteroids of the checks: JPL Horizons
  - masses of the planets: NAIF text kernel gm_de440.tpc

Selection: objects that JPL classifies as inner, main or outer belt (IMB, MBA and OMB), with an
orbit determined for the current date and an uncertainty code from 0 to 3, in order of absolute
magnitude H, the brightest one first. The first 10,000 are the first file and the next ones the
second, so a smaller belt is always the start of a larger one.

Orbits: the database gives the orbit on its own date. A numerical integration with the attraction
of the Sun and the planets takes every asteroid to the date of the scene.

Missing physical data is estimated, and marked as such, see `estimate`.

Files written:
  - web/public/belt/asteroids-1.bin and asteroids-2.bin: see RECORD
  - web/public/belt/names-1.txt and names-2.txt: number and name or designation, one per line
  - web/src/data/asteroids.json: sources, rules and counts
  - web/tests/reference/asteroids.json: positions from Horizons, only to check the others
"""

import argparse
import hashlib
import json
import math
import sys
import urllib.parse
from pathlib import Path

import numpy as np

import solar_system
from solar_system import EPOCH, KERNELS, KM_PER_AU, MASSES, SECONDS_PER_DAY

SBDB = "https://ssd-api.jpl.nasa.gov/sbdb_query.api"
FIELDS = (
    "spkid,full_name,pdes,name,H,diameter,diameter_sigma,albedo,GM,rot_per,spec_B,spec_T,"
    "epoch,e,a,i,om,w,ma,class,condition_code"
)
QUERY = {
    "fields": FIELDS,
    "sb-class": "IMB,MBA,OMB",
    "sb-cdata": '{"AND":["H|LT|14.1"]}',
    "sort": "H",
    "full-prec": "true",
}
PART = 10_000
PARTS = 2
WORST_CONDITION = 3

# Values of each asteroid, all of them 32-bit numbers with the lowest byte first.
RECORD = np.dtype(
    [
        ("axis", "<f4"),  # semi-major axis, AU
        ("eccentricity", "<f4"),
        ("inclination", "<f4"),  # radians, as the next ones
        ("node", "<f4"),
        ("pericenter", "<f4"),
        ("anomaly", "<f4"),  # mean anomaly at the epoch of the scene
        ("diameter", "<f4"),  # km
        ("diameter_error", "<f4"),  # km, or 0 when it is not published
        ("mass", "<f4"),  # 1e15 kg
        ("albedo", "<f4"),
        ("period", "<f4"),  # rotation, hours, or 0 when it is unknown
        ("flags", "<u4"),  # bits 0 and 1: kind of surface; then the MEASURED ones
    ]
)
KINDS = ("carbon", "stony", "metal")
MEASURED = {"diameter": 4, "albedo": 8, "mass": 16, "period": 32, "kind": 64}

# Mean densities in g/cm3, from Krasinsky et al., "Hidden mass in the asteroid belt" (2002).
DENSITY = {"carbon": 1.38, "stony": 2.71, "metal": 5.32}
# Limits of the zones of the belt, at two of the Kirkwood gaps, in AU.
ZONES = (2.501, 2.825)
GRAVITY = 6.67430e-11

CHECKED = [1, 2, 3, 4, 10, 16, 87, 243, 253, 951]  # numbers of the asteroids compared with Horizons
CHECK_DAYS = (0.0, 365.0)
PLANETS = range(1, 9)  # center of mass of each planet with its moons


class Source:
    """Downloads each answer, or takes it from a folder that has the ones of a previous time."""

    def __init__(self, folder):
        self.folder = Path(folder) if folder else None
        self.download = solar_system.download
        solar_system.download = self.get  # Also for the functions of that file.

    def get(self, url):
        if not self.folder:
            return self.download(url)
        path = self.folder / (hashlib.sha256(url.encode()).hexdigest()[:20] + ".txt")
        if not path.exists():
            self.folder.mkdir(parents=True, exist_ok=True)
            path.write_text(self.download(url))
        return path.read_text()


def solve_kepler(mean, e):
    m = np.remainder(mean + math.pi, 2 * math.pi) - math.pi
    anomaly = m + np.copysign(e, m)
    for _ in range(60):
        anomaly -= (anomaly - e * np.sin(anomaly) - m) / (1 - e * np.cos(anomaly))
    return anomaly


def orbit_to_state(a, e, i, node, w, mean, mu):
    """Position and velocity, relative to the center, of many orbits."""
    anomaly = solve_kepler(mean, e)
    shape = np.sqrt((1 - e) * (1 + e))
    rate = np.sqrt(mu / a**3) / (1 - e * np.cos(anomaly))
    p, q = a * (np.cos(anomaly) - e), a * shape * np.sin(anomaly)
    vp, vq = -a * np.sin(anomaly) * rate, a * shape * np.cos(anomaly) * rate
    cw, sw, cn, sn, ci, si = np.cos(w), np.sin(w), np.cos(node), np.sin(node), np.cos(i), np.sin(i)
    along = np.stack([cw * cn - sw * sn * ci, cw * sn + sw * cn * ci, sw * si])
    across = np.stack([-sw * cn - cw * sn * ci, -sw * sn + cw * cn * ci, cw * si])
    return along * p + across * q, along * vp + across * vq


def state_to_orbit(x, v, mu):
    """The opposite of orbit_to_state."""
    r = np.linalg.norm(x, axis=0)
    h = np.cross(x, v, axis=0)
    a = 1 / (2 / r - np.sum(v * v, axis=0) / mu)
    ecc = np.cross(v, h, axis=0) / mu - x / r
    e = np.linalg.norm(ecc, axis=0)
    i = np.arctan2(np.hypot(h[0], h[1]), h[2])
    node = np.arctan2(h[0], -h[1])
    towards = np.stack([np.cos(node), np.sin(node), np.zeros_like(node)])
    side = np.cross(h / np.linalg.norm(h, axis=0), towards, axis=0)
    w = np.arctan2(np.sum(ecc * side, axis=0), np.sum(ecc * towards, axis=0))
    anomaly = np.arctan2(np.sum(x * v, axis=0) / np.sqrt(mu * a), 1 - r / a)
    mean = anomaly - e * np.sin(anomaly)
    turn = 2 * math.pi
    return a, e, i, node % turn, w % turn, mean % turn


def carry(massive_x, massive_v, mu, x, v, days, step=0.5):
    """
    Moves the Sun, the planets and many bodies without mass by some days, with the fourth-order
    Runge-Kutta method. Vectors have the shape (3, bodies).
    """
    count = massive_x.shape[1]
    x, v = np.concatenate([massive_x, x], axis=1), np.concatenate([massive_v, v], axis=1)

    def pull(x):
        total = np.zeros_like(x)
        for j in range(count):
            d = x[:, j : j + 1] - x
            r2 = np.sum(d * d, axis=0)
            r2[j] = 1.0
            total += mu[j] * d / (r2 * np.sqrt(r2))
        return total

    steps = max(1, round(abs(days) / step))
    h = days / steps
    for _ in range(steps):
        a1 = pull(x)
        v2 = v + h / 2 * a1
        a2 = pull(x + h / 2 * v)
        v3 = v + h / 2 * a2
        a3 = pull(x + h / 2 * v2)
        v4 = v + h * a3
        a4 = pull(x + h * v3)
        x = x + h / 6 * (v + 2 * v2 + 2 * v3 + v4)
        v = v + h / 6 * (a1 + 2 * a2 + 2 * a3 + a4)
    return x[:, 0], v[:, 0], x[:, count:], v[:, count:]


def spectral_kind(spectrum, albedo):
    """
    The kind of surface of a spectral type (SMASS II or Tholen), or None. The types E, M and P have
    the same spectrum (X) and only differ in their albedo.
    """
    letter = (spectrum or "").strip("(")[:1].upper()
    if letter in "CBFGDTP" and letter:
        return "carbon"
    if letter in "SQAVRKLOE" and letter:
        return "stony"
    if letter in "XM" and letter and albedo:
        if albedo < 0.09:
            return "carbon"
        return "metal" if albedo < 0.3 else "stony"
    return None


def estimate(row, typical):
    """
    Physical data of an asteroid. What the database does not have follows these rules:

    - albedo: the median of the measured ones in the same zone of the belt (`typical`);
    - diameter: from the magnitude and the albedo, D = 1329 km / sqrt(albedo) * 10^(-H / 5);
    - kind: carbon below an albedo of 0.1, and stony above it;
    - mass: a sphere with the mean density of its kind.
    """
    flags = 0

    def number(name):
        if row[name] is None:
            return None
        # An error that is different on each side is written as "-1/+4". The largest one counts.
        return max(abs(float(part)) for part in row[name].split("/"))

    albedo = number("albedo")
    flags |= MEASURED["albedo"] if albedo else 0
    albedo = albedo or typical[int(np.searchsorted(ZONES, float(row["a"])))]
    diameter = number("diameter")
    flags |= MEASURED["diameter"] if diameter else 0
    error = (number("diameter_sigma") or 0) if diameter else 0
    diameter = diameter or 1329 / math.sqrt(albedo) * 10 ** (-float(row["H"]) / 5)
    known = number("albedo")
    kind = spectral_kind(row["spec_B"], known) or spectral_kind(row["spec_T"], known)
    flags |= MEASURED["kind"] if kind else 0
    kind = kind or ("carbon" if albedo < 0.1 else "stony")
    gm = number("GM")
    flags |= MEASURED["mass"] if gm else 0
    if gm:
        mass = gm * 1e9 / GRAVITY
    else:
        mass = DENSITY[kind] * 1000 * math.pi / 6 * (diameter * 1000) ** 3
    period = number("rot_per")
    flags |= MEASURED["period"] if period else 0
    return diameter, error, mass / 1e15, albedo, period or 0, flags | KINDS.index(kind)


def import_data(source):
    url = f"{SBDB}?{urllib.parse.urlencode(QUERY)}"
    answer = json.loads(source.get(url))
    rows = [dict(zip(answer["fields"], values)) for values in answer["data"]]
    dates = {}
    for row in rows:
        dates[row["epoch"]] = dates.get(row["epoch"], 0) + 1
    date = max(dates, key=dates.get)
    good = [
        row
        for row in rows
        if row["epoch"] == date and int(row["condition_code"] or 9) <= WORST_CONDITION
    ]
    # The number of the object decides between equal magnitudes, so the order is always the same.
    good.sort(key=lambda row: (float(row["H"]), int(row["spkid"])))
    chosen = good[: PART * PARTS]
    if len(chosen) < PART * PARTS:
        raise RuntimeError(f"The query only gives {len(chosen)} asteroids")
    print(f"{len(rows)} objects, {len(rows) - len(good)} without a good orbit, orbits of JD {date}")

    gm = solar_system.read_kernel(source.get(KERNELS + MASSES))
    unit = SECONDS_PER_DAY**2 / KM_PER_AU**3
    mu = np.array([gm[f"BODY{code}_GM"][0] * unit for code in (10, *PLANETS)])
    states = np.array(
        [solar_system.query_vectors(code, (float(date),))[0][0] for code in (10, *PLANETS)]
    ).T
    value = lambda name: np.array([float(row[name]) for row in chosen])
    angle = lambda name: np.radians(value(name))
    x, v = orbit_to_state(
        value("a"), value("e"), angle("i"), angle("om"), angle("w"), angle("ma"), mu[0]
    )
    sun_x, sun_v = states[:3, :1], states[3:, :1]
    sun_x, sun_v, x, v = carry(
        states[:3], states[3:], mu, x + sun_x, v + sun_v, EPOCH - float(date)
    )
    orbits = state_to_orbit(x - sun_x[:, None], v - sun_v[:, None], mu[0])

    zone = np.searchsorted(ZONES, value("a"))
    known = np.array([float(row["albedo"] or "nan") for row in chosen])
    typical = [round(float(np.nanmedian(known[zone == k])), 3) for k in range(3)]
    data = np.zeros(len(chosen), RECORD)
    for name, values in zip(RECORD.names, orbits):
        data[name] = values
    physical = [estimate(row, typical) for row in chosen]
    for name, values in zip(RECORD.names[6:], zip(*physical)):
        data[name] = values
    names = [f"{row['pdes']} {row['name'] or ''}".strip() for row in chosen]

    later = {}
    for number in CHECKED:
        moments = tuple(EPOCH + days for days in CHECK_DAYS)
        body = solar_system.query_vectors(f"{number};", moments)[0]
        sun = solar_system.query_vectors(10, moments)[0]
        later[number] = [[p - s for p, s in zip(b[:3], c[:3])] for b, c in zip(body, sun)]
    return data, names, typical, float(date), url, later


def files(data, names, typical, date, url, later):
    root = Path(__file__).parents[2]
    result = {}
    parts = []
    for part in range(PARTS):
        piece = slice(part * PART, (part + 1) * PART)
        chunk = data[piece]
        result[root / f"web/public/belt/asteroids-{part + 1}.bin"] = chunk.tobytes()
        text = "\n".join(names[piece]) + "\n"
        result[root / f"web/public/belt/names-{part + 1}.txt"] = text.encode()
        measured = {k: int(np.sum(chunk["flags"] & bit > 0)) for k, bit in MEASURED.items()}
        kinds = {k: int(np.sum(chunk["flags"] & 3 == i)) for i, k in enumerate(KINDS)}
        parts.append({"count": len(chunk), "measured": measured, "kinds": kinds})
    about = {
        "description": "The largest asteroids of the main belt. Generated by "
        "tools/data/asteroids.py. Do not edit.",
        "source": "JPL Small-Body Database, " + SBDB,
        "query": QUERY,
        "selection": "Orbit of the current date with an uncertainty code from 0 to "
        f"{WORST_CONDITION}, in order of absolute magnitude",
        "epoch": EPOCH,
        "epochOfSource": date,
        "typicalAlbedo": {"zones": ZONES, "values": typical},
        "density": DENSITY,
        "record": [f"{name} {RECORD[name].str[1:]}" for name in RECORD.names],
        "kinds": KINDS,
        "measuredBits": MEASURED,
        "parts": parts,
    }
    result[root / "web/src/data/asteroids.json"] = (json.dumps(about, indent=2) + "\n").encode()
    order = {name.split(" ")[0]: i for i, name in enumerate(names)}
    check = {
        "description": "Positions relative to the Sun from JPL Horizons, in AU, ecliptic of J2000."
        " Generated by tools/data/asteroids.py.",
        "days": CHECK_DAYS,
        "asteroids": [
            {"name": names[order[str(n)]], "index": order[str(n)], "positions": positions}
            for n, positions in later.items()
        ],
    }
    path = root / "web/tests/reference/asteroids.json"
    result[path] = (json.dumps(check, indent=2) + "\n").encode()
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="compare with the existing files")
    parser.add_argument("--answers", metavar="FOLDER", help="where the answers are kept")
    options = parser.parse_args()
    failed = False
    for path, content in files(*import_data(Source(options.answers))).items():
        if options.check:
            same = path.read_bytes() == content
            failed |= not same
            print(f"{'ok' if same else 'CHANGED'}  {path.name}")
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)
            print(f"wrote {path.name}, {len(content) / 1000:.0f} kB")
    if failed:
        print("The database changes every day. Use --answers to compare with the same answers.")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
