# Geodesic

[![CI](https://github.com/vinihcrosa/geodesic/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/vinihcrosa/geodesic/actions/workflows/ci.yml)

A gravity simulator for the browser: a living solar system, thousands of asteroids, collisions, and a black hole that really bends light.

**[Open the simulator](https://vinihcrosa.github.io/geodesic/)**: nothing to install. It needs a computer with a recent browser.

[![A black hole that bends the light of its disk, with worlds and asteroids around it](https://raw.githubusercontent.com/vinihcrosa/geodesic/4562595db31557c5bbcc8df046a3fe248a997600/pr-140/v1-heart.jpg)](https://vinihcrosa.github.io/geodesic/?scene=black-hole)

**[Fly to the black hole](https://vinihcrosa.github.io/geodesic/?scene=black-hole)** or **[watch one minute of it](https://github.com/vinihcrosa/geodesic/releases/download/v1.0.0/geodesic-1.0.mp4)** (video, 48 MB).

| | |
|---|---|
| ![A star behind the black hole, whose light becomes a ring](https://raw.githubusercontent.com/vinihcrosa/geodesic/4562595db31557c5bbcc8df046a3fe248a997600/pr-140/v1-ring.jpg) | ![Everything at once: impacts, a falling star, and the grid of gravity around the hole](https://raw.githubusercontent.com/vinihcrosa/geodesic/4562595db31557c5bbcc8df046a3fe248a997600/pr-140/v1-everything.jpg) |
| ![The impact that made the Moon](https://raw.githubusercontent.com/vinihcrosa/geodesic/4562595db31557c5bbcc8df046a3fe248a997600/pr-140/v1-impact.jpg) | ![Saturn, with the shadow of its rings](https://raw.githubusercontent.com/vinihcrosa/geodesic/4562595db31557c5bbcc8df046a3fe248a997600/pr-140/v1-saturn.jpg) |
| ![The Earth in the grid of gravity](https://raw.githubusercontent.com/vinihcrosa/geodesic/4562595db31557c5bbcc8df046a3fe248a997600/pr-140/v1-grid.jpg) | ![The Sun as a black hole, with a disk](https://raw.githubusercontent.com/vinihcrosa/geodesic/4562595db31557c5bbcc8df046a3fe248a997600/pr-140/v1-sun.jpg) |
| ![Vesta among its neighbors in the asteroid belt](https://raw.githubusercontent.com/vinihcrosa/geodesic/e59f118895ed807e347a86af20675e5ac73c55d8/pr-106/medium.jpg) | ![The Earth, with the interface](https://raw.githubusercontent.com/vinihcrosa/geodesic/db8f65a4d151d2a11cc3951b27ae19a96cb019ab/pr-96/earth.jpg) |

Every image comes from the application.

**Ready to watch:** [the Sun becomes a black hole](https://vinihcrosa.github.io/geodesic/?scene=system&sun=black-hole), [the impact that made the Moon](https://vinihcrosa.github.io/geodesic/?scene=system&encounter=giant-impact), [the end of the dinosaurs](https://vinihcrosa.github.io/geodesic/?scene=system&encounter=asteroid), [a planet is destroyed](https://vinihcrosa.github.io/geodesic/?scene=system&encounter=destruction), [a rain of asteroids](https://vinihcrosa.github.io/geodesic/?scene=system&encounter=rain), [a broken comet](https://vinihcrosa.github.io/geodesic/?scene=system&encounter=comet), [a star that passes by](https://vinihcrosa.github.io/geodesic/?scene=system&encounter=star) and [a black hole that crosses the solar system](https://vinihcrosa.github.io/geodesic/?scene=system&encounter=black-hole).

**[The heart of the galaxy](https://vinihcrosa.github.io/geodesic/?scene=black-hole):** a black hole of 4.3 million Suns with its disk, worlds and 10,000 asteroids, and four experiments: [a star flies by](https://vinihcrosa.github.io/geodesic/?scene=system&lesson=flyby), [nothing comes back](https://vinihcrosa.github.io/geodesic/?scene=system&lesson=capture), [a star feeds the hole](https://vinihcrosa.github.io/geodesic/?scene=system&lesson=disruption) and [everything at once](https://vinihcrosa.github.io/geodesic/?scene=system&lesson=everything).

**Next to a black hole:** [an orbit that turns](https://vinihcrosa.github.io/geodesic/?scene=system&lesson=precession), [the last stable orbit](https://vinihcrosa.github.io/geodesic/?scene=system&lesson=last-orbit), [two clocks](https://vinihcrosa.github.io/geodesic/?scene=system&lesson=clocks), [a star torn apart](https://vinihcrosa.github.io/geodesic/?scene=system&lesson=torn-star) and [a disk that fades](https://vinihcrosa.github.io/geodesic/?scene=system&lesson=disk).

**Understand gravity:** [one star](https://vinihcrosa.github.io/geodesic/?scene=system&lesson=one), [two equal stars](https://vinihcrosa.github.io/geodesic/?scene=system&lesson=two), [an orbit](https://vinihcrosa.github.io/geodesic/?scene=system&lesson=orbit), and the grid around [the whole system](https://vinihcrosa.github.io/geodesic/?scene=system&focus=system&field=grid), [the Earth](https://vinihcrosa.github.io/geodesic/?scene=system&focus=earth&distance=16&elevation=22&field=grid), [Jupiter](https://vinihcrosa.github.io/geodesic/?scene=system&focus=jupiter&distance=16&elevation=22&field=grid) and [the Sun](https://vinihcrosa.github.io/geodesic/?scene=system&focus=sun&distance=16&elevation=22&field=grid).

> **[Version 1.0](https://github.com/vinihcrosa/geodesic/releases/tag/v1.0.0) is complete**, with every phase of the [roadmap](docs/roadmap.md). You can travel between the Sun, the planets, Pluto and 19 moons, which attract each other from their real positions on 1 January 2026, and visit 10,000 real asteroids. You can add planets, stars and black holes, throw them at each other, watch them merge, bounce or break, undo it, and save or share the scene. Press `G` to see gravity as a grid, a sheet, lines or a map.

In general relativity, a *geodesic* is the path that light and free-falling bodies follow through curved spacetime. This project is about making those paths visible.

## What it does

- Simulate stars, planets, moons and at least 10,000 asteroids in real time.
- Let you create bodies, launch them, and watch them merge, bounce or shatter.
- Show the gravitational field with lines, a map and a 3D grid that contracts toward the masses.
- Simulate motion near a black hole with relativistic effects.
- Render the black hole with its shadow, photon ring, accretion disk and distorted background.

What is not exact is written in [Physics](docs/physics.md#where-it-is-not-exact) and [Rendering](docs/rendering.md), and on the page next to what it concerns.

## Principles

1. **Beautiful by default.** People should want to keep looking at it.
2. **Honest physics.** Approximations are documented and visible to the user.
3. **Never trade accuracy for speed silently.** If the computer cannot keep up, simulated time slows down.
4. **Smooth first.** The target is 60 FPS on an Apple M3 Pro, with quality levels for simpler computers.

## Two ways to see it

| | Cinematic (default) | Real |
|---|---|---|
| Masses and orbits | Real | Real |
| Body sizes | Enlarged | Real |
| Moon distances on screen | Spread out, so moons stay outside enlarged planets | Real |
| Collisions | Based on the visible size | Based on the real size |

## Technology

| Part | Choice |
|---|---|
| Physics | C11, compiled to WebAssembly with Emscripten, running in a Web Worker |
| Rendering | Three.js `WebGPURenderer` and TSL, with its WebGL 2 fallback |
| Interface | React, TypeScript and Vite |
| Assets | Blender for asteroid shapes, public scientific data for orbits |

## Run it

### Installation

| Tool | Version | macOS | Linux |
|---|---|---|---|
| [Node.js](https://nodejs.org) | 22.12 or later (tested with the version in `.node-version`) | `brew install node@22` | [nodejs.org](https://nodejs.org) |
| [CMake](https://cmake.org) | 3.25 or later | `brew install cmake` | `apt install cmake` |
| Clang | any version with C11 | `xcode-select --install` | `apt install clang` |
| [Emscripten](https://emscripten.org/docs/getting_started/downloads.html) | the version in `.emscripten-version` | `brew install emscripten` or emsdk | emsdk |

To install the exact Emscripten version with emsdk:

```sh
git clone https://github.com/emscripten-core/emsdk
cd emsdk
./emsdk install 6.0.1
./emsdk activate 6.0.1
source ./emsdk_env.sh
```

Then, in this repository:

```sh
npm ci
npm run dev
```

Open the address that Vite prints, usually <http://localhost:5173>. Choose a world in the list, drag to look around and scroll to approach. **Add a body** (N) puts a new planet, star or asteroid in the system, and **Edit** (E) changes any of them. The bookmark (⌘ S or Ctrl S) saves the scene, opens another one, and has collisions that are ready to watch. The button `?` shows the keys. Technical scenes are in the menu under the name of the application.

The checks and benchmarks that open the application use the test browser of Playwright, which is another application than the Chrome of the computer. Install it once, and again when `playwright-core` changes:

```sh
npm run browser
```

### Commands

| Command | What it does |
|---|---|
| `npm run dev` | Builds the C core and starts the development server |
| `npm run core` | Rebuilds the C core. Run it after changing C code: an open page reloads by itself |
| `npm run build` | Production build in `web/dist` |
| `npm run preview` | Serves the production build |
| `npm run browser` | Installs the browser of the checks and benchmarks |
| `npm test` | Native C tests, then the web tests. No browser needed |
| `npm run test:sanitize` | Native C tests with memory and undefined-behavior checks |
| `npm run test:accuracy` | Every accuracy check, also the long ones, with its results. About one minute |
| `npm run lint` | Format, ESLint and the Clang static analyzer |
| `npm run typecheck` | TypeScript |
| `npm run format` | Formats C and TypeScript |
| `npm run benchmark` | Measures a scene in Chromium, see [Performance](docs/performance.md) |
| `npm run check` | Runs all the checks below with one build. About ten minutes |
| `npm run check:black-hole` | Compares the drawn black hole with direct integration of light paths |
| `npm run check:holes` | Checks in Chromium that a black hole can take the place of the Sun, its disk, its size, and scenes with two of them |
| `npm run check:heart` | Checks in Chromium the main scene of the black hole: its introduction, its image, its cameras and its experiments |
| `npm run check:simulation` | Checks in Chromium the time control, the selection of bodies, and that slow or failed physics never freezes the page |
| `npm run check:scales` | Checks in Chromium that images stay still and in order at any distance, and that the scene survives the loss of the graphics card |
| `npm run check:camera` | Checks in Chromium that journeys between planets are smooth and can be interrupted, and that a followed body stays in place |
| `npm run check:site` | Checks in Chromium that the site works from the path of the project, with every file and within the download budget. With `--url`, checks the published one |
| `npm run check:quality` | Checks in Chromium the quality levels, and that the resolution adapts to a slow graphics card and then stays constant |
| `npm run check:interface` | Checks in Chromium that the interface works with only the keyboard or only the mouse, and that it does not slow the scene down |
| `npm run check:editing` | Checks in Chromium that bodies can be added, launched, changed and removed, that the path of a launch follows the pointer, and that a very heavy star never freezes the page |
| `npm run check:collisions` | Checks in Chromium that giant impacts, the destruction of a planet and a hundred impacts within a second never freeze the page, and that their light and dust respect the quality level |
| `npm run check:field` | Compares the gravity that the graphics card draws with the one of the C core, on both graphics interfaces |
| `npm run check:saving` | Checks in Chromium that a saved scene opens again and continues with the same bits, and that wrong files explain their problem |
| `npm run check:memory` | Opens scenes, changes them and measures the memory for an hour, or for `-- --minutes=5`. It is not part of `npm run check` |
| `npm run screenshot` | Captures the running application, see `tools/screenshot.mjs` |

## Documentation

- [Roadmap](docs/roadmap.md): phases and what finishes each one
- [Architecture](docs/architecture.md): components, data flow and repository layout
- [Physics](docs/physics.md): models, integrators, units and limits
- [Rendering](docs/rendering.md): scale, materials, asteroids and the black hole
- [Performance](docs/performance.md): how to measure and compare results
- [Decisions](docs/decisions.md): what was chosen and why
- [Contributing](CONTRIBUTING.md): how work is organized

Tasks live in [issues](https://github.com/vinihcrosa/geodesic/issues), grouped by phase in [milestones](https://github.com/vinihcrosa/geodesic/milestones?direction=asc&sort=title).

## License

Code is released under the [MIT License](LICENSE). Third-party assets and code keep their own licenses, listed in [CREDITS.md](CREDITS.md).
