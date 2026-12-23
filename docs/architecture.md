# Architecture

## Overview

```mermaid
flowchart LR
  UI["Interface<br/>React"] -->|commands| Client["Simulation client<br/>TypeScript"]
  Client -->|messages| Worker["Web Worker"]
  Worker --> Core["Physics core<br/>C / WebAssembly"]
  Core -->|state| Worker
  Worker -->|snapshots| Client
  Client -->|interpolated positions| Renderer["Renderer<br/>Three.js"]
  Client -->|low-rate summary| UI
```

| Component | Owns | Must not |
|---|---|---|
| Physics core | Bodies, forces, time and collisions | Know about the browser or rendering |
| Web Worker | The WebAssembly instance and the simulation loop | Contain physics rules |
| Simulation client | Snapshots, interpolation and commands | Change the state directly |
| Renderer | Camera, materials, visual scale and frame loop | Decide simulation results |
| Interface | Panels, selection and user input | Run code or update state once per frame |

## Data flow

1. The renderer returns a used buffer to the worker (`client.ts`). Each buffer is a request for one more state, so the worker never gets far ahead of the screen.
2. The worker advances the core to the time of the next state and copies positions and velocities into the buffer (`runner.ts`).
3. The buffer travels back without a copy. The timeline keeps the two states around the moment on screen (`timeline.ts`).
4. For each frame, the renderer interpolates between them (`interpolate.ts`), subtracts the camera position in double precision and sends single-precision values to the graphics card.

All these files are in `web/src/sim`. `messages.ts` defines every message and the layout of a state.

**Buffers.** Five circulate: two are on screen and three are being filled or waiting. They are created once. A new one appears only when bodies are added and the old size is not enough. This design does not need `SharedArrayBuffer`, so the application can be hosted as static files without special headers.

**Interpolation.** The path between two states is a cubic curve that uses the velocities. At high speed, a moon can turn so much between two states that the curve would leave its orbit; it then moves in a straight line until the next state.

**Changes to bodies.** Identifiers, masses and radii travel in a list, only when they change. Each state says which list it belongs to, and bodies are found by their identifier when two states have different lists. A body therefore cannot appear in the place of another one, although removing a body changes the order of the arrays. After a change made by the user, the new state replaces the old one without interpolation.

**Impacts.** Each state carries the impacts that happened since the previous one, with the values of both bodies before them. The page receives them when that state reaches the screen (`Timeline.collisions`).

**Changes start from the screen.** The worker calculates up to three states in advance. It also keeps copies of the last six simulations. When the user changes a body or the speed, the worker goes back to the state on screen, applies the change and continues. States calculated before the change are recognized by an old number, `epoch`, and discarded. Either all the changes of a command are accepted or none is.

**Errors.** A rejected change leaves the simulation as it was. When the physics cannot continue, the last state stays on screen with a message, and a later change can solve the problem. The scene keeps drawing in every case. `npm run check:simulation` causes these situations in a real browser and measures the frames.

## Core interface

`core/include/geodesic/geodesic.h` is the only boundary between the core and the rest of the project.

