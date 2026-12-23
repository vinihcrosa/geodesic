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

The benchmark uses a constant resolution, without adaptation. It follows a fixed camera path for a fixed time and then produces a report. The same seed always creates the same scene.

```sh
npm run benchmark -- --scene=calibration
```

The command makes a production build, opens it three times in the Chromium of Playwright (`npm run browser` installs it) with a temporary profile, prints the results and saves them as JSON in `bench-results/`. It stops with an error if the browser uses software rendering or a graphics interface different from the requested one.

| Option | Default | Meaning |
|---|---|---|
| `--scene` | `calibration` | Scene identifier, as in the page address |
| `--runs` | `3` | Number of runs, each in a new browser |
| `--backend` | `webgpu` | `webgpu` or `webgl` |
| `--quality` | `high` | `low`, `medium`, `high` or `ultra` |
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
- WebGPU timestamps are rounded to 0.1 ms by Chromium.
- Chromium without a window delivers 60 frames per second. With `--headed`, frames follow the refresh rate of the screen.

## Problems of the physics

`npm run check:simulation` tests the time control and the selection of bodies, and opens the asteroid scene with slow physics, an excessive speed, a collision that stops the core and a core that cannot be downloaded. It fails if any frame takes more than 50 ms or if a click has no quick answer. Reference: 60 FPS in every case, and the longest frame took 26 ms, also when each state needed 400 ms. With a requested speed of 274 years per second, the achieved one was 6.5 years per second.

## Reference results

