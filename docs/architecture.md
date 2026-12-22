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

1. The interface sends a command, such as "add body" or "set time speed".
2. The worker queues it and applies it between two simulation steps.
3. The core advances to the requested time.
4. The worker copies the state into a transferable buffer and sends it as a snapshot.
5. The client keeps the two latest snapshots and interpolates between them for each frame.
6. The renderer subtracts the camera position in double precision, then sends single-precision values to the GPU.

Transferable buffers return to the worker for reuse, which avoids allocating memory for each snapshot. Five buffers circulate: two are on screen and three are being filled or waiting. Returning a buffer is also the request for the next snapshot, so the worker never gets ahead without limit. `web/src/sim/timeline.ts` implements this. This design does not need `SharedArrayBuffer`, so the application can be hosted as static files without special headers.

## Core interface

`core/include/geodesic/geodesic.h` is the only boundary between the core and the rest of the project.

- A flat C interface with an opaque simulation handle and no global state. Several simulations can exist at the same time.
- Bodies are massive or small, see [physics](physics.md#two-kinds-of-bodies). Each kind has one double-precision array for each value: position, velocity, mass and radius, plus the identifiers.
- Every function that can fail returns an error code and leaves the bodies unchanged.
- Body identifiers are stable and never reused in the same simulation. The place of a body in the arrays is not stable: removing one moves the last body to its place. A revision number tells when that may have happened.
- Units and constants are defined once, in the same header.
- No memory allocation during a normal simulation step.
- The same source builds natively for tests and to WebAssembly for the application.

The core is compiled as a standalone WebAssembly module, without the JavaScript that Emscripten can generate. `web/src/sim/core.ts` declares and loads its exports. The same source is built twice: `geodesic.wasm` uses SIMD and `geodesic-scalar.wasm` does not. Both give exactly the same results, bit by bit.

WebAssembly memory can move when it grows. JavaScript therefore recreates its views after any call that may allocate memory.

## When the computer cannot keep up

The worker has a time budget. When a requested speed does not fit in it, simulated time advances more slowly and the interface shows the achieved speed. The integration error limits do not change.

## Repository layout

Directories are created by the issues that need them.

```text
core/            C physics core
  include/       public interface
  src/           implementation
  tests/         native tests and their reference data
web/             browser application
  src/sim/       worker, client and snapshots
  src/render/    scene, materials, camera and effects
  src/perf/      measurements, overlay and benchmark
  src/ui/        React interface
  src/scenes/    ready-made scenes
tools/
  assets/        Blender scripts
  data/          scientific data import
  reference/     comparisons with external simulators
  *.mjs          build, lint and browser scripts
docs/            documentation
```
