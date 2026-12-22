# Performance

How to measure the application so that results can be compared between versions. The targets are in the [roadmap](roadmap.md#reference-computer).

## Live overlay

Open a scene and press **Performance**, or add `overlay=1` to the address. It shows medians of the last two seconds:

| Value | Meaning |
|---|---|
| FPS, Frame | Interval between consecutive frames, as delivered by the browser |
| Frame p99 | One in a hundred frames took longer than this |
| Main thread | JavaScript executed for each frame, including the commands sent to the graphics card |
| GPU | From the start of the first GPU pass of the frame to the end of the last one |
| Physics | Calculation time in the worker for the state of each frame |

A value that the browser cannot provide appears as `unavailable`, and as `null` in reports. It is never reported as zero.

While the overlay is hidden, the application uses a frame loop without any instrumentation. No timer, query or page update runs.

## Benchmark

The benchmark follows a fixed camera path for a fixed time and then produces a report. The same seed always creates the same scene.

```sh
npm run benchmark -- --scene=calibration
```

The command makes a production build, opens it three times in the installed Google Chrome with a temporary profile, prints the results and saves them as JSON in `bench-results/`. It stops with an error if Chrome uses software rendering or a graphics interface different from the requested one.

| Option | Default | Meaning |
|---|---|---|
| `--scene` | `calibration` | Scene identifier, as in the page address |
| `--runs` | `3` | Number of runs, each in a new browser |
| `--backend` | `webgpu` | `webgpu` or `webgl` |
| `--quality` | `high` | `low`, `medium` or `high` |
| `--size` | `3024x1964` | Page size in physical pixels. The default is the full screen of the reference computer |
| `--duration`, `--warmup` | `15`, `3` | Seconds measured, and seconds ignored before that |
| `--seed` | `1` | Seed of the scene |
| `--params` | none | Other options of the scene, as in `"bodies=20000&simd=0"` |
| `--uncapped` | off | Draws as fast as possible instead of following the screen |
| `--headed` | off | Shows the browser window |

A benchmark can also run in an open browser, for example on another computer: `?scene=calibration&benchmark=1`. The report can be downloaded at the end.

### Rules for comparable results

1. Connect the computer to power, close heavy programs and run nothing else during the measurement.
2. Compare only reports with the same scene, resolution, quality, graphics interface, seed and duration.
3. Check that three consecutive runs have medians within 5% of each other. If not, something else is using the computer.
4. Say in the result which mode was used, capped or uncapped.

### Capped and uncapped

Both modes are needed because they answer different questions.

- **Capped** (default) shows what the user sees. The 60 FPS target is checked here. The GPU time is only indicative in this mode: with idle time between frames, the graphics card lowers its clock, so the same work appears slower and varies between runs.
- **Uncapped** keeps the graphics card at full speed. Use it to compare the GPU cost of two versions and to know how much margin exists.

### Precision

- Browsers round `performance.now()` to 0.1 ms on pages without special isolation, so main-thread and physics times have that resolution.
- WebGPU timestamps are rounded to 0.1 ms by Chrome.
- Chrome without a window delivers 60 frames per second. With `--headed`, frames follow the refresh rate of the screen.

## Reference results

Apple M3 Pro with 14 GPU cores, Chrome 159, 3024×1964 rendered, "High" quality. Times are the median of each run in milliseconds.

| Scene | Mode | Frame | GPU | Main thread | Largest difference between medians |
|---|---|---|---|---|---|
| Calibration, WebGPU | Capped | 16.7, 16.7, 16.7 | 5.5, 3.9, 5.6 | 0.6 | Frame 0% |
| Calibration, WebGPU | Uncapped | 1.6, 1.6, 1.6 | 2.1, 2.1, 2.1 | 1.0–1.1 | Frame 0%, GPU 0% |

### Physics core

`node tools/measure-core.mjs`, in Node.js, without a browser. The Sun, eight planets and Ceres, which attract every small body. One step is one day.

| Small bodies | With SIMD | Without SIMD | Days that fit in 8 ms, with SIMD |
|---|---|---|---|
| 10,000 | 0.183 ms | 0.319 ms | 43 |
| 20,000 | 0.376 ms | 0.635 ms | 21 |

A step costs 1.8 times more than in the prototype of Phase 0, because it also measures how fast the situation of each body changes, to detect close encounters.

### Asteroid prototype

Four physics steps for each frame.

| Bodies | Mode | FPS | Frame p99 | GPU median | Main thread | Physics median / p99 |
|---|---|---|---|---|---|---|
| 10,000 | Capped, 3 runs | 60.0 | 16.8 | 7.5–9.6 | 1.8–2.0 | 1.2–1.5 / 3.5 |
| 20,000 | Capped, 2 runs | 59.9–60.0 | 16.8 | 6.7–8.2 | 2.3–2.4 | 2.3–3.2 / 5.6 |
| 10,000 | Uncapped, 2 runs | 291–292 | 9.5 | 3.9 | 3.1 | 0.4 / 0.6 |
| 20,000 | Uncapped, 1 run | 241 | 13.0 | 4.4 | 3.6 | 0.9 / 1.0 |
| 10,000, WebGL 2 | Uncapped, 1 run | 130 | 10.4 | See the black hole | 7.4 | 0.4 / 0.6 |
| 10,000, WebGL 2 | Capped, 2 runs | 60.0 | 16.8 | 13.4–16.2 | 2.3 | 1.6 / 3.6 |

Time of one physics step, measured alone in the worker:

| Bodies | Without SIMD | With SIMD | Gain |
|---|---|---|---|
| 10,000 | 0.195 ms | 0.101 ms | 1.9 times |
| 20,000 | 0.395 ms | 0.205 ms | 1.9 times |

With the same 8 ms budget and 40 steps for each frame, 10,000 bodies take 5.8 ms (p99 8.0 ms).

### Black hole prototype

Full resolution, 100% on each axis. The camera makes a full turn between 30 and 9 `rs`.

| Mode | FPS | Frame median / p99 | GPU median | Main thread |
|---|---|---|---|---|
| WebGPU, capped, 3 runs | 59.9–60.0 | 16.7 / 16.8 | 6.8–7.7 | 1.1–1.2 |
| WebGL 2, capped, 2 runs | 60.0 | 16.7 / 16.8 | 13.3–13.6 | 1.0–1.1 |
| WebGPU, uncapped, 2 runs | 164–167 | 6.0–6.1 / 12.9–13.4 | 6.5–6.8 | 5.7–5.8 |
| WebGL 2, uncapped, 2 runs | 134–138 | 7.3–7.4 / 8.8–10.0 | See below | 7.1–7.2 |

In uncapped mode the main thread also waits for the graphics card, so its time is not the cost of the JavaScript. On WebGL 2 the GPU timer then reads 19 ms for frames that are delivered every 7.3 ms, because it includes the wait behind earlier frames. The frame interval is the useful value there.

At 60% resolution (1814×1178), uncapped, one run: WebGPU 402 FPS with a GPU median of 2.8 ms, and WebGL 2 354 FPS.
