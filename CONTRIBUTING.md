# Contributing

## How work is organized

- Each phase of the [roadmap](docs/roadmap.md) is a milestone.
- Each issue is one deliverable with its goal, scope and acceptance criteria.
- An issue is ready to start when everything under "Depends on" is closed.
- The last issue of each phase is its review. The next phase starts after that review is approved.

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
3. Include a screenshot or short recording for visual changes.
4. Include before and after measurements for changes that affect performance.
5. Update the documentation in the same pull request when behavior or a decision changes.

## Ground rules

- The C core knows nothing about JavaScript, the browser or rendering.
- React never updates once per frame.
- A new approximation must be described in [docs/physics.md](docs/physics.md) or [docs/rendering.md](docs/rendering.md).
- Every third-party asset or piece of code is added to [CREDITS.md](CREDITS.md) in the same pull request.
- REBOUND is licensed under GPL-3.0. Use it only as an external reference for results. Do not copy its code.
