# Contributing

## How work is organized

- Each phase of the [roadmap](docs/roadmap.md) is a milestone.
- Each issue is one deliverable with its goal, scope and acceptance criteria.
- An issue is ready to start when everything under "Depends on" is closed.
- The last issue of each phase is its review. The next phase starts after that review is approved.
- Phase reviews are decided by the maintainers, following delegation by the project owner. The review issue records the evidence and the reasoning.

## Labels

| Label | Meaning |
|---|---|
| `area: physics` | C core and numerical models |
| `area: rendering` | Three.js, shaders and visual quality |
| `area: interface` | React panels and interaction |
| `area: assets` | Models, textures and scientific data |
| `area: tooling` | Build, CI, benchmarks and deployment |
| `type: prototype` | Answers a question; its code may be discarded |
| `type: review` | Closes a phase |
| `high risk` | May force a change of plan |

## Pull requests

1. Branch from `main` as `<issue number>-<short-name>`.
2. Keep each pull request to one issue and link it with `Closes #<number>`.
3. **Pull requests that touch anything graphical require screenshots** of the running application: 3D scene, shaders, assets, effects or interface.
   - Cover the main states and angles, with a caption for each. Add before and after images when changing something that exists.
   - Capture only the application page, for example with `npm run screenshot`.
   - Store the images in the `pr-media` branch, under `pr-<number>/`, and embed them with `raw.githubusercontent.com` addresses that contain the commit SHA. `tools/publish-media.sh` does this. That branch is never merged.
4. Include before and after measurements for changes that affect performance.
5. Update the documentation in the same pull request when behavior or a decision changes.

The [CI workflow](.github/workflows/ci.yml) must pass before a merge. It runs the same commands listed in the README: native tests with and without sanitizers, the WebAssembly build, type checking, linting, tests and the production build. It does not measure performance, because shared machines have no stable graphics card.

The checks in a browser run on your computer. They use the Chromium of Playwright and never the installed Chrome: run `npm run browser` once.

## Ground rules

- The C core knows nothing about JavaScript, the browser or rendering.
- React never updates once per frame.
- A new approximation must be described in [docs/physics.md](docs/physics.md) or [docs/rendering.md](docs/rendering.md).
- Every third-party asset or piece of code is added to [CREDITS.md](CREDITS.md) in the same pull request.
- REBOUND is licensed under GPL-3.0. Use it only as an external reference for results. Do not copy its code.