- A flat C interface with an opaque simulation handle and no global state. Several simulations can exist at the same time.
- Bodies are massive or small, see [physics](physics.md#two-kinds-of-bodies). Each kind has one double-precision array for each value: position, velocity, mass and radius, plus the identifiers.
- Every function that can fail returns an error code and leaves the bodies unchanged.
- Body identifiers are stable and never reused in the same simulation. The place of a body in the arrays is not stable: removing one moves the last body to its place. A revision number tells when that may have happened.
- Units and constants are defined once, in the same header.
- No memory allocation during a normal simulation step.
- Collisions wait in a list inside the simulation until somebody reads them, so the core does not call the application.
- The same source builds natively for tests and to WebAssembly for the application.

The core is compiled as a standalone WebAssembly module, without the JavaScript that Emscripten can generate. `web/src/sim/core.ts` declares and loads its exports. The same source is built twice: `geodesic.wasm` uses SIMD and `geodesic-scalar.wasm` does not. Both give exactly the same results, bit by bit.

WebAssembly memory can move when it grows. Every access from JavaScript passes through `CoreMemory`, in the same file, which recreates its views when that happens.

## Frame loop

`web/src/render/engine.ts` owns the renderer, the frame loop and the measurements. React only gives it an element of the page and receives events: a report, a problem or a restart. Nothing in React runs for each frame.

A scene (`web/src/render/scene.ts`) creates its objects from a `SceneContext` and receives one `render` call for each frame. When the graphics card is lost, `suspend` lets it keep what does not belong to the card, such as its simulation. The next instance receives it as `previous`.

## Time control

`web/src/sim/clock.ts` decides how much real time passes on screen, and `web/src/ui/TimeBar.tsx` shows it ten times per second.

- **Pause** completes the state being approached, at most one frame, so that changes made during a pause start exactly from what is on screen.
- **Single step** runs what passes in one second at the chosen speed, and pauses.
- **Speed** changes the interval between states, not the steps of the integrators. Trajectories are the same bit by bit, as tested in `clock.test.ts`.
- **A hidden page** stops completely and continues from the same moment.

| Key | Action |
|---|---|
| Space | Pause or resume |
| → | Single step |
| ↑ ↓ | Faster or slower |

Dates are in barycentric dynamical time (TDB), the scale of the planet data. It is about 69 seconds ahead of UTC.

## Solar system

`web/src/scenes/system.ts` is the main scene. It has two parts:

- `web/src/universe/world.ts` holds the simulation, the clock, the camera and the places of the bodies. It does not know about the graphics card, so nothing is lost when the card fails and the image is created again.
- The scene itself draws that world and connects it with the page.

The camera is in `web/src/universe/navigator.ts`, in double precision and without any reference to the page, so tests run it frame by frame:

- **Follow**: the camera turns around a body. Distances are heights over its surface, and zoom multiplies the height, so movements become slower near the ground.
- **Horizon**: near the ground the camera looks up from the center of the body, until the horizon enters the view.
- **Travel**: `journey.ts` calculates a path that moves away, crosses and approaches at a constant apparent speed (van Wijk and Nuij, 2003). Both ends keep moving during the journey, and it takes 7 seconds at most.
- **Interrupt**: any movement of the user stops a journey. The speed of the camera fades instead of ending in one frame.
- **Avoid**: every body pushes the camera gently when it comes closer than one radius, and never lets it inside.

`input.ts` connects the mouse, the trackpad, the touch screen and the keyboard. When the system asks for less movement, the camera arrives at once.

| Input | Effect |
|---|---|
| Drag, or `W` `A` `S` `D` | Turn around the body |
| Wheel, pinch, or `+` and `-` | Change the height |
| Click on a body or its name | Travel to it |
| `0` to `9` | Travel to the Sun, a planet or Pluto |
| `H` | See the whole system |
| `/` | Search a world |
| `U` | Hide or show the interface, for clean images |
| `Esc` | Stop the journey |

The page address accepts `focus` (such as `mars`, `belt` or `asteroid-243`), `distance` (in radii of the body), `phase` (angle between the light and the camera), `azimuth` (angle of the camera, in a small world), `elevation`, `speed`, `paused=1`, `mode=real`, `colors=physical` (of the disk of a black hole), `temperature` (of the star, in kelvin), `sun=black-hole` (the Sun becomes a black hole with a disk), `encounter` (a ready-made scene, such as `giant-impact`), `count` (asteroids of `encounter=rain`, up to 1,500), `field` (views of gravity: `grid`, `sheet`, `lines` and `map`, with commas) and `lesson` (a small world that shows one idea: `one`, `two` or `orbit`, about gravity, from `web/src/universe/lessons.ts`, and `precession`, `last-orbit`, `clocks`, `torn-star`, `ring`, `belt` or `disk`, next to a black hole, from `web/src/universe/hole-scenes.ts`, and `flyby`, `capture`, `disruption` or `everything`, the experiments of the main scene).

The main scene of the black hole has its own short address, `?scene=black-hole`. It is a small world as the other ones, `heart` in `web/src/universe/heart.ts`, with three things more: an introduction, which is a `Course` with directions of the camera, a list of cameras, and a text about what is measured, calculated and artistic. During the introduction the interface is hidden. It ends alone, or with any action of the user, and it does not exist with reduced motion or when the address gives a place to the camera. Each experiment is an address too, so it starts with one click, can be shared, and starts again as a new page. `npm run check:heart` follows all of this in a real browser.

The last experiment, `everything`, has all that the application can do at the same time: the main scene, 300 asteroids that hit one world, two worlds that meet, a star that is torn apart, and the grid of gravity. Its asteroids are the `swarm` of the lesson. They belong to the scene, so they are not an edit that the user can undo. It is the complete benchmark, see [Performance](performance.md#everything-at-once).

**What a scene leaves behind.** Another quality, a saved scene or a lost graphics card create the renderer and the scene again, and only the `World` can pass from one to the next. What outlives a scene must not refer to it: the functions that `web/src/render/engine.ts` gives to a scene are created outside of the function that creates the scene, or each scene would keep the one before it in memory. `npm run check:memory` finds this kind of error.

## Interface

The page opens the solar system on Saturn, with the title over it, until the first action of the user. `web/src/ui/SceneView.tsx` starts any scene. When the scene has an `explorer`, `web/src/ui/ExplorerView.tsx` draws the interface for exploring: the list of worlds with its search (`BodyList.tsx`), the real data of the chosen one (`DetailsPanel.tsx`), time and scale. The other scenes have the technical interface.

- The asteroid belt is a place of the list, between Mars and Jupiter. The search also looks in the names and numbers of its asteroids, which are downloaded when they are first needed. The camera can follow any of them: `World.follow` gives it one of two places in the list of bodies, one for the asteroid in the center and one for the asteroid before it, so nothing else depends on the 10,000.
- The panel of an asteroid says for each value if it was measured or if this project estimates it, and where the data comes from. In real mode, the panel of the belt explains why it looks empty, with the mean distance to the closest neighbor, calculated from the simulation.
- **Guided path**: `web/src/universe/belt-tour.ts` chooses six asteroids, each one a close neighbor of the one before and with different surfaces, from their places at that moment. Any movement of the user stops it.
- **Adding and editing**: `BodyGallery.tsx` shows the types of `web/src/universe/body-types.ts`, and `BodyEditor.tsx` changes any body. Both take the place of the details. See [Changes of the user](#changes-of-the-user).
- `web/src/universe/explorer.ts` is the only thing that the interface knows about the world. It reads the camera and the simulation some times per second with timers, so React never works in the frame loop.
- Distances, speeds and the length of an orbit come from the current state of the simulation, not from a table.
- The address of the page follows the chosen world, so it can be shared.
- Panels have no blur, because it would cost GPU time in every frame. Their text has a contrast of 5.6 at least, also over a white planet.
- The typeface is Geist, included in the application. Nothing is loaded from other servers.

## Changes of the user

Bodies appear and disappear, because the user wants it or after an impact. In the core they are always packed together, so their index changes. On the page, `web/src/universe/roster.ts` gives each one a fixed place from its first moment to its last one, and every array of positions, sizes and graphics uses that place. Fragments have no place in that list. They are drawn with the asteroid belt, after its last asteroid, and only the roster and the world know them. A fragment that is heavy enough to attract others is a new moon: it gets a place, a name and a row in the list.

1. `Workshop` (`web/src/universe/workshop.ts`) reads the values of a body relative to the one that it orbits, checks the new ones with `validation.ts`, and calls `World`.
2. `World` sends the change to the worker, with the size on screen and the material of the body. The worker applies it between two steps, to the state that is on screen, and discards the ones calculated after it.
3. **Undo**: before each change, the worker keeps an exact copy of the whole simulation, up to 12 of them. Undo and redo exchange the simulation for a copy and pause, so the state is the same bit by bit. Copies share nothing.
4. `World` remembers which bodies its list had before and after each change, because the names and the appearance do not exist in the core.

An asteroid of the belt that the user changes gets its own place, and the other asteroids stay as they are. The camera follows a body that absorbs the one in the center, and goes to the planet or to the whole system when the body disappears.

A body with a mass over 1e-9 Suns, about two times Ceres, is massive and attracts the others. Its editor says on which side it is. 48 bodies can be added.

### Launching

After the user chooses a type, `Launcher` (`web/src/universe/launcher.ts`) pauses time and takes the camera to a view from above. The left button places the body; the right button and the keys still move the camera.

1. The pointer gives a point in the plane of the center of the view. **A click** starts a circular orbit: around the planet that the camera looks at, up to 0.35 Hill radii, or else around the Sun. A distance on screen next to a planet is converted to the real one, the inverse of [cinematic scale](rendering.md#cinematic-and-real-scale). **A drag** gives direction and speed: 120 pixels are the speed of a circular orbit, or next to a planet at least the escape speed at contact.
2. `World.describeNow` copies the massive bodies of the state on screen. `PathClient` sends them to **a second worker with its own core**, which nothing connects to the main simulation. `PathFinder` (`web/src/sim/preview.ts`) adds the new body there and calculates its path in parts of 30 ms, so a newer question never waits for an old answer.
3. The answer has the path, the closest pass to each body and the first impact, found with the same rules and radii as the real ones. `system.ts` draws it and `LaunchPanel.tsx` says it in numbers. In the check, the path is updated more than 50 times per second.
4. Releasing the button adds exactly the body of the last question. Time runs again if it did before, also when only an undo had stopped it, so the user can throw, undo and throw again. A pause of the user stays.

The path covers one orbit, at most 30 years. Next to a planet it covers four times the time to cross the distance, at most two years. For long paths, moons are added to their planets, except the heavy moons of the planet in the center: without the Moon as a separate body, the Earth would be 4,700 km away from its place. Asteroids are not in the path, because they attract nothing.

### Saved scenes

A saved scene is a file of JSON text with everything that is needed to continue from one moment: `web/src/universe/saved-scene.ts` writes and reads it.

| Part | Content |
|---|---|
| `format`, `version`, `natives` | `geodesic-scene`, the version of the format, now 1, and how many bodies the original list has |
| `name`, `saved`, `mode`, `speed`, `paused`, `camera`, `belt` | What the user chose, and how many asteroids the belt had at the start |
| `members`, `formed`, `debris` | Names, looks, places in the list and sizes on screen. A body of the original system is only its name |
| `clockNames` | Names of the bodies that have a clock, also of those that disappeared |
| `streams` | The bodies that tides tore apart, with their size, temperature and age. Files from before the tides do not have them |
| `turns`, `marks` | Orientation of the worlds that an impact changed, and the heat and marks on them |
| `holes` | Which black hole bends light (its identifier, or 0 for the one that looks largest), the colors of the disks, and whether the distances are marked. Files from before version 1.0 do not have it. How much larger the user made a hole is in its member, `enlarged` |
| `snapshot` | The simulation: time, limits, seed, next identifier, losses, and for each body its position, velocity, mass, radius, shape, spin and material, the clocks that travel with some of them and the disks of the black holes. Older files have no clocks or disks |

Numbers of the simulation are the bytes of their arrays in base64, so not a single bit is lost. With 10,000 asteroids the file has 1.6 MB.

- **Saving** goes from `World.save()` to `SimulationClient.save()` and the worker, which reads the state on screen (`snapshot.ts`). The core restarts its integrators at that moment, see [Saved scenes](physics.md#saved-scenes).
- **Opening** first checks every value of the file, and then creates another `World` with its own worker, where the core checks it again. Only when it is complete does the engine replace the scene, with the same path as a change of quality (`SceneContext.replace`). If anything fails before that, the scene on screen has not noticed.
- **The list** is in IndexedDB, in this browser (`web/src/ui/scene-store.ts`). Nothing goes to a server.

The history of edits, and light and dust that are in the air, are not saved.

A change that older pages cannot read increases `FORMAT_VERSION`. The page then has to convert the older versions, or say that it cannot.

The scenes that are ready to watch are not files. `encounters.ts` calculates where a body has to be to hit its target, and `?encounter=<id>` opens one: `giant-impact`, `asteroid`, `destruction`, `rain`, `comet`, `star` or `black-hole`.

## Technical view

The scenes `solar-system` and `stress` show the physics directly, without final graphics. They stay available as a diagnostic tool. `web/src/scenes/technical.ts` draws them and `web/src/ui/InspectorPanel.tsx` shows the numbers, ten times per second.

- The numbers of a body come from the last state of the core, without interpolation. **Copy exact values** copies them with every digit.
- **Conservation error** compares energy, momentum and angular momentum of the massive bodies with the start. Momentum is compared with the sum of the momentum of each body, because the total is close to zero. A change made by the user is a new start.
- Orbits and trails are relative to the body that each one orbits: the heavier body with the strongest tide on it.

These options of the page address choose the initial view:

| Option | Meaning |
|---|---|
| `focus`, `select` | Body followed by the camera and selected body, as in `focus=jupiter&select=io` |
| `distance`, `azimuth`, `elevation` | Place of the camera, in AU and degrees |
| `speed` | Days per second |
| `bodies` | Number of asteroids, up to 20,000 |
| `encounter` | An impact that starts with the page, only in the main scene: `giant-impact`, `asteroid`, `destruction`, `rain` or `comet`. See `web/src/universe/encounters.ts` |
| `budget`, `simd=0` | Milliseconds of physics for each state, and the build without SIMD |

## When the computer cannot keep up

The physics may use 8 ms for each state. The core works in small parts and the worker checks the clock between them. When the requested speed does not fit, the state is sent with the time that was reached, and simulated time advances more slowly. States still represent the same real time, so the motion stays smooth. The steps of the integrators do not change, and neither does the accuracy.

## Repository layout

Directories are created by the issues that need them.

```text
core/            C physics core
  include/       public interface
  src/           implementation
  tests/         native tests and their reference data
web/             browser application
  src/sim/       worker, client and snapshots
  src/universe/  places of the bodies, camera and input of the main scene
  src/render/    scene, materials and effects
  src/perf/      measurements, overlay and benchmark
  src/ui/        React interface
  src/scenes/    ready-made scenes
tools/
  assets/        scripts that create textures and shapes
  data/          scientific data import
  reference/     comparisons with external simulators
  *.mjs          build, lint and browser scripts
docs/            documentation
```

## Publishing

The site is <https://vinihcrosa.github.io/geodesic/>, in GitHub Pages. Each change in `main` runs the `CI` workflow. When the core and the web application pass, the same build that was tested is published. A failed check leaves the previous version online.

The build uses relative addresses, so it works from any directory. The only complete addresses are the ones that other sites read to show a link, in `web/index.html`, with `web/public/preview.jpg`. GitHub Pages compresses code and WebAssembly. Textures are already compressed, and the largest version of each one is only downloaded when the camera approaches that body.

`npm run check:site -- --url=https://vinihcrosa.github.io/geodesic/` visits the published site as a new user.
