# Geodesic

A gravity simulator for the browser: a living solar system, thousands of asteroids, collisions, and a black hole that really bends light.

> **Status: planning.** There is no runnable code yet. Work starts with [Phase 0](docs/roadmap.md).

In general relativity, a *geodesic* is the path that light and free-falling bodies follow through curved spacetime. This project is about making those paths visible.

## What it will do

- Simulate stars, planets, moons and at least 10,000 asteroids in real time.
- Let you create bodies, launch them, and watch them merge, bounce or shatter.
- Show the gravitational field and a 3D picture of curved spacetime.
- Simulate motion near a black hole with relativistic effects.
- Render the black hole with its shadow, photon ring, accretion disk and distorted background.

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

## Documentation

- [Roadmap](docs/roadmap.md): phases and what finishes each one
- [Architecture](docs/architecture.md): components, data flow and repository layout
- [Physics](docs/physics.md): models, integrators, units and limits
- [Rendering](docs/rendering.md): scale, materials, asteroids and the black hole
- [Decisions](docs/decisions.md): what was chosen and why
- [Contributing](CONTRIBUTING.md): how work is organized

Tasks live in [issues](https://github.com/vinihcrosa/geodesic/issues), grouped by phase in [milestones](https://github.com/vinihcrosa/geodesic/milestones?direction=asc&sort=title).

## License

Code is released under the [MIT License](LICENSE). Third-party assets and code keep their own licenses, listed in [CREDITS.md](CREDITS.md).
