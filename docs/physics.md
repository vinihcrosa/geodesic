# Physics

## Units

| Quantity | Unit |
|---|---|
| Distance | Astronomical unit (AU) |
| Time | Day |
| Mass | Solar mass |

The core uses double precision. `core/include/geodesic/geodesic.h` defines the constants:

| Constant | Value | Source |
|---|---|---|
| `G` | 2.9591220828559115e-4 AU³ / (solar mass · day²) | Square of the Gaussian constant, 0.01720209895 |
| Speed of light | 173.1446326742403 AU / day | 299,792.458 km/s |
| 1 AU | 149,597,870.7 km | Exact, IAU 2012 |

Only the product of `G` and a mass affects motion. Masses of real bodies are therefore published `GM` values divided by this `G`.

Axes follow the ecliptic and equinox of J2000: x points to the March equinox, and z to the north of the Earth's orbit. The origin is the center of mass of the scene. Time is counted in days from the date of the scene, in Barycentric Dynamical Time (TDB), which is 69 seconds ahead of UTC.

## Solar system

`web/src/data/solar-system.json` holds the Sun, eight planets, Pluto and 19 moons on 2026-01-01 00:00 TDB. `tools/data/solar_system.py` creates it, with its sources, query, units and frame inside. The application never contacts those services.

- Positions and velocities come from [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/). They are geometric: where each body is, not where it is seen.
- Masses and radii come from the constants published by JPL's NAIF.
- The velocity and position of the center of mass are removed, so the system does not drift.
- `python3 tools/data/solar_system.py --check` downloads everything again and compares it with the saved files.

Two events that do not come from Horizons check units, axes and time: the core places the Earth at the longitude of the March equinox of 2026 within 0.002 degrees, and its perihelion at 0.983302 AU.

Phobos and Deimos are not included. Phobos orbits Mars in 7.7 hours, three times faster than any other moon in the list, and would make the whole system three times slower to calculate.

## Two kinds of bodies

| | Massive bodies | Small bodies |
|---|---|---|
| Examples | Stars, planets, moons, black holes | Asteroids, fragments |
| Expected count | Up to about 100 | At least 10,000 |
| Attract others | Yes | No |
| Integrator | IAS15 | Leapfrog |

Ignoring gravity between small bodies keeps the cost proportional to *massive × small*. Their total mass is too low to visibly change the motion in the planned scenes. A small body that grows above a scene-defined mass becomes a massive body.

## Integrators

**Massive bodies use IAS15**, a 15th-order integrator with an adaptive step ([Rein and Spiegel, 2015](https://arxiv.org/abs/1409.4779)). It handles close encounters and velocity-dependent forces, which the relativistic model needs. It also supports any hierarchy the user creates, without assuming one dominant star.

- `core/src/ias15.c` was written from the paper. Its constants are calculated by `tools/reference/radau.py`.
- Each step describes the motion as a series, so positions and velocities can be read at any moment inside it. The core uses this to show any requested time without changing the steps: trajectories do not depend on how often the state is read.
- The step follows the criterion of [Pham, Rein and Spiegel (2024)](https://arxiv.org/abs/2401.02849), with two changes explained in [decision 8](decisions.md#8-step-size-of-ias15). A circular orbit takes 36 steps.
- When two massive bodies fall into each other, the step shrinks without end. Below 1e-9 days, about 0.1 ms, the simulation stops with an error and keeps the last valid state.
- Coordinates far from the origin leave fewer digits for small distances. Scenes should keep their center of mass at rest near the origin.

**Small bodies use leapfrog** in its kick-drift-kick form, with steps divided by powers of two during close encounters. Positions of massive bodies inside a step come from the IAS15 polynomial, so both groups see the same trajectory.

**Small bodies near a black hole** switch to an adaptive integrator that supports velocity-dependent forces.

## Black hole

The black hole does not rotate. Motion around it uses the generalized Newtonian force of [Tejeda and Rosswog (2013)](https://arxiv.org/abs/1303.4068). For test particles, it reproduces exactly:

- the shape of trajectories;
- the pericenter advance of elliptical-like orbits;
- the innermost stable, marginally bound and photon circular orbits.

Orbital frequencies have errors below 6%, according to the paper.

| Reference value, with `rs = 2GM/c²` | Radius |
|---|---|
| Event horizon | `1 rs` |
| Photon orbit | `1.5 rs` |
| Marginally bound orbit | `2 rs` |
| Innermost stable circular orbit | `3 rs` |

In this description, time belongs to a distant observer, so a falling body slows down as it approaches the horizon. The simulation captures it slightly outside the horizon and adds its mass and momentum to the black hole.

## Collisions

Bodies collide as spheres. Mass, momentum and spin are included in the result. The outcome depends on impact energy and angle, following a simplified form of the regimes described by [Leinhardt and Stewart (2012)](https://arxiv.org/abs/1106.6084):

1. merge;
2. bounce;
3. fragment.

Each collision creates a limited number of fragments. Smaller pieces become visual dust, and their mass and momentum remain in the accounting.

## Accuracy limits

| Check | Limit |
|---|---|
| Relative energy error, Sun and planets over 1,000 years | Below 1e-10 |
| Relative orbital energy error of asteroids over 1,000 years, with planets removed | Below 1e-4, without steady growth |
| Planet positions compared with JPL Horizons after one year | Below 1e-5 AU |
| Mass and momentum in a collision | Relative error below 1e-12 |
| Pericenter advance around a black hole | Within 0.1% of theory |
| Innermost stable orbit | Within 0.1% of `3 rs` |

## Phase 0 prototype

The asteroid scene uses a temporary simulation, `core/src/belt.c`, which Phase 1 replaces:

- both groups of bodies use leapfrog with a fixed step, without IAS15 or close-encounter handling;
- a softening length of about 150 km avoids divisions by zero;
- planets start from approximate orbital elements, and asteroids are random between 2.1 and 3.3 AU, without the main resonance gaps;
- there are no collisions.

With a step of half a day, the relative energy error of the Sun and planets stays below 1e-6 over 100 years.

## Known limits

- Outside the black hole model, gravity is Newtonian and acts instantly.
- The relativistic force is derived for light bodies around one black hole. It is not valid for two black holes of similar mass.
- Bodies have no internal structure. Tidal disruption is a rule based on distance, not a fluid simulation.
- Gravitational waves are not simulated.
- The deformed grid is an illustration of gravitational potential, not a solution of Einstein's equations.
