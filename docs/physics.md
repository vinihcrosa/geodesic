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
- J2, J4 and the poles of the Earth, Mars and the giant planets are the constants that JPL used to calculate the positions of their moons. JPL publishes them with each ephemeris.
- The velocity and position of the center of mass are removed, so the system does not drift.
- `python3 tools/data/solar_system.py --check` downloads everything again and compares it with the saved files.

Two events that do not come from Horizons check units, axes and time: the core places the Earth at the longitude of the March equinox of 2026 within 0.002 degrees, and its perihelion at 0.983302 AU.

Phobos and Deimos are not included. Phobos orbits Mars in 7.7 hours, three times faster than any other moon in the list, and would make the whole system three times slower to calculate.

## Asteroids

The belt has real objects from the [JPL Small-Body Database](https://ssd-api.jpl.nasa.gov/doc/sbdb_query.html), in `web/public/belt/`. `tools/data/asteroids.py` creates the files and `web/src/sim/belt.ts` reads them.

- **Selection**: what JPL classifies as inner, main or outer belt, with an orbit of the current date and an uncertainty code from 0 to 3, from the brightest absolute magnitude H. The first 10,000 end at H 13.4 and the next 10,000 at H 14.0, diameters of about 10 and 8 km. More than 1.4 million known objects are smaller.
- **Date**: the database gives each orbit on its own date, 159 days after the start of the scene. The script goes back by numerical integration, with the attraction of the Sun and the planets.
- **Check**: ten known asteroids are within 8.9e-7 AU of JPL Horizons on 1 January 2026, and within 1.7e-5 AU after one year in the physics core. A test repeats it.
- **Shape of the belt**: the Kirkwood gaps, at 2.50, 2.82, 2.96 and 3.28 AU, are in the data. Another test compares them with their sides.
- **Reproducible**: the database changes every day. With `--answers <folder>` the script keeps the answers and creates the same files again, byte by byte.

What nobody has measured is estimated. Each value carries a mark with its origin, which the interface shows:

| Value | Measured, first 10,000 | Estimate for the others |
|---|---|---|
| Diameter | 9,183 | `1329 km / sqrt(albedo) × 10^(-H/5)` |
| Albedo | 9,182 | Median of the measured ones in the same zone: inside 2.50 AU, up to 2.82 AU, or beyond |
| Kind of surface | 1,593, from the spectrum | Rich in carbon below an albedo of 0.1, and stony above |
| Mass | 11 | Sphere with the mean density of its kind: 1.38, 2.71 or 5.32 g/cm³ (carbon, stony, metal) |
| Time of rotation | 6,367 | None. The interface says that it is unknown |

"Measured" means published in the database. Most diameters come from the infrared light seen by space telescopes, with an uncertainty of some percent or more. Spectra of type X do not tell metal from other surfaces, so their albedo decides: metal between 0.09 and 0.3.

## Two kinds of bodies

| | Massive bodies | Small bodies |
|---|---|---|
| Examples | Stars, planets, moons, black holes | Asteroids, fragments |
| Expected count | Up to about 100 | At least 10,000 |
| Attract others | Yes | No |
| Integrator | IAS15 | Leapfrog, and Runge-Kutta near a black hole |

Ignoring gravity between small bodies keeps the cost proportional to *massive × small*. Their total mass is too low to visibly change the motion in the planned scenes. A small body that grows above a scene-defined mass becomes a massive body.

In the solar system of the page the limit is 1e-9 solar masses, about two times the mass of Ceres. The user can cross it in both directions: `geo_set_kind` changes the kind of a body and keeps its identifier. A body that the user adds or changes is always a sphere: the measured shape of a planet is only kept while its mass and radius stay within 1%.

## Flattened planets

A planet that rotates is wider at its equator, and attracts a little more there. For Io, this adds 0.06% to the attraction of Jupiter, enough to move it 8 degrees along its orbit in one month.

A massive body can have a shape (`geo_set_shape`) with the terms J2 and J4 of its gravity field, the radius that they refer to and its pole. The force applies between that body and every other massive one, with an equal and opposite reaction, and its energy is part of the total. The Earth, Mars, Jupiter, Saturn, Uranus and Neptune have a shape.

Approximations:

- The pole keeps the direction that it had on the date of the data. Real poles move slowly: the one of Neptune turns once every 690 years.
- The planet does not receive the torque of its moons. The orbits therefore exchange a little angular momentum with a rotation that is not included: 4.5e-11 of the total in 100 years.
- Asteroids do not feel it. Neither does the flattening of one planet act on that of another.
- Terms after J4, the slow effects of tides and the flattening of the Sun and of the moons are left out.

## Gravity at any place

`geo_calculate_field` gives the attraction and the potential of the massive bodies at any place, without changing the simulation. It uses the same law as the motion of small bodies:

- outside of a body, the attraction is `G M / r²` towards its center, and the potential is `-G M / r`;
- inside, both are the ones of a sphere of uniform density. Therefore they have a limit, and no value is infinite;
- around a black hole, the attraction is the one of [its model](#black-hole) for a body at rest, and falls to zero at the horizon;
- the flattening of planets is not included. On the surface of Saturn, the most flattened one, it would change the attraction by some percent.

The views of gravity show these values, see [Rendering](rendering.md#gravity). They are Newtonian: they are not a calculation of curved spacetime.

What the page says about them:

| On the page | In physics |
|---|---|
| "How strong gravity is" (colors) | The size of the attraction in m/s², on a logarithmic scale |
| "The energy it takes to leave" (grid and sheet) | The potential: `G M / r` is the energy that each kilogram needs to go infinitely far away from there, starting at rest |
| "Something starts to fall along the line" (lines) | The attraction is the tangent of the line. A body that already moves does not follow it, which is why planets do not fall into the Sun |
| "Takes no energy, as on level ground" (curves of the map) | Equipotential lines. In cinematic scale, they are the ones of the field as it is drawn |
| "Next to the Sun only by some parts in a million" | `G M / (r c²)` is 2.1e-6 on the surface of the Sun and 7e-10 on the one of the Earth |

## Integrators

**Massive bodies use IAS15**, a 15th-order integrator with an adaptive step ([Rein and Spiegel, 2015](https://arxiv.org/abs/1409.4779)). It handles close encounters and velocity-dependent forces, which the relativistic model needs. It also supports any hierarchy the user creates, without assuming one dominant star.

- `core/src/ias15.c` was written from the paper. Its constants are calculated by `tools/reference/radau.py`.
- Each step describes the motion as a series, so positions and velocities can be read at any moment inside it. The core uses this to show any requested time without changing the steps: trajectories do not depend on how often the state is read.
- The step follows the criterion of [Pham, Rein and Spiegel (2024)](https://arxiv.org/abs/2401.02849), with two changes explained in [decision 8](decisions.md#8-step-size-of-ias15). A circular orbit takes 36 steps.
- Two massive bodies that touch collide, see [Collisions](#collisions). If they have no size, or collisions are off, the step shrinks without end. Below 1e-9 days, about 0.1 ms, the simulation stops with an error and keeps the last valid state.
- Coordinates far from the origin leave fewer digits for small distances. Scenes should keep their center of mass at rest near the origin.

**Small bodies use leapfrog** in its kick-drift-kick form (`core/src/leapfrog.c`).

- All of them share a regular grid with steps of one day, or another length chosen by the scene.
- During close encounters, a body divides its own step by two as many times as it needs. The test compares the step with the time in which its situation changes, `r / v` and `sqrt(r³ / GM)`, and gives more importance to what attracts it more. It looks at both ends of the step, which keeps the energy of eccentric orbits from growing steadily.
- Positions of massive bodies inside a step come from the IAS15 series, so both groups see the same trajectory. If the massive bodies need such short steps that the last 64 do not cover a grid step, the grid step is divided too.
- Inside the radius of a massive body, its attraction falls linearly to zero, as in a sphere of uniform density. There is no softening outside.
- Adding, changing or removing small bodies does not change the trajectory of the massive ones, not even in the last digit.

**Time on screen is independent of the steps.** Both integrators calculate slightly ahead and the state at the requested time is read between steps. Advancing in one call or in thousands of small intervals gives exactly the same state, bit by bit. A position read between two steps can differ from the trajectory of the integrator by up to 1e-6 AU (150 km); measured differences are below 1e-7 AU. Only a change made by the user turns the state between steps into a new start.

### Near a black hole

**Small bodies near a black hole use a Runge-Kutta method of order 8** by Dormand and Prince, with the coefficients and the error estimate of Hairer, Nørsett and Wanner (`core/src/near.c`). Leapfrog needs the velocity of the middle of a step to calculate a force that depends on it, and makes 888 steps in a circular orbit. This method only needs the state at one moment, and makes 18 steps of 12 forces each.

| Question | Answer |
|---|---|
| Which bodies? | Those that can come within 3,000 `rs` of a hole during the longest step of the grid, if leapfrog would have to divide that step. Around a hole so large that an orbit takes centuries, leapfrog is already precise |
| When do they return to leapfrog? | When they cannot come within 4,000 `rs`, or when half of that precision is enough. The two limits are different, so a body at the border does not change all the time: an orbit that crosses it twice in each turn changes twice |
| How long is a step? | Each body chooses its own. The estimated error of a step stays below 1e-9 of the distance to the hole and of the speed (`geo_set_near_tolerance`), and no step covers more than about 1/18 of a turn, because the position between two steps is read from a curve of fifth degree |
| When does a body change? | Only at the end of a step of the grid, where both integrators know its complete state. Nothing is moved or corrected |
| What do the steps see? | The same trajectories of the massive bodies as leapfrog, and their attraction, not only the one of the hole |

**The work of each piece is limited.** All the bodies near holes can make 4,096 steps together in one step of the grid, or two each if there are more bodies. If they need more, the step of the grid is divided, as many times as the bodies that had no room suggest. The worker therefore returns often enough to notice that its time for a frame is over, and the simulated time goes slower. The time bar then shows the speed that was reached.

**The massive bodies are calculated once for each moment** (`near_moments`). Bodies that divide a step into the same number of parts need the same moments: after a star is torn apart, 96% of the times. The result is the same in every bit, because only equal moments are shared.

**Collisions** are found along the same curves. As a body moves far in one of these steps, its steps are examined in eight parts, which keeps the number of pairs low.

## Black hole

The black hole does not rotate. Motion around it uses the generalized Newtonian force of [Tejeda and Rosswog (2013)](https://arxiv.org/abs/1303.4068). For test particles, it reproduces exactly:

- the shape of trajectories;
- the pericenter advance of elliptical-like orbits;
- the innermost stable, marginally bound and photon circular orbits.

The acceleration of a body at `x` with velocity `v`, both relative to the hole, is

```
a = -GM x / r³ (1 - rs/r)² + rs (x·v) / (r² (r - rs)) v - 3/2 rs |x × v|² / r⁵ x
```

It depends on the velocity. The first term alone is Newton's attraction, weaker close to the horizon. `core/src/hole.h` has only the difference with Newton, written so that it keeps its digits far away, where it is a small number. The code was written from the paper.

Time is the part that it does not reproduce, by a proportion that is known exactly: see [Comparison with general relativity](#comparison-with-general-relativity).

| Reference value, with `rs = 2GM/c²` | Radius |
|---|---|
| Event horizon | `1 rs` |
| Photon orbit | `1.5 rs` |
| Marginally bound orbit | `2 rs` |
| Innermost stable circular orbit | `3 rs` |

### How it takes part

A black hole is a massive body with the material `GEO_BLACK_HOLE`. Its radius always follows its mass.

- **Every body feels it at any distance.** There is no border where the force changes: far away, the difference with Newton disappears by itself. At 10,000 `rs` it is 2 parts in 10,000 for a body at rest, and half of 1 part in 10,000 in a circular orbit.
- **The hole receives the opposite force**, so the total momentum never changes, also with a star of similar mass. Between two holes, the lighter one is the body that moves around the other one.
- **Energy and angular momentum** have the terms of the model. For a body with mass `m`, position `r` and radial and transverse speeds `u` and `w`, the energy is `m/2 (u² / (1 - rs/r)² + w² / (1 - rs/r)) - GMm/r`, and the angular momentum is `m r w / (1 - rs/r)`. Both are constant for bodies that are light next to the hole.
- All other attractions are Newtonian and are added to it.
- The gravity of the views is the one of a body at rest: `GM/r² (1 - rs/r)²`, with the potential `-GM/r`.

### In the place of a star

"Replace with a black hole" changes a star into a black hole with the same mass, place and velocity (`World.collapse`). The orbits stay: the model differs from Newton by 2 parts in 100 million at the distance of the Earth. After a simulated year, no planet is farther than 4 parts in 10 million of its distance from where it would be around the Sun, and Mercury has the largest difference (`web/tests/hole-settings.test.ts`). The horizon has 2.95 km, and what changes is the light. A black hole can have any mass from the one of the lightest star, 0.075 Suns. No star so light becomes one in nature: the page allows it as an experiment.

### Where it is not exact

The model belongs to one black hole and to bodies that are light next to it. `geo_check_validity` looks at the current state, and the page shows a warning while one of these is true:

| Warning | When |
|---|---|
| Two black holes of similar mass | The lighter one has more than 1% of the mass of the other one, at any distance. Real ones would also lose energy with gravitational waves |
| Something heavy close to a black hole | More than 1% of its mass, closer than 1,000 `rs`. The momentum is still conserved. The angular momentum changes by up to 3e-6 of it when a star of similar mass falls in. The energy and the orbits are only similar to the real ones |
| Something massive and too fast | A kinetic energy at a large distance over 10% of `mc²`. The model is exact for the shape of the path at any energy, and its time is not |

In this description, time belongs to a distant observer, so a falling body slows down as it approaches the horizon. The simulation captures it slightly outside the horizon and adds its mass and momentum to the black hole.

## Capture

In the time of a distant observer, which is the clock of the simulation, nothing ever reaches the horizon: a body that falls becomes slower and slower next to it. The simulation therefore captures it slightly outside.

- **Distance.** A black hole captures a body whose center comes within 1.01 horizon radii, or whose real surface reaches the center of the hole when it is larger than that. Two holes become one at 1.01 times the sum of their radii. This is the same in both scales: how large a body looks does not matter.
- **Between two steps.** The contact is found on the curves of the integrators, like any other one. Something that enters the hole in the middle of a step is captured at the right moment. Something that already starts inside disappears at once.
- **What the hole receives.** The mass, the momentum, the center of mass, the rotation of the body and the angular momentum of the pair, with the term that the model adds to it. The radius of the horizon follows the new mass. A hole cannot turn faster than `G M² / c`. What exceeds it is counted with what left the system: real holes lose it as gravitational waves. The rotation is only remembered, and does not change the force, which is the one of a hole that does not rotate.
- **Two holes.** The heavier one stays. Real holes lose up to some percent of their mass as gravitational waves when they merge, and here nothing is lost.
- **Tiny masses.** An asteroid can be lighter than the last digit of the mass of a giant hole. What the rounding leaves out is added to the count of what left the system, so the sum of both is exact.
- **Many at once.** After any other collision, all the small bodies start again from the new state. A capture of a small body with less than a millionth of the mass of the hole only takes it out of the lists, because the others do not notice. Three thousand bodies that fall together cost little more than their orbits. The ones that stay follow the same paths as without the captures, within 4e-8 `rs`.

Each capture is an event with the outcome "captured", with the place, the direction and the mass. The page shows it with a circle that leaves the edge of the hole, which is only a sign: a real hole does nothing at that moment.

## Tides

The near side of a body falls faster than the far side. Close enough to something heavy, this difference is stronger than the gravity that holds the body together, and it becomes a stream of gas. `core/src/tide.c` has the rule, and `core/src/resolve.c` applies it.

- **Where.** At `r_t = R (M/m)^(1/3)`, with the radius and the mass of the body and the mass `M` of what attracts it. This is the usual estimate for stars (Hills, 1975; Rees, 1988). In terms of density, the body is torn where the mean density inside a sphere of radius `r_t` is the one of the body itself.
- **What.** Any body with a radius of 200 km or more, a star or a planet, next to any heavier body, a black hole or not. Smaller ones are held by the strength of their rock, and stay whole. So does what is so dense that `r_t` is inside the horizon or below the surface of the other body: it is captured, or collides, in one piece.
- **When.** The distance is one more contact on the curves of the integrators, so a passage between two steps is not missed. A body that already starts inside is torn at once.
- **Into what.** 3,000 small bodies of equal mass, which fill the volume of the star as a ball of gas does. All of them have the velocity that the body had. This is the frozen-in approximation (Lodato, King and Pringle, 2009): from here on, gravity alone moves each part.
- **The stream makes itself.** No energies are chosen. A part closer to the hole is deeper in its gravity, so it is bound, and one on the other side escapes. The estimate for the width of the energies is `G M R / r_t²`, and the parts have between -0.90 and 0.85 of it. After a fall from far away, half of the star escapes. Parts that come within 1.01 horizon radii are captured, see [Capture](#capture).
- **How many.** There are up to 6,000 parts in the simulation. With more, the oldest ones leave it, and their mass and momentum are counted with what left the system.

**What this leaves out:**

- A real star that only touches the distance loses its outer layers and survives. Here it is always torn completely.
- The parts do not push or attract each other. Real gas hits itself when the stream comes back around the hole. Here it joins the [disk](#disk) at that moment.
- Small bodies attract nothing. The moment of the disruption and each capture conserve mass, momentum and angular momentum, but in between the gas moves without pulling back on the hole. A star of 0.6 Suns next to one of 5,000 is 0.01% of it.
- The flattening of the star before it breaks, and its rotation, do not change the parts.

## Disk

Gas that comes back around a black hole hits itself, becomes hot and turns into a disk, which friction brings slowly to the hole. `core/src/disk.c` replaces all of this with three numbers for each hole: the mass of the disk, its angular momentum and the time of the last change. **It is an approximation and not a fluid simulation.**

- **What becomes part of it.** Only parts of a stream, see [Tides](#tides). A part settles when it returns to about the distance where the star was torn, 1.05 times larger, on its way inwards, or when its orbit never leaves that distance. It has to be bound to the hole, with a specific angular momentum above `2 rs c`: with less, it falls straight into the hole. Asteroids and planets never settle.
- **What it receives.** The mass and the angular momentum of the part around the hole. The momentum goes to the body of the hole, as in a capture. Each arrival is an event with the outcome "settled".
- **Its mass belongs to the body of the hole.** The hole inside the horizon has `M - m`. When gas falls from the disk, the body does not change, so no orbit notices. The radius of the horizon is also calculated with `M`. For a disk of a thousandth of the mass, that is a thousandth.
- **How it falls.** With a mean specific angular momentum `l`, the gas falls in the time `l³ / (0.01 (GM)²)`: the time of a turn divided by `2 pi` and by `alpha (H/R)²`, with the usual `alpha = 0.1` and a disk whose thickness is 0.3 of its radius (Shakura and Sunyaev, 1973). What falls takes only the momentum of the last stable orbit, `l0 = sqrt(3) rs c`, so what is left turns with more of it and moves outwards: `l = l0 + a/x`, where `x` is the part of the mass that is left. This equation has an exact solution, so the result does not depend on the steps, the pace or the computer.
- **Its radius** is the one of the circular orbit with the mean angular momentum, in the [model of the black hole](#black-hole), and never less than `3 rs`.
- **The rotation of the hole** receives the momentum of the gas that falls, with the limit of a capture. It is written when something changes the disk.
- Up to 8 holes can have a disk. Two disks do not exist around one hole: when two holes become one, the disk of the lighter one falls with it. A scene can start with a disk, `geo_set_disk`.
- **A disk that is always fed.** With `fed`, as much gas arrives from outside as falls into the hole, so the disk stays the same. That gas is not a part of the simulation: the hole does not become heavier with it, and its rotation does not change. New gas of the simulation is added as always. The main scene and the disks that the user adds use it, because without new gas a disk like that one would fade in some days.

**Its light** is calculated by the page from those numbers, in `web/src/universe/accretion.ts`:

- **The disks of the user** have three levels, which are parts of the limit of Eddington: 2% (faint), 30% (bright) and all of it (brightest). `diskFor` calculates the mass that gives this light with a mean radius of 6 `rs`. The level stays when the mass of the hole changes. The plane is the one of the planets, inclined as much as the camera needs to see the disk from at least 14 degrees above it.
- **Luminosity:** 5.72% of the energy of the mass that falls, `(1 - sqrt(8/9)) m' c²`, which is what gas loses until the last stable orbit of a hole that does not rotate.
- **The limit of Eddington,** 32,840 Suns for each solar mass of the hole: more light than that pushes the gas away. Above it, the light grows as `1 + ln(L / limit)`.
- **Temperature:** the one of a thin disk, highest at 4.08 `rs`, from hundreds of thousands to millions of kelvin.

**What this leaves out:**

- The gas has no pressure, magnetic field or waves, and the disk no thickness. The whole disk has one mean radius and one plane, the one of the sum of its angular momentum.
- A shock takes longer than one passage to make a circle of an orbit. Here it happens at once.
- Above the limit of Eddington, much of the gas of a real disk is blown away as wind. Here all of it falls into the hole.
- The mass that leaves as light, up to 5.7% of what falls, stays in the hole, so that the sum is exact.
- The disk does not collide with bodies that cross it, and does not attract them apart from the hole.

## Local clocks

The clock of the simulation belongs to a distant observer at rest. A clock that travels with a body goes slower. `core/src/clock.c` follows up to four of them, and the page shows up to three next to the distant one.

- **Next to a black hole**, the clock of a body goes at `(1 - rs/r) / E` of the distant one, where `E m c²` is the energy of the body with its mass included. The energy of the model gives `E² = (1 - rs/r) + (u² / (1 - rs/r)² + w² / (1 - rs/r)) / c²`, with the radial and transverse speeds `u` and `w`. At rest the result is `sqrt(1 - rs/r)`, and in a circular orbit `sqrt(1 - 1.5 rs/r)`. Both are exact.
- **Speed is already in it.** What people call slowing by gravity and slowing by speed are not two separate effects here.
- **Any other body** counts with its first term, `GM / (r c²)`, and so does the speed of a hole that moves. This is the usual precision for the solar system: the clock of the Earth loses 0.467 seconds each year. Next to a second black hole of similar mass it is not exact, as nothing is there.
- **The gravity of the body itself does not count.** The clock is not on its surface.
- **The sum** is calculated along the curves of the integrators, with four points of Gauss in each step. It only reads them, so a clock never changes how bodies move. When the body disappears, the clock stops.

The model has a wrong pace along an orbit, up to 5.7% (see [Comparison with general relativity](#comparison-with-general-relativity)), but not between the two clocks: after any number of turns, the part of the distant time that the body measures is the exact one.

## Collisions

Bodies collide as spheres of one material: rock, dark rock with carbon, metal, ice, gas or plasma. The result depends on their masses, sizes, materials and rotations, on the speed and on the angle. `core/src/impact.c` calculates it from the two bodies alone, and `core/src/resolve.c` changes the simulation.

### Which radius collides

In cinematic mode bodies are drawn up to thousands of times larger, so real sizes would let them pass through each other on screen, and visible sizes would destroy the solar system in a few days: moons are inside the visible radius of their planets, and asteroids are drawn so large that the belt would be full of impacts.

| Pair, in cinematic mode | Radius |
|---|---|
| A body and the planet it belongs to, or two bodies of the same planet | Real |
| Two bodies of the original system, when at least one is small | Real |
| Any other pair, also every pair with a body that the user created or changed | Visible |

Real mode always uses real radii. Each body carries this information as `geo_traits`.

Bodies that already overlap do not collide for that reason, which happens when the visible sizes change. Until they separate, only their real sizes count.

### How contacts are found

`core/src/collide.c` compares the trajectories that both integrators have already calculated, so a contact is found between two steps, and a fast body cannot jump over another one. It never changes a trajectory.

1. Each small body gets a box that contains its whole movement in a step of one day. The curve can leave the straight line by at most an amount that comes from the velocities at both ends.
2. The boxes are sorted along the longest axis of the group, and only those that touch are compared. Massive bodies look for their neighbors in the same list, and are compared with each other in each step of IAS15.
3. Bodies with shorter steps are compared again in small parts of the day, because their box says little.
4. For each remaining pair, the distance is examined along both curves, divided until they are almost straight, and the moment of contact is found with a precision of about 1e-9 of the distance.

Contacts are ordered by time. A test compares 10,000 random groups with an exhaustive calculation, and another one compares a crowded system with gravity, planets and moons with a search in all the pairs at 128 moments of each day.

**Check**: the solar system with its 10,000 asteroids runs for 100 years in cinematic mode without any collision, as it should: `GEODESIC_YEARS=100 npm run test -w web -- collisions`. The usual tests run the first two years.

### Outcomes

1. **Merge.** When one of the bodies is a star or a giant planet, or when gravity would bring them together again. The new body has the sum of the masses and volumes, and the position and velocity of the center of mass. The orbit of one around the other becomes rotation.
2. **Bounce.** Two solid bodies separate if their speed afterwards is still higher than their escape speed. Each material has a restitution, from 0.3 to 0.6, which is the part of the speed that is left after a frontal impact, and a friction that turns part of the motion into rotation.
3. **Graze.** When the center of the smaller body passes over the side of the other one, it is not pushed away: it loses the speed towards the other body and part of the rest, and continues. It can lose some of its own mass.
4. **Erosion and destruction.** With more energy, part of both bodies leaves for ever. The outcome is called a destruction when less than half stays together. See [Fragments and dust](#fragments-and-dust).

The heavier body keeps its identifier. A small body that grows over the mass limit of the scene becomes a massive one and starts to attract the others.

**Visible sizes.** In cinematic mode bodies touch when they are still far from each other. The impact is calculated as if they had continued until their real surfaces touch, with the same angle and the speed that they would have there. The rotation of the result is therefore the one of the real bodies.

**What is conserved.** Mass, momentum and angular momentum, with the rotations, have the same sum before and after each impact. What the bodies cannot keep goes to a record, `geo_losses`, and never disappears without a trace. Two things go there: the difference between the visible and the real distance, and the rotation over the speed at which a body would throw its equator to space.

### Fragments and dust

`core/src/breakup.c` decides how much stays together, and what leaves, from published laws that summarize simulations of impacts. It does not simulate the inside of a body.

| Step | Law | Source |
|---|---|---|
| Energy that disperses half of the mass | Grows with the squared size. The factor `c*` goes from 5 for bodies up to 500 km to 1.9 for planets, and equal bodies need less energy than different ones | Leinhardt and Stewart, 2012 |
| Strength of the material, which matters below some hundred meters | 3.5e7 erg/g for rock and 1.6e7 for ice at 1 cm, less for larger bodies. Carbon (1.6e7) and metal (3.5e8) are our own estimates | Benz and Asphaug, 1999 |
| Mass that stays together | Linear with the energy, and a power law when less than a tenth of it stays | Leinhardt and Stewart, 2012 |
| Oblique impacts | Only the part of the smaller body that enters the shadow of the other one counts. If it passes over the side, it loses mass as if that part of the planet had hit it | The same |
| Speed at which an impact on the side stops being a merge | Between 1.1 and 1.7 escape speeds in most cases | Genda and others, 2012 |
| Sizes | The number of fragments larger than some size follows `size^-2.85`, from the largest one, with 2.6% of the mass that leaves | Leinhardt and Stewart, 2012 |

**Where they go.** A weak impact throws a cone from the place that was hit. In a strong one the whole body flies apart. Fragments leave above the escape speed, the small ones faster, and carry a tenth of the energy of the impact.

**A disk and a moon.** When a large body hits the side of a planet and merges with it, a fifth of the part that passed over the side stays in orbit. The largest piece has 40% of that disk and starts at 5.6 radii of the planet, and the others make a ring at 1.8 to 3 radii. If it is heavy enough it attracts the others as any moon does. An impact with the mass, angle and speed that the theory gives for the origin of the Moon leaves 1.3 lunar masses in orbit, where detailed simulations find between 1 and 2. The real disk needs months or centuries to become a moon, and ours starts with it: this is the largest simplification here.

**What is a body, and what is dust.** An impact creates up to 120 fragments, and there are up to 1,500 in the simulation: from there, the oldest ones become dust. Everything smaller is dust, which is not simulated but has a mass and a mean velocity in the report of the impact. The body that stays, the fragments and the dust have together the same mass, momentum and angular momentum as before. The dust balances the fragments, so that a body does not jump when it throws them.

**The rotation** of a massive body changes with its angular momentum, and the page shows it: the length of the day, the axis and the direction of the turn.

**The same every time.** Directions, sizes and materials come from a seed of the simulation, the number of the impact and the identifiers of both bodies. The same state always gives the same fragments, bit by bit.

Fragments are small bodies with some differences:

- They attract nothing and do not touch each other.
- They are followed with longer steps than other small bodies next to a planet: eight times.
- They hit everything else. Such an impact only makes dust, so it cannot start an endless sequence.
- On screen, a fragment follows the scale of the body it came from, as a moon does, and its distance is drawn as the one of a moon. Beyond 80 radii of that body the drawing goes back to the real place, which it reaches after about one AU.

**Groups that touch.** A bounce always leaves the bodies separating and with less energy, and those that are too slow to escape merge. Therefore a group cannot create an endless sequence.

Approximations: bodies have a uniform density, so the moment of inertia is 0.4 times the mass and the squared radius. The volume of two giant planets is added, although real ones would hardly grow. Small bodies do not attract each other, so their escape speed only decides the result.

### Saved scenes

A scene that is saved and opened again continues **exactly** like the original one: the tolerance is zero, with the same version of Geodesic. Positions, velocities, impacts and fragments are equal in every bit, on the same or another computer, because the core uses the same instructions everywhere and no fused operations.

The integrators remember more than the bodies: the series of the last step and the length of the next one. A file with that would depend on their internal details. Instead, saving restarts the integrators in the running simulation too, as any edit does. Both then start from the same public values.

The restart is a different sequence of steps, not a different model. In the solar system, 100 restarts in 10 years move a planet by 5.3e-13 AU, or 8 cm, which is less than the error of the integrator.

Another version of Geodesic can change an integrator. The initial state is then still exact, and trajectories agree within the [accuracy limits](#accuracy-limits).

## Accuracy limits

| Check | Limit | Result |
|---|---|---|
| Relative energy error, Sun and planets over 1,000 years | Below 1e-10 | 2.0e-15 |
| Relative orbital energy error of asteroids over 1,000 years, with planets removed | Below 1e-4, without steady growth | 4.8e-5 in the first century, 4.4e-5 in the last one |
| Planet positions compared with JPL Horizons after one year | Below 1e-5 AU | 1.2e-6 AU |
| Moon positions compared with JPL Horizons after 30 days | Below 1% of the size of the orbit | 0.019% (Titania) |
| Relative energy error with flattened planets and moons over 100 years | Below 1e-10 | 4.0e-15 |
| Mass and momentum in 10,000 random collisions | Relative error below 1e-12 | 2.7e-15 |
| Angular momentum in the same collisions, with rotations | Relative error below 1e-12 | 4.4e-15 |
| Mass and momentum of what stays, the fragments and the dust, in 600 impacts between planets | Relative error below 1e-12 | 2.4e-16 and 5.7e-13 |
| Mass, momentum and angular momentum in a session of 20 years with 50,061 impacts | Relative error below 1e-12 | 5.8e-15, 2.3e-13 and 6.0e-13 |
| Pericenter advance around a black hole, six orbits | Within 0.1% of theory | 0.008% |
| Innermost stable orbit | Within 0.1% of `3 rs` | 3.0007 `rs` |
| Mass and momentum when a black hole captures a body, in 200 captures from any direction | Relative error below 1e-12 | Below 1e-14 |
| Mass after 1,500 captures in some hours | Relative error below 1e-12 | 2.2e-16 |
| Where a tide tears a body apart, against `R (M/m)^(1/3)`, in seven pairs from Ceres to the black hole of the galaxy | Within 0.1% | 3.2e-6 |
| Mass and momentum when 40 stars are torn apart | Relative error below 1e-12 | 1.8e-13 |
| Angular momentum of the same stars | Relative error below 1e-12 | 2.8e-15 |
| Mass of the hole, the stream and what left, after a close passage with captures | Relative error below 1e-12 | 6.5e-14 |
| Part of a star from far away that escapes | Half | 50.1% |
| Mass of a disk that falls, at 3, 6 and 60 `rs`, against a numerical integration of its equation | Relative error below 1e-12 | 6.8e-15 |
| Mass and angular momentum when gas becomes part of a disk, in 40 cases | Relative error below 1e-12 | Below 1e-16 and 8.4e-14 |
| Mass of the stream, the disk and the hole while a star feeds a disk for 3 days | Relative error below 1e-12 | 2.2e-16 |
| Clock at rest, from 1.02 `rs` to 1,000,000 `rs`, against `sqrt(1 - rs/r)` | Within 0.1% | 2.7e-15 |
| Clock in ten turns of circular orbits, from 3.2 `rs` to 100,000 `rs`, against `sqrt(1 - 1.5 rs/r)` | Within 0.1% | 2.6e-11 |
| What a clock loses in six eccentric orbits, against an independent calculation | Within 0.1% | 2.5e-8 |

Every pull request checks the limits that have a result. `npm run test:accuracy` runs all the checks, also the long ones, and prints the results. The Accuracy workflow of GitHub does the same on demand.

**The long session** (`core/tests/test_session.c`) is the solar system with its moons, where asteroids rain on seven worlds five times a year and a body with a twentieth of the mass of the target arrives now and then. `npm run test:accuracy` runs three years of it. Small bodies attract nothing, so gravity alone changes the sum of the momentum. The test therefore adds what changes at each impact and what changes in the massive bodies between impacts. What is left is not in the collisions: with the same rains in 300 days instead of 12 years, the worst moment is 14 times smaller, as the precision of the clock is.

### Integrators alone

| Case | Result |
|---|---|
| IAS15, exact solution of Kepler's problem, 10 revolutions, eccentricities from 0 to 0.9 | Position error below 3e-13 AU |
| IAS15, eccentricity 0.99, 100 revolutions | Energy error below 1e-12 |
| IAS15, Sun, flattened planets, Pluto and 19 moons, 100 years | Energy error 4.0e-15 |
| IAS15, turn of the plane of an orbit caused by J2 and by J4 | 0.004% and 0.001% from the first-order theory |
| Leapfrog, comets around the Sun, 1,000 years, eccentricity 0.6, 0.9 and 0.98 | Energy error 1.9e-5, 1.4e-4 and 9.0e-4 |
| Leapfrog, passage at 0.009 AU from Jupiter, 200 days, compared with IAS15 | 3.2e-6 AU, and 16 times less when steps are 4 times shorter |
| Near a hole, 10 turns between 4 and 20 `rs`, tolerance of 1e-5, 1e-7, 1e-9 and 1e-11, compared with 1e-13 | Position error of 0.31, 4.8e-3, 2.9e-5 and 5.7e-8 `rs` |
| Near a hole, 100 circular turns at 3.2, 6, 30 and 250 `rs` | Energy error below 1e-7, and angle below 2e-4 of 628 radians |
| Three orbits that enter and leave the zone, 5 turns, compared with IAS15 | Exactly two changes of integrator in each turn, no jump above 2e-10 of the distance, and a difference of 3e-4 of the size of the orbit, as leapfrog alone has |
| Three passages at 20 `rs` from a hole of 10 Suns, from 0.05 AU | 2.9e-6 AU from IAS15 |

Orbits with eccentricities of 0.9 or more are therefore outside the 1e-4 limit, which applies to asteroids.

### Comparison with general relativity

`tools/reference/geodesic_reference.py` calculates paths around a black hole that does not rotate directly from general relativity, with 30 digits. It shares nothing with the core, not even the language, and does not contain the force of the model. `core/tests/test_geodesic.c` compares both, in each run of the tests, for small bodies and for massive ones, which have different integrators.

**Advance of the pericenter**, for four turns in a row. The limit is a relative error of 0.1%.

| Closest and farthest distance | Advance in each turn | Error, small bodies | Error, massive bodies |
|---|---|---|---|
| 1,000 and 3,000 `rs` | 0.361° | 4e-9 | 1e-10 |
| 50 and 100 `rs` | 8.386° | 8e-5 | 3e-12 |
| 10 and 30 `rs` | 42.623° | 1.4e-5 | 7e-12 |
| 4 and 20 `rs` | 128.488° | 3e-6 | 2e-12 |
| 2.5 and 40 `rs` | 273.328° | 2.4e-6 | 5e-12 |
| 2.1 and 200 `rs` | 492.522° | 2.5e-6 | 1.1e-11 |

**Special orbits.** They are found by letting bodies go in the simulation, without a formula.

| Orbit | How it is found | Expected | Found | Limit |
|---|---|---|---|---|
| Innermost stable | The closest circular orbit that survives a very light push, for 300 turns | 3 `rs` | 3.0007 `rs` | 0.1% |
| Marginally bound | The closest distance from which something that fell from rest, very far away, can return | 2 `rs` | 2.0000 `rs` | 0.1% |

**Whole paths**, compared at 136 points: two ellipses, a parabola, a body that turns twice at 2.02 `rs` and escapes, a fast flyby, a spiral into the hole until 1.05 `rs` and a straight fall until 1.03 `rs`. The largest difference is 4e-6 of the distance for small bodies and 1.3e-6 for massive ones.

**Frequency.** The clock of the model is wrong. A body with energy `E m c²` moves at `E` times its real speed, the same at every point of its path, so the shape does not change. In a circular orbit, `E = (1 - rs/r) / sqrt(1 - 1.5 rs/r)`:

| Distance | 3 `rs` | 4 `rs` | 6 `rs` | 10 `rs` | 20 `rs` | 50 `rs` | 100 `rs` | 1,000 `rs` |
|---|---|---|---|---|---|---|---|---|
| Frequency, compared with the real one | -5.72% | -5.13% | -3.78% | -2.38% | -1.22% | -0.50% | -0.25% | -0.025% |

The error is largest at 3 `rs`, and zero for a body that comes from rest at a large distance. The simulation agrees with these values within 1e-7.

### Comparison with REBOUND

`tools/reference/rebound_reference.py` runs REBOUND 5.2.5 from the same initial state and saves its results. Small bodies use leapfrog in this project and IAS15 in REBOUND. Planets are spheres in both.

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
| Io | 9.2e-7 AU | 8.1e-6 AU |
| Titan | 3.1e-7 AU | 2.4e-6 AU |

Compared with the size of its orbit, each moon is within 0.019% after 30 days, 0.2% after one year and 2.1% after 10 years. Before planets were flattened, Io was a quarter of a turn away after one year.

- Relativity is the largest omission for Mercury, whose perihelion advances 43 arcseconds per century.
- Moons of the giant planets still drift slowly, up to 2.1% of an orbit in 10 years. Probable causes are masses that differ slightly between ephemerides, the omitted terms and tides.

## Known limits

- Outside the black hole model, gravity is Newtonian and acts instantly. Massive bodies are points or slightly flattened spheres.
- The relativistic force is derived for light bodies around one black hole. It is not valid for two black holes of similar mass.
- Bodies have no internal structure. Tidal disruption is a rule based on distance, and the disk of a black hole is three numbers. None of them is a fluid simulation, see [Tides](#tides) and [Disk](#disk).
- Gravitational waves are not simulated.
- The deformed grid is an illustration of gravitational potential, not a solution of Einstein's equations.
