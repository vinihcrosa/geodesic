# Roadmap

Each phase ends with a version that can be opened and evaluated. Phases follow this order; Phase 5 depends only on Phase 2 and can move.

| Phase | Result | Finished when |
|---|---|---|
| 0. Risk prototypes | An isolated black hole and 10,000 simulated asteroids | Each prototype runs at 60 FPS on the reference computer |
| 1. Physics core | Reliable gravity in C, with time control | Energy, reference orbits and planet positions meet the limits in [physics.md](physics.md) |
| 2. Solar system | The first version worth showing | The camera travels from the whole system to a planet without jitter or visual errors |
| 3. Asteroid belt | A detailed belt built from real orbits | 10,000 asteroids run at 60 FPS with the full solar system |
| 4. Creation and collisions | An interactive sandbox | Mass and momentum are conserved, and repeated impacts do not freeze the screen |
| 5. Gravitational field | Field lines, intensity and a deformed 3D grid | The visualizations follow moving bodies at 60 FPS |
| 6. Black hole physics | Relativistic orbits, capture and tidal disruption | Precession and the innermost stable orbit match theory |
| 7. Black hole rendering | The complete black hole, integrated with everything else | Simulation, asteroids, collisions and light bending run together at 60 FPS |

**All phases are complete.** [Version 1.0](https://github.com/vinihcrosa/geodesic/releases/tag/v1.0.0) is the result:

| Phase | Results | Conclusions |
|---|---|---|
| 0 | [Performance](performance.md#reference-results) | [Decision 7](decisions.md#7-results-of-phase-0) |
| 1 | [Accuracy](physics.md#accuracy-limits) and [performance](performance.md#reference-results) | [Decision 10](decisions.md#10-results-of-phase-1) |
| 2 | [Public version](https://vinihcrosa.github.io/geodesic/) and [performance](performance.md#solar-system) | [Decision 13](decisions.md#13-results-of-phase-2) |
| 3 | [Asteroid belt](rendering.md#the-belt) and [performance](performance.md#results-of-phase-3) | [Decision 18](decisions.md#18-results-of-phase-3) |
| 4 | [Collisions](physics.md#outcomes), [accuracy](physics.md#accuracy-limits) and [performance](performance.md#results-of-phase-4) | [Decision 24](decisions.md#24-results-of-phase-4) |
| 5 | [Gravity](rendering.md#gravity) and [performance](performance.md#results-of-phase-5) | [Decision 27](decisions.md#27-results-of-phase-5) |
| 6 | [Physics near a black hole](physics.md#black-hole), [accuracy](physics.md#comparison-with-general-relativity) and [performance](performance.md#results-of-phase-6) | [Decision 36](decisions.md#36-results-of-phase-6) |
| 7 | [The image of a black hole](rendering.md#black-hole-1) and [performance](performance.md#everything-at-once) | [Decision 44](decisions.md#44-results-of-phase-7) |

A rotating black hole is an optional extension after version 1.0, see [#64](https://github.com/vinihcrosa/geodesic/issues/64). It changes both the physics and the rendering.

## Reference computer

Apple M3 Pro, current Chrome or Chromium, full screen, "High" quality.

| Budget per frame | Limit |
|---|---|
| Total | 16.6 ms |
| JavaScript on the main thread | 4 ms |
| GPU | 12 ms |
| Physics, on its own thread | 8 ms |

Main thread, GPU and physics work overlap, so these limits are not added together. The internal resolution may drop to 60% of the screen resolution on each axis.