Apple M3 Pro with 14 GPU cores, 3024×1964 rendered, "High" quality. Times are the median of each run in milliseconds. The results until Phase 5 are from the installed Chrome 159, and the later ones from the Chromium of Playwright, see [the change of browser](#change-of-browser).

| Scene | Mode | Frame | GPU | Main thread | Largest difference between medians |
|---|---|---|---|---|---|
| Calibration, WebGPU | Capped | 16.7, 16.7, 16.7 | 5.5, 3.9, 5.6 | 0.6 | Frame 0% |
| Calibration, WebGPU | Uncapped | 1.6, 1.6, 1.6 | 2.1, 2.1, 2.1 | 1.0–1.1 | Frame 0%, GPU 0% |

### Physics core

`node tools/measure-core.mjs`, in Node.js, without a browser. Ten massive bodies, which attract every small body. One step is one day.

| Small bodies | With SIMD | Without SIMD | Days that fit in 8 ms, with SIMD |
|---|---|---|---|
| 10,000 | 0.183 ms | 0.319 ms | 43 |
| 20,000 | 0.376 ms | 0.635 ms | 21 |

Looking for collisions between all the bodies adds, for each step:

| Small bodies | With SIMD | Without SIMD |
|---|---|---|
| 10,000 | 0.33 ms | 0.38 ms |
| 20,000 | 1.07 ms | 1.26 ms |

In the solar system with its moons and 10,000 asteroids, which is the scene of the application, it adds 0.5 ms to the 2.5 ms of each day. The limit of Phase 4 is 2 ms.

Around a black hole of 4.3 million Suns, with every body in a circular orbit between 3.5 and 60 horizon radii, and in one plane, which is the worst case for collisions. A turn of the last stable orbit takes 35 minutes.

| Small bodies | Collisions | Work for one of those turns | One piece of work, median | Turns per second that fit in 8 ms per frame |
|---|---|---|---|---|
| 1,000 | Ignored | 1.1 ms | 1.5 ms | 447 |
| 1,000 | Found | 3.8–5.0 ms | 4.9 ms | 95–125 |
| 10,000 | Ignored | 14 ms | 9 ms | 34 |
| 10,000 | Found | 57 ms | 35 ms | 8 |

With one of those turns in each second, 1,000 bodies need less than 0.1 ms of each frame, and 10,000 need 1 ms on average. With 10,000 bodies and collisions, one piece of work is longer than the 8 ms of a frame, so the state for a few frames is calculated later than the others. The screen shows states that were calculated in advance, so this is only visible at speeds close to the limit.

A step costs 1.8 times more than in the prototype of Phase 0, because it also measures how fast the situation of each body changes, to detect close encounters.

### Quality levels

The solar system uncapped, GPU median in milliseconds. "Low" has to use at most half of "High".

| View | WebGPU, Low | WebGPU, High | Ratio | WebGL 2, Low | WebGL 2, High | Ratio |
|---|---|---|---|---|---|---|
| Camera path | 1.25 | 2.82 | 44% | 2.22 | 16.93 | 13% |
| Close to the Earth | 2.36 | 8.06 | 29% | 3.99 | 30.62 | 13% |
| Close to Saturn | 1.05 | 2.75 | 38% | 2.11 | 19.35 | 11% |

On WebGL 2, uncapped GPU times count frames that overlap, so they are longer than the interval between frames (6.6, 11.3 and 7.8 ms in High). By interval, the ratios are 35%, 27% and 22%.

Four samples per pixel are almost free on WebGPU, where the graphics card resolves them in its own memory (2.8 ms with or without them). On WebGL 2 they take almost half of the frame: 6.7 ms with them, 3.6 ms without them. This explains most of the difference between both interfaces.

With the frame limit, "Ultra" gives 59.8 FPS on the camera path and 60.0 close to the Earth on WebGPU. There the GPU needs 13.4 ms.

### Technical view

| Scene | Mode | FPS | Frame p99 | GPU median | Main thread | Physics median / p99 |
|---|---|---|---|---|---|---|
| Solar system, 29 bodies | Capped, 2 runs | 60.0 | 16.8 | 3.4–3.7 | 1.7–1.8 | 0.3–0.4 / 0.7 |
| Stress, 10,010 bodies | Capped, 2 runs | 60.0 | 16.8 | 4.1–4.5 | 1.9–2.0 | 0.3 / 1.2 |
| Solar system | Uncapped, 1 run | 542 | 6.7 | 2.3 | 1.3 | 0.1 / 0.3 |
| Stress | Uncapped, 1 run | 525 | 6.3 | 2.4 | 1.5 | 0.2 / 1.0 |
| Stress, WebGL 2 | Capped, 1 run | 59.8 | 16.8 | 11.5 | 2.1 | 0.4 / 1.7 |

The default speeds were used: 4 and 10 days per second. Moons need many short steps, so the solar system reached at most about 300 days per second when this was measured. The flattening of planets reduces it to about 200. Without moons, 10,000 small bodies reach 6.5 years per second.

### Solar system

The main scene, 29 bodies. The camera travels from the Sun to the Earth and to Saturn, so the complete textures are loaded during the measurement.

| Mode | FPS | Frame median / p99 | GPU median / p99 | Main thread |
|---|---|---|---|---|
| WebGPU, capped | 60.0 | 16.7 / 16.8 | 6.6 / 11.1 | 1.9 |
| WebGL 2, capped | 60.0 | 16.7 / 16.8 | 13.5 / 21.1 | 2.1 |
| WebGPU, uncapped | 346 | 2.8 / 9.0 | 3.5 / 4.4 | 2.5 |

The Earth from 2 to 1.08 radii, where it covers the page, with `--params=focus=earth`:

| Mode | FPS | Frame median / p99 | GPU median / p99 |
|---|---|---|---|
| WebGPU, capped | 60.0 | 16.7 / 16.8 | 8.6 / 11.5 |
| WebGL 2, capped | 60.0 | 16.7 / 16.8 | See below |
| WebGPU, uncapped | 138 | 7.4 / 16.3 | 8.0 / 9.2 |
| WebGL 2, uncapped | 85 | 11.8 / 14.2 | See below |

On WebGL 2 the GPU timer includes the wait behind earlier frames, as in the black hole prototype. The interval between uncapped frames is the real cost.

The Sun, in the same views, with `--params=focus=sun`: 60.0 FPS in both modes. Uncapped, 2.2 ms per frame on WebGPU (GPU 2.7 ms) and 7.9 ms on WebGL 2.

Saturn and its rings, with `--params=focus=saturn`: 60.0 FPS in both modes. Uncapped, 2.1 ms per frame on WebGPU (GPU 2.6 ms) and 8.2 ms on WebGL 2.

After the change to real stars (#23), the same journey gives 60.0 FPS in both modes, and uncapped 2.6 ms per frame on WebGPU and 6.9 ms on WebGL 2.

The first image is ready after 0.6 s on WebGPU and 0.8 s on WebGL 2, from a local server. With the complete textures of the first world, the opening view downloads 5.4 MB. The shapes and orbits of the belt (Phase 3) raise it to 19.2 MB. The limit is 25 MB, checked by `npm run check:site`.

### Asteroid belt

The solar system with 10,000 asteroids in "High" quality, one run of each case. "Journey" is the path of the table above. "Inside" goes from 40 to 1.3 radii of Vesta and back, with `--params=focus=asteroid-4`.

| View | Mode | FPS | Frame median / p99 | GPU median / p99 | Main thread | Physics |
|---|---|---|---|---|---|---|
| Journey | WebGPU, capped | 60.0 | 16.7 / 16.8 | 6.0 / 9.3 | 3.2 | 0.3 |
| Journey | WebGL 2, capped | 60.0 | 16.7 / 16.8 | 13.6 / 23.6 | 3.3 | 0.3 |
| Journey | WebGPU, uncapped | 328 | 2.8 / 15.1 | 3.0 / 9.3 | 2.5 | 0.1 |
| Journey | WebGL 2, uncapped | 131 | 6.5 / 27.6 | See above | 5.9 | 0.2 |
| Inside | WebGPU, capped | 60.0 | 16.7 / 16.8 | 8.0 / 11.7 | 3.0 | 0.3 |
| Inside | WebGL 2, capped | 60.0 | 16.7 / 16.8 | 13.5 / 18.8 | 3.3 | 0.4 |
| Inside | WebGPU, uncapped | 406 | 2.3 / 8.2 | 2.8 / 3.9 | 2.0 | 0.1 |
| Inside | WebGL 2, uncapped | 136 | 7.1 / 21.4 | See above | 6.6 | 0.2 |

#### The cost of WebGL 2

Before #71, WebGL 2 needed about twice the time of WebGPU for the same image. The view is "Inside", one run of 4 or 5 seconds for each change:

| Change | WebGL 2, GPU median, capped | WebGL 2, frame, uncapped |
|---|---|---|
| None | 14.5 | 7.4 |
| Without resolving the depth of the four samples, which nobody reads | 13.0 | 6.7 |
| Also two samples instead of four | 11.7 | Not measured |
| Also no samples | 10.5 (depth still resolved) | 3.7 |
| Depth not resolved, four samples and no bloom | 6.6 | 5.6 (depth still resolved) |
| Depth not resolved, four samples and the new bloom, two runs | 6.6–7.5 | 5.7–6.0 |

- `BloomNode` makes twelve passes. A quarter of its pixels gave almost the same time, so the number of passes is what costs. The timer of the browser measures each pass, with the wait behind the one before, so part of the difference is not real work. The time without a limit of frames shows the real one: 7.4 to 5.9 ms.
- The invalidation of buffers that Three.js offers for WebGL 2 made it slower, so it is not used.
- The final results, two runs of 6 seconds, at 60 FPS, with the median of the GPU in ms:

| View | WebGL 2 before | WebGL 2 | WebGPU before | WebGPU |
|---|---|---|---|---|
| Journey | 13.6 | 6.6–7.2 | 6.0 | 6.5 |
| Inside | 13.5 | 6.7–7.3 | 8.0 | 6.3–6.9 |

With a limit of 60 FPS the clock of the card changes, so the times of WebGPU are not precise. Uncapped, inside the belt, both versions need 2.8 ms of GPU, and a frame 1.9 ms instead of 2.0–2.1.

#### Ground of the asteroids

The craters, stones and dust of #32 cost the most when an asteroid covers the page. Runs of 6 seconds at 60 FPS, with the GPU time in ms, median / p99:

| View | WebGPU | WebGL 2 |
|---|---|---|
| Inside, without the ground (#71) | 6.3–6.9 / 8.8 | 6.7–7.3 / 8.2 |
| Inside, first version | 7.3 / 15.8 | 10.4 / 33.3 |
| Inside, final version | 6.9–8.6 / 9.9–11.9 | 7.7–9.8 / 11.9–12.3 |
| Bennu, from 2 to 1.2 radii | 8.2 / 12.3 | 10.8 / 11.4 |

- The final version ends empty and distant cells early, and reads the noise 12 times instead of 17.
- On WebGL 2, the first asteroid with a shape stopped the image for 0.2 s, because the driver translates a shader in its first draw. Now the first frame of the scene draws an asteroid without size.

#### Results of Phase 3

The complete solar system on the version of #33, with 10,000 and 20,000 asteroids. "Belt" is the view of the whole belt, with `--params=focus=belt`. Three capped runs of 8 seconds in each row. The values are the lowest and the highest of the three runs.

| Asteroids | View | Mode | FPS | GPU median | GPU p99 | Main thread median | Physics median |
|---|---|---|---|---|---|---|---|
| 10,000 | Journey | WebGPU | 60.0 | 5.1–5.3 | 9.4–11.6 | 2.7–2.9 | 0.3 |
| 10,000 | Inside | WebGPU | 59.6–60.0 | 6.2–7.5 | 10.4–11.5 | 2.3–2.7 | 0.2–0.3 |
| 10,000 | Belt | WebGPU | 60.0 | 5.2–5.8 | 9.6–11.4 | 2.5–2.8 | 0.3 |
| 10,000 | Journey | WebGL 2 | 59.9–60.0 | 6.6–6.9 | 11.3–12.3 | 2.5–2.7 | 0.2–0.3 |
| 10,000 | Inside | WebGL 2 | 59.9–60.0 | 7.8–8.2 | 12.4–13.9 | 2.4–2.5 | 0.2–0.3 |
| 10,000 | Belt | WebGL 2 | 60.0 | 6.4–7.4 | 11.4–12.0 | 2.5–2.7 | 0.2–0.3 |
| 20,000 | Journey | WebGPU | 59.9–60.0 | 5.0–6.0 | 9.1–10.4 | 2.8–3.0 | 0.3–0.4 |
| 20,000 | Inside | WebGPU | 60.0 | 6.4–8.7 | 10.3–12.5 | 2.7–3.2 | 0.3–0.5 |
| 20,000 | Belt | WebGPU | 60.0 | 6.0–6.8 | 11.3–12.2 | 3.0–3.1 | 0.4–0.5 |
| 20,000 | Journey | WebGL 2 | 60.0 | 7.1–9.0 | 12.8–28.1 | 2.5–2.9 | 0.3–0.4 |
| 20,000 | Inside | WebGL 2 | 60.0 | 8.6–8.9 | 13.1–13.3 | 2.4–2.6 | 0.3 |
| 20,000 | Belt | WebGL 2 | 59.9–60.0 | 6.8–6.9 | 11.9–13.0 | 2.7–2.8 | 0.3–0.4 |

- In the 36 runs, 30 had no late frame and five had one, of 33 ms. One run, inside the belt with 10,000 asteroids on WebGPU, had a frame of 50 ms.
- The main thread passes its budget of 4 ms in the slowest 5% of the frames, with up to 4.6 ms, also with 10,000 asteroids (up to 4.1 ms).
- The GPU times of three equal runs differ by up to 36%, because the clock of the card changes with the frame limit. The frames themselves do not differ.

Without the limit of frames, one run of 8 seconds:

| Asteroids | View | WebGPU, FPS | WebGPU, frame median / p99 | WebGL 2, FPS | WebGL 2, frame median / p99 |
|---|---|---|---|---|---|
| 10,000 | Journey | 388 | 2.1 / 13.0 | 157 | 5.6 / 20.6 |
| 10,000 | Inside | 284 | 2.3 / 12.9 | 119 | 7.3 / 31.2 |
| 20,000 | Journey | 365 | 2.3 / 13.1 | 153 | 5.9 / 24.4 |
| 20,000 | Inside | 262 | 2.7 / 23.1 | 120 | 7.4 / 16.0 |

The second 10,000 asteroids cost 0.2–0.4 ms of a WebGPU frame. Without the limit, WebGL 2 stopped once in each journey, for 0.54 and 0.31 s. It did not happen in the 18 capped runs, so the cause was not investigated.

#### Results of Phase 4

The version of #42, "High", 3024×1964, three capped runs of each case. The values are the lowest and the highest of the three. The impacts start with the page: `--params="encounter=giant-impact"`. The stress scene is a rain of 1,000 asteroids of 20 km on the Earth, without a pause: `--params="encounter=rain&count=1000"`.

| Scene | Mode | FPS | GPU median | GPU p99 | Main thread median | Physics median |
|---|---|---|---|---|---|---|
| Journey, 10,000 asteroids | WebGPU | 60.0 | 5.2–5.6 | 9.6–10.2 | 2.9–3.2 | 0.2–0.3 |
| Journey, 10,000 asteroids | WebGL 2 | 60.0 | 6.5–7.1 | 12.1–12.2 | 2.9–3.1 | 0.2–0.3 |
| The Earth, close | WebGPU | 60.0 | 7.7–8.1 | 9.9–10.7 | 2.6–2.8 | 0.2–0.3 |
| The Earth, close | WebGL 2 | 60.0 | 10.4–10.7 | 12.4–12.5 | 2.3–2.8 | 0.2–0.3 |
| Giant impact | WebGPU | 60.0 | 5.3–6.6 | 10.2–11.6 | 3.1–3.2 | 0.3 |
| Giant impact | WebGL 2 | 60.0 | 6.5–6.8 | 13.8–14.1 | 3.3 | 0.3–0.6 |
| A planet is destroyed | WebGPU | 60.0 | 6.3–6.6 | 9.8–12.1 | 3.3–3.5 | 0.2–0.3 |
| A planet is destroyed | WebGL 2 | 60.0 | 8.6–8.9 | 10.6–11.6 | 3.3–3.6 | 0.3 |
| Stress, about 1,800 impacts in 28 s | WebGPU | 59.2–60.0 | 7.8–9.0 | 16.1–17.9 | 3.6–3.7 | 11.4–12.8 |
| Stress, about 1,800 impacts in 28 s | WebGL 2 | 60.0 | 10.8–11.1 | 13.1–22.2 | 3.3 | 11.9–12.7 |

- **The stress scene never freezes.** On the page as a user opens it, for 33 seconds with 2,400 impacts, the longest frame was 29 ms on WebGPU and 36 ms on WebGL 2, both while the scene started. In three earlier runs on each, next to other busy programs, the longest one was 96 ms.
- Physics needs more time than a frame has, so simulated time goes at 2 to 3 hours per second instead of the 6 that the scene asks for. The page says so.
- With 2,000 asteroids, more than the page can draw at the same time, the fixed resolution of the benchmark gives 58.0–59.2 FPS on WebGPU and 57.9–58.6 FPS on WebGL 2, with one frame of 67 ms on each. `count` therefore ends at 1,500.
- An impact does not change the cost of the rest: the journey and the Earth are as fast as in Phase 3.
- The first scene downloads 21.0 MB with its complete textures. The limit is 25 MB.

### Results of Phase 5

The version of #47, "High", 3024×1964, three capped runs of 5 s of each case. The grid, the sheet, the lines and the map are visible at the same time, which is the most expensive combination. The values are the lowest and the highest of the three runs, in ms. The address has `field=grid,sheet,lines,map`.

| Case | FPS | GPU, median | GPU, 95% | Main thread, median | Physics, median |
|---|---|---|---|---|---|
| Journey, WebGL 2 | 60.0 | 9.4–9.6 | 12.1–12.5 | 2.8 | 0.2 |
| The Earth, close, WebGL 2 | 60.0 | 11.2–11.3 | 13.7–13.9 | 2.0–2.2 | 0.2 |
| A star passes by, WebGL 2 | 60.0 | 8.5–9.0 | 9.0–10.1 | 2.3 | 4.6 |
| Giant impact, WebGL 2 | 59.8–60.0 | 11.0 | 12.9 | 2.4–2.6 | 0.2 |
| Journey, WebGPU | 60.0 | 7.4–7.5 | 9.2–9.8 | 2.7–3.0 | 0.2 |
| The Earth, close, WebGPU | 59.4–60.0 | 9.0–10.2 | 10.9–11.9 | 2.4–2.6 | 0.2 |
| A star passes by, WebGPU | 59.8–60.0 | 7.4–9.1 | 8.8–12.1 | 2.3–2.4 | 4.3–4.5 |
| Giant impact, WebGPU | 59.8–60.0 | 9.2–10.2 | 11.2–12.7 | 2.6–2.7 | 0.2 |

What each view adds next to the Earth on WebGL 2, the most expensive place, in three runs of each:

| Views | GPU, median |
|---|---|
| None | 10.3–10.5 |
| Grid | 10.2–10.4, no measurable cost |
| Lines | 11.2–11.3 |
| All four | 11.2–11.3 |

- **Every median is inside the budget of 12 ms, and the 95% of some cases is not.** The slowest 5% of the frames of the Earth on WebGL 2 needs 13.7–13.9 ms. It is still less than the 16.7 ms of a frame, so none is late. Without views it is 11.1–11.2 ms.
- The first version of the lines cost 2 ms on WebGL 2, and all four views had a median of 12.5–12.7 ms, over the budget. The two passes that calculate the lines now run in alternate frames, and each step goes through the bodies two times and not three.
- The physics of the passing star has its 95% at 9 ms, over its 8 ms, with the views and without them. It has its own thread, so frames do not wait for it.
- The most lines at the same time follow the quality: 240 in "Low", 420 in "Medium" and 640 in the others.
- Nothing is downloaded for the views.

### Change of browser

The checks and benchmarks now open the Chromium of Playwright, version 161, and not the installed Chrome. It uses the same graphics card: at 3024×1964, WebGL 2 says "ANGLE Metal Renderer: Apple M3 Pro", and the adapter of WebGPU is "apple, metal-3" and not a fallback.

The Earth, close, with all the views, three capped runs of 5 s, as in Phase 5:

| Graphics interface | | FPS | GPU, median | GPU, 95% | Main thread, median |
|---|---|---|---|---|---|
| WebGPU | Chrome 159, Phase 5 | 59.4–60.0 | 9.0–10.2 | 10.9–11.9 | 2.4–2.6 |
| WebGPU | Chromium 161 | 60.0 | 8.3–8.5 | 10.4–10.6 | 1.5–1.8 |
| WebGL 2 | Chrome 159, Phase 5 | 60.0 | 11.2–11.3 | 13.7–13.9 | 2.0–2.2 |
| WebGL 2 | Chromium 161 | 60.0 | 11.2–11.3 | 13.3–13.4 | 1.7 |

**The change of browser costs nothing.** The first runs with Chromium gave a median of 11.3–11.5 ms on WebGPU, and of 21.6–26.8 ms and 59.2 FPS on WebGL 2. Other applications of the computer were using from 49% to 62% of the graphics card at that moment, and the GPU time includes the wait for them. The rows above were measured later, when the others used 0–7% of it.

### Tides

The version of #52, "High", 3024×1964, one capped run of 25 s of each case on Chromium, from the approach until long after the disruption. Times are median, 95% and 99%, in ms.

| Case | FPS | GPU | Main thread | Physics |
|---|---|---|---|---|
| A star torn apart, WebGPU | 60.0 | 5.6, 9.9, 10.9 | 1.3, 2.1, 3.4 | 0.1, 2.1, 4.9 |
| A star torn apart, WebGL 2 | 60.0 | 10.2, 13.9, 14.5 | 1.2, 2.0, 2.5 | 0.1, 1.6, 4.9 |
| A black hole crosses the solar system, WebGPU | 60.0 | 6.1, 9.7, 11.5 | 4.3, 5.6, 6.0 | 0.5, 10.1, 87 |
| A black hole crosses the solar system, WebGL 2 | 60.0 | 8.3, 12.4, 16.2 | 3.9, 4.4, 4.7 | 0.4, 8.8, 88 |

- `--params="lesson=torn-star"` and `--params="encounter=black-hole"`. `npm run check:tides` checks both at 1440×900.
- **The physics of the visitor passes its budget of 8 ms for a moment.** It tears four moons and Jupiter in two hours of simulated time, and each one starts 3,000 bodies. The time bar then says "Only 24 minutes / s", for example. Frames do not wait, and the clock never stands still for more than 0.3 s. Before the massive bodies were calculated once for each moment, and before a step that is too long was divided at once by what it needs, the same hours took 5.8 times more work, and the clock stood still for 3 s.

### Disk of a black hole

The version of #54, "High", 3024×1964, one capped run of 25 s of each case. Times are median, 95% and 99%, in ms.

| Case | FPS | GPU | Main thread | Physics |
|---|---|---|---|---|
| A scene with a disk, WebGPU | 60.0 | 4.3, 6.4, 7.2 | 1.6, 2.0, 2.5 | 0.0, 0.1, 0.2 |
| A scene with a disk, WebGL 2 | 60.0 | 6.8, 15.9, 20.5 | 1.6, 2.4, 2.8 | 0.0, 0.1, 0.2 |
| The gas of a star feeds a disk, WebGPU | 60.0 | 5.4, 9.4, 10.6 | 3.0, 3.7, 3.9 | 0.3, 0.5, 1.3 |
| The gas of a star feeds a disk, WebGL 2, two runs | 59.8 and 60.0 | 7.0–7.6, 16.3–16.8, 18.6–19.4 | 2.9–3.0, 3.6–3.7, 4.0–4.4 | 0.3, 0.4–0.5, 1.3–1.4 |
| The same without the image of the disk, WebGL 2 | 60.0 | 8.2, 15.6, 17.6 | 2.9, 3.7, 4.6 | 0.3, 0.5, 1.7 |

- `--params="lesson=disk"` and `--params="lesson=torn-star&speed=0.00046"`. `npm run check:disk` checks both at 1440×900.
- **The image of the disk is not visible in the times**: the differences with and without it are smaller than the ones between two runs. The high 95% on WebGL 2 is there without it too. With so little work, the card lowers its clock, and the same frame takes longer.

### Results of Phase 6

The version of #55, "High", 3024×1964, three capped runs of each case in Chromium 161: 20 s of the torn star, 25 s of the disk that it feeds and of the visitor, and 5 s of the others. The values are the lowest and the highest of the three runs, in ms.

| Case | FPS | GPU, median | GPU, 95% | Main thread, median | Physics, median | Physics, 95% |
|---|---|---|---|---|---|---|
| An orbit that turns, WebGPU | 60.0 | 5.9–6.2 | 7.3–7.4 | 1.7–1.9 | 0.0–0.1 | 0.2 |
| An orbit that turns, WebGL 2 | 60.0 | 6.4–7.2 | 11.9–12.0 | 1.5–1.8 | 0.0–0.1 | 0.1–0.2 |
| The last stable orbit, WebGPU | 60.0 | 4.2–4.3 | 4.3 | 1.9–2.0 | 0.0–0.1 | 0.2 |
| The last stable orbit, WebGL 2 | 60.0 | 6.7–6.8 | 7.1–7.7 | 1.9–2.0 | 0.0–0.1 | 0.1–0.2 |
| Two clocks, WebGPU | 60.0 | 4.2–4.3 | 4.3 | 1.8–1.9 | 0.0 | 0.1–0.2 |
| Two clocks, WebGL 2 | 60.0 | 6.7–6.8 | 7.2–7.3 | 1.8–1.9 | 0.0–0.1 | 0.1–0.2 |
| A star torn apart, WebGPU | 60.0 | 6.2–6.4 | 7.7–10.5 | 2.4–2.7 | 0.2 | 4.6–5.7 |
| A star torn apart, WebGL 2 | 60.0 | 6.8–8.3 | 11.8–14.5 | 2.4 | 0.3 | 4.3–5.2 |
| Its gas feeds a disk, WebGPU | 60.0 | 5.9–6.4 | 7.3–8.0 | 3.0 | 0.3 | 0.5–0.6 |
| Its gas feeds a disk, WebGL 2 | 60.0 | 6.5–6.7 | 9.0–15.0 | 2.7–2.9 | 0.2–0.3 | 0.4 |
| A disk that fades, WebGPU | 60.0 | 3.8–4.3 | 5.0–6.0 | 1.6–1.8 | 0.0 | 0.1 |
| A disk that fades, WebGL 2 | 60.0 | 6.6–6.9 | 7.5–9.5 | 0.3 | 0.0 | 0.1 |
| A black hole crosses the solar system, WebGPU | 60.0 | 5.6–6.6 | 11.4–11.7 | 4.6–4.8 | 0.5 | 1.6–10.1 |
| A black hole crosses the solar system, WebGL 2 | 60.0 | 7.2–8.2 | 11.9–18.1 | 4.2–4.7 | 0.4–0.6 | 9.8–11.6 |
| The Earth with every view of gravity, WebGPU | 60.0 | 9.9–10.0 | 10.9–11.1 | 1.3–1.4 | 0.1 | 0.2–0.3 |
| The Earth with every view of gravity, WebGL 2 | 60.0 | 11.0 | 13.1 | 1.2 | 0.1 | 0.2 |

- **Every median is inside the budgets of 12 ms for the graphics card and 8 ms for the physics.** The physics of the visitor passes its budget in the 5% of the pieces of work in which it tears Jupiter and its moons apart. Time then goes slower on the page, and the frames do not wait.
- **The rows of the Earth and of the fading disk on WebGL 2 are a second measurement**, with 0–3% of the graphics card in use by other programs. In the first one others were using it: the Earth on WebGL 2 had a median of 11.6–12.2 ms with 59.6–60.0 FPS, and one run of the disk 58.8 FPS.
- The Earth is as fast as in [Phase 5](#results-of-phase-5): the physics of black holes costs nothing in a scene without one.

### Asteroid prototype

This scene of Phase 0 was replaced by the belt in #33. Its measurements stay for comparison.

The Sun, eight planets, Pluto and 10,000 asteroids at 4 days per second.

| Mode | FPS | Frame p99 | GPU median | Main thread | Physics median / p99 |
|---|---|---|---|---|---|
| Capped, 2 runs | 60.0 | 16.8 | 6.2–9.7 | 2.0–2.2 | 0.3 / 1.0–1.2 |
| Uncapped, 1 run | 284 | 9.9 | 3.9 | 3.1 | 0.1 / 0.4 |

- A simulated day takes 0.20 ms in the worker, measured alone.
- Physics uses 0.3 ms for each frame, instead of 1.2–1.5 ms in Phase 0, because its steps no longer follow the frames. Most frames only read positions inside a step.
- Five buffers are created at the start and none after that.

### Bent sky

The lens of the main scene alone, with the camera at 20 horizon radii in front of the center of the galaxy (`--scene=system --params="lesson=clocks&azimuth=80&elevation=2&distance=20"`):

| Interface | FPS | GPU, median, p95, p99 (ms) | Main thread, median, p95 (ms) |
|---|---|---|---|
| WebGPU | 60.0 | 4.3, 4.9, 5.2 | 1.9, 3.1 |
| WebGL 2 | 60.0 | 7.2, 9.8, 10.8 | 1.8, 3.1 |

### Bright disk

The scene of the disk (`--params="lesson=disk"`), with all its images:

| Interface | FPS | GPU, median, p95, p99 (ms) | Main thread, median, p95 (ms) |
|---|---|---|---|
| WebGPU | 60.0 | 6.5, 7.4, 8.3 | 2.1, 2.6 |
| WebGL 2 | 60.0 | 6.7, 7.1, 7.6 | 2.2, 2.7 |
| WebGPU, from 9 `rs`, where the disk fills the page | 60.0 | 6.9, 9.0, 9.8 | 2.0, 2.5 |
| WebGL 2, from 9 `rs` | 60.0 | 6.8, 8.7, 9.3 | 2.0, 2.6 |

### Bodies behind a black hole

Eight worlds, one of them a star, with their two images (`--params="lesson=ring"`):

| Interface | FPS | GPU, median, p95, p99 (ms) | Main thread, median, p95 (ms) |
|---|---|---|---|
| WebGPU | 60.0 | 7.2, 9.8, 11.5 | 2.4, 3.5 |
| WebGL 2 | 60.0 | 6.8, 8.0, 8.6 | 2.8, 4.2 |

### Small bodies next to a black hole

10,000 asteroids and the disk (`--params="lesson=belt"`), and the gas of a torn star (`--params="lesson=torn-star"`):

| Interface | FPS | GPU, median, p95, p99 (ms) | Main thread, median, p95 (ms) |
|---|---|---|---|
| WebGL 2, belt | 60.0 | 7.2, 9.5, 11.6 | 3.1, 4.8 |
| WebGPU, belt | 60.0 | 7.5, 11.4, 12.8 | 2.9, 4.7 |
| WebGL 2, inside the belt, from 24 `rs` | 60.0 | 7.3, 10.2, 12.4 | 3.1, 4.8 |
| WebGPU, inside the belt | 60.0 | 7.6, 12.0, 13.8 | 3.0, 4.6 |
| WebGL 2, torn star | 60.0 | 8.3, 11.0, 12.0 | 2.9, 4.7 |
| WebGPU, torn star | 60.0 | 6.8, 9.8, 11.5 | 3.1, 4.9 |

The physics of the belt needs 1.2 ms in the median and 30 ms in its slowest 1%, in its own thread.

### Main scene of the black hole

The disk, 10,000 asteroids, six worlds and their paths (`--scene=black-hole`), and its experiments (`--scene=system --params="lesson=disruption"`), with the limit of 60 FPS:

| Interface | FPS | GPU, median, p95, p99 (ms) | Main thread, median, p95 (ms) |
|---|---|---|---|
| WebGL 2, introduction | 60.0 | 7.7, 9.8, 10.9 | 3.8, 4.5 |
| WebGPU, introduction | 60.0 | 10.7, 13.3, 14.0 | 3.4, 4.1 |
| WebGL 2, first view after 24 s | 60.0 | 14.9, 15.3, 15.5 | 2.1, 2.7 |

The last line is not more work. The card lowers its clock after about 20 s, until a frame just fits. The older scene of the disk alone does the same (14.1 ms on WebGPU). Without the limit (`--uncapped`), at 3024×1964 with the quality "High":

| Scene | WebGL 2, FPS | WebGPU, FPS |
|---|---|---|
| Disk alone, for comparison | 144 | |
| Main scene, first view | 144 | 239 |
| A star flies by, behind the hole | 148 | 240 |
| Nothing comes back, during the whirl | 153 | 279 |
| A star feeds the hole, while the disk grows | 132 | 238 |

So a frame of the main scene needs about 7 ms on WebGL 2 and 4 ms on WebGPU, and the worlds, the belt and the paths add almost nothing to the disk. When the gas of the torn star falls, 1 frame in 100 waits longer (59.8 FPS during those seconds).

The solar system with 10,000 asteroids and a black hole with a disk in the place of the Sun (`--params="sun=black-hole"`), with the limit of 60 FPS, three runs. The values are the lowest and the highest, in ms:

| Case | FPS | GPU median, 95%, 99% | Main thread median, 99% |
|---|---|---|---|
| WebGL 2 | 60.0 | 8.3–9.1, 11.2–12.1, 12.3–12.9 | 4.3–4.4, 5.4–5.7 |
| WebGPU | 60.0 | 6.6–8.3, 10.4–13.2, 11.1–15.0 | 4.1–4.2, 4.8–5.2 |

### Everything at once

The complete benchmark: the main scene of the black hole with its disk and 10,000 asteroids, 300 asteroids that hit one world, two worlds that meet, a star that is torn apart, and the grid and lines of gravity. See [decision 43](decisions.md#43-the-complete-benchmark-is-a-scene-that-anybody-can-open).

```sh
npm run benchmark -- --scene=system --params="lesson=everything&field=grid,lines" --duration=30 --backend=webgl
```

"High", 3024×1964, three capped runs of 30 s. The values are the lowest and the highest, in ms:

| | Target | WebGL 2 | WebGPU |
|---|---|---|---|
| FPS | 60 | 60.0 | 60.0 |
| Frame, 99% | Below 25 | 16.8 | 16.8 |
| GPU, median | 12 | 8.6–8.7 | 10.0–10.8 |
| GPU, 95% and 99% | | 12.8–13.5, 15.9–16.5 | 17.3–17.6, 22.3–22.9 |
| Main thread, median | 4 | 3.1–3.5 | 3.5–3.6 |
| Main thread, 95% | | 6.1–6.3 | 6.1–6.3 |
| Physics, median | 8 | 0.5–0.6 | 0.5–0.7 |
| Physics, 95% | | 38–39 | 35–39 |

- **The physics passes its budget while asteroids arrive**, because each impact next to the hole ends a step early. It has its own thread, so no frame waits: time goes slower, and the time bar says it ("Only 8.64 minutes / s").
- The GPU times of a capped run include a lower clock of the card, see [Capped and uncapped](#capped-and-uncapped). A few frames of WebGPU needed more than 16.7 ms, and none of them arrived late.

The same scene with each quality level, one run of 20 s:

| Level | WebGL 2: FPS, frame 99%, GPU median and 95% | WebGPU |
|---|---|---|
| Low | 60.0, 16.8, 6.9 and 8.6 | 60.0, 16.8, 6.8 and 10.2 |
| Medium | 60.0, 16.8, 8.2 and 15.0 | 60.0, 16.8, 8.1 and 14.8 |
| High | 60.0, 16.8, 8.6 and 10.4 | 60.0, 16.8, 8.9 and 14.8 |
| Ultra | **59.2, 33.3**, 15.9 and 31.3 | 60.0, 16.8, 11.8 and 15.7 |

"Ultra" on WebGL 2 loses about one frame in 70. It draws twice the pixels of the screen, and is meant for pictures and faster cards. "Auto" never chooses it.

**The cost of the black hole follows the level.** The main scene without the limit of 60 FPS, at 3024×1964:

| | Low | Medium | High | Ultra |
|---|---|---|---|---|
| WebGL 2, FPS | 491 | 224 | 153 | 83 |
| WebGPU, FPS | 625 | 386 | 286 | 162 |

**The margin of "Low".** The scene with everything, uncapped, "Low", on WebGL 2 and WebGPU: 443 and 439 FPS at 1920×1080, 312 and 325 at 3840×2160, and 115 and 137 at 7680×4320, which has 16 times the pixels of the first one. So 1920×1080 needs about a seventh of a frame on this computer. **No computer with slower integrated graphics was available**, so this says how much margin there is, and does not prove that such a computer is fast enough. It is a part of [#97](https://github.com/vinihcrosa/geodesic/issues/97).

### Memory of a long session

`npm run check:memory`: one page for an hour, which opens two saved scenes in turns (everything at once, and the solar system around a black hole), travels, changes the views of gravity, adds a star and undoes it. 96 cycles, so 192 scenes, on each interface. The means of each quarter of the hour, in MB:

| | WebGL 2 | WebGPU | Limit |
|---|---|---|---|
| Objects of the page | 285, 289, 292, 300 | 291, 287, 291, 297 | |
| The same, growth in an hour | 20 (7%) | 14 (5%) | 10% |
| Process of the page | 1,125, 1,159, 1,234, 1,212 | 1,183, 1,248, 1,255, 1,219 | |
| Process of the graphics card | 245, 250, 265, 260 | 185, 189, 192, 188 | |

- **Before this measurement, each opened scene kept 67 MB**, and three minutes were enough to go from 352 to 1,243 MB. See [What a scene leaves behind](architecture.md).
- What is left is about 15 KB for each opened scene. The lowest values of each eight cycles go from 270 to 276 MB in the hour, and most of it is in the first third.

### Black hole prototype

This version was replaced in Phase 7, and its scene no longer exists.

Full resolution, 100% on each axis. The camera makes a full turn between 30 and 9 `rs`.

| Mode | FPS | Frame median / p99 | GPU median | Main thread |
|---|---|---|---|---|
| WebGPU, capped, 3 runs | 59.9–60.0 | 16.7 / 16.8 | 6.8–7.7 | 1.1–1.2 |
| WebGL 2, capped, 2 runs | 60.0 | 16.7 / 16.8 | 13.3–13.6 | 1.0–1.1 |
| WebGPU, uncapped, 2 runs | 164–167 | 6.0–6.1 / 12.9–13.4 | 6.5–6.8 | 5.7–5.8 |
| WebGL 2, uncapped, 2 runs | 134–138 | 7.3–7.4 / 8.8–10.0 | See below | 7.1–7.2 |

In uncapped mode the main thread also waits for the graphics card, so its time is not the cost of the JavaScript. On WebGL 2 the GPU timer then reads 19 ms for frames that are delivered every 7.3 ms, because it includes the wait behind earlier frames. The frame interval is the useful value there.

With the real stars of #23, uncapped, one run: 5.5 ms per frame on WebGPU (GPU 6.0 ms) and 7.0 ms on WebGL 2.

At 60% resolution (1814×1178), uncapped, one run: WebGPU 402 FPS with a GPU median of 2.8 ms, and WebGL 2 354 FPS.

### Impacts

Complete solar system with 10,000 asteroids in "High" quality, 1440×900, from the first impact. `npm run check:collisions` measures it.

| Case | WebGPU | WebGL 2 |
|---|---|---|
| Impact as the one that made the Moon, 63 fragments and 7,900 particles, 5 s | 60.1 FPS, longest frame 22 ms | 60.1 FPS, 24 ms |
| Destruction of Mars, 120 large fragments and 3,600 particles, 5 s | 60.1 FPS, 20 ms | 60.0 FPS, 25 ms |
| One asteroid of 10 km on the Earth, seen from close, 300 particles, 4 s | 60.1 FPS, 20 ms | 60.1 FPS, 21 ms |
| 100 asteroids that reach the Earth together, 10 s | 60.0 FPS, 22 ms. The first 100 impacts in 1.1 s | 60.0 FPS, 21 ms. The first 100 in 1.0 s |

Most particles during the same rain, 5 s, with each quality level:

| Level | Limit | WebGPU | WebGL 2 |
|---|---|---|---|
| Low | 1,500 | 1,413, 60.1 FPS, longest frame 22 ms | 1,403, 60.1 FPS, 22 ms |
| Medium | 4,000 | 2,459, 60.0 FPS, 21 ms | 2,612, 60.1 FPS, 23 ms |
| High | 8,000 | 3,958, 59.8 FPS, 35 ms | 3,843, 60.1 FPS, 21 ms |
| Ultra | 14,000 | 5,855, 60.1 FPS, 22 ms | 5,721, 60.1 FPS, 21 ms |

**The first impact on a new computer.** On WebGL 2, with shaders that the system had never translated, the first impact stopped the image for 133–172 ms in nine of nine runs, and for 302 ms with every processor core and the graphics card in use. This explains the failures of `npm run check:collisions` that earlier reviews could not repeat: 56.5 FPS once, and 56.6 when it was reproduced. Now the first image prepares them, and the longest frame is 37–42 ms. WebGPU never had this pause. An earlier run also had one frame of 211 ms with "Low" on WebGPU. It did not appear again, also with 22 busy processes and three more copies of the application.

### Saved scenes

After a giant impact, with 10,045 small bodies, on both graphics interfaces. `npm run check:saving` measures the size and the time to open.

| | |
|---|---|
| Size of the file | 1.63 MB |
| Longest frame while a scene is saved | 16.8 ms |
| Time until a saved scene is on screen | 1.5 s |
