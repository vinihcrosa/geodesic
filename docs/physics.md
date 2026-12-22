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

**Small bodies use leapfrog** in its kick-drift-kick form (`core/src/leapfrog.c`).

- All of them share a regular grid with steps of one day, or another length chosen by the scene.
- During close encounters, a body divides its own step by two as many times as it needs. The test compares the step with the time in which its situation changes, `r / v` and `sqrt(r³ / GM)`, and gives more importance to what attracts it more. It looks at both ends of the step, which keeps the energy of eccentric orbits from growing steadily.
- Positions of massive bodies inside a step come from the IAS15 series, so both groups see the same trajectory. If the massive bodies need such short steps that the last 64 do not cover a grid step, the grid step is divided too.
- Inside the radius of a massive body, its attraction falls linearly to zero, as in a sphere of uniform density. There is no softening outside.
- Adding, changing or removing small bodies does not change the trajectory of the massive ones, not even in the last digit.

**Time on screen is independent of the steps.** Both integrators calculate slightly ahead and the state at the requested time is read between steps. Advancing in one call or in thousands of small intervals gives exactly the same state, bit by bit. A position read between two steps can differ from the trajectory of the integrator by up to 1e-6 AU (150 km); measured differences are below 1e-7 AU. Only a change made by the user turns the state between steps into a new start.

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

| Check | Limit | Result in Phase 1 |
|---|---|---|
| Relative energy error, Sun and planets over 1,000 years | Below 1e-10 | 2.0e-15 |
| Relative orbital energy error of asteroids over 1,000 years, with planets removed | Below 1e-4, without steady growth | 4.8e-5 in the first century, 4.4e-5 in the last one |
| Planet positions compared with JPL Horizons after one year | Below 1e-5 AU | 1.2e-6 AU |
| Mass and momentum in a collision | Relative error below 1e-12 | Phase 4 |
| Pericenter advance around a black hole | Within 0.1% of theory | Phase 6 |
| Innermost stable orbit | Within 0.1% of `3 rs` | Phase 6 |

Every pull request checks the limits that have a result. `npm run test:accuracy` runs all the checks, also the long ones, and prints the results. The Accuracy workflow of GitHub does the same on demand.

### Integrators alone

| Case | Result |
|---|---|
| IAS15, exact solution of Kepler's problem, 10 revolutions, eccentricities from 0 to 0.9 | Position error below 3e-13 AU |
| IAS15, eccentricity 0.99, 100 revolutions | Energy error below 1e-12 |
| IAS15, Sun, planets, Pluto and 19 moons, 100 years | Energy error 3.2e-15 |
| Leapfrog, comets around the Sun, 1,000 years, eccentricity 0.6, 0.9 and 0.98 | Energy error 1.9e-5, 1.4e-4 and 9.0e-4 |
| Leapfrog, passage at 0.009 AU from Jupiter, 200 days, compared with IAS15 | 3.2e-6 AU, and 16 times less when steps are 4 times shorter |

Orbits with eccentricities of 0.9 or more are therefore outside the 1e-4 limit, which applies to asteroids.

### Comparison with REBOUND

`tools/reference/rebound_reference.py` runs REBOUND 5.2.5 from the same initial state and saves its results. Small bodies use leapfrog in this project and IAS15 in REBOUND.

| System | Time | Largest difference |
|---|---|---|
| Sun, planets and Pluto | 100 years | 5.5e-12 AU |
| Sun, planets and Pluto | 1,000 years | 5.8e-11 AU, about 9 m |
| The same with 19 moons | 1 year | 3.5e-11 AU |
| The same with 19 moons | 10 years | 3.3e-10 AU |
| 40 asteroids | 200 days | 1.6e-5 AU |
| 40 asteroids | 10 years | 4.8e-4 AU |
| Passage at 0.01 AU from Jupiter | 100 days later | 7.2e-6 AU |
| Passage at 0.0005 AU from the Earth, a fifth of the distance to the Moon | 100 days later | 1.7e-4 AU |

Asteroids differ mainly along their orbit: leapfrog makes them arrive slightly early or late. In ten years, that is 0.02% of the size of the orbit.

### Comparison with JPL Horizons

Here the difference measures what the model leaves out:

| Body | After 1 year | After 10 years |
|---|---|---|
| Mercury | 3.3e-7 AU | 1.2e-5 AU |
| Venus | 6.4e-7 AU | 5.8e-6 AU |
| Earth | 4.1e-7 AU | 4.1e-6 AU |
| Moon | 4.4e-7 AU | 5.2e-6 AU |
| Mars | 2.5e-7 AU | 2.6e-6 AU |
| Jupiter | 1.8e-7 AU | 6.0e-7 AU |
| Saturn | 3.4e-8 AU | 4.5e-7 AU |
| Uranus | 1.2e-6 AU | 1.1e-5 AU |
| Neptune | 6.4e-7 AU | 6.4e-6 AU |
| Pluto | 8.1e-8 AU | 6.0e-7 AU |
| Io | 4.0e-3 AU | 5.4e-3 AU |
| Titan | 1.5e-4 AU | 1.5e-3 AU |

- Relativity is the largest omission for Mercury, whose perihelion advances 43 arcseconds per century.
- **Moons of the giant planets drift along their orbits**, because planets are treated as points and not as flattened spheres. After one year Io is on the right orbit, but in another part of it. Issue #77 follows this.

## Phase 0 prototype

The asteroid scene uses a temporary simulation, `core/src/belt.c`, which Phase 1 replaces:

- both groups of bodies use leapfrog with a fixed step, without IAS15 or close-encounter handling;
- a softening length of about 150 km avoids divisions by zero;
- planets start from approximate orbital elements, and asteroids are random between 2.1 and 3.3 AU, without the main resonance gaps;
- there are no collisions.

With a step of half a day, the relative energy error of the Sun and planets stays below 1e-6 over 100 years.

## Known limits

- Outside the black hole model, gravity is Newtonian and acts instantly. Massive bodies are points, so moons drift along their orbits, as explained above.
- The relativistic force is derived for light bodies around one black hole. It is not valid for two black holes of similar mass.
- Bodies have no internal structure. Tidal disruption is a rule based on distance, not a fluid simulation.
- Gravitational waves are not simulated.
- The deformed grid is an illustration of gravitational potential, not a solution of Einstein's equations.
