# Decisions

Main technical decisions, with their reasons and costs. A changed decision keeps its number and records what replaced it.

## 1. Own physics core in C

**Decision:** write the core in C11 and compile it to WebAssembly.

**Why:** it gives control over memory, performance and the mix of integrators, and the same code can be tested natively.

**Alternative:** embed REBOUND, which is mature and already runs in browsers. Its GPL-3.0 license would apply to the distributed application, and the project would still need its own collision and black hole behavior.

**Cost:** numerical methods must be validated by this project. REBOUND serves as an external reference.

## 2. Three.js with WebGPU

**Decision:** use `WebGPURenderer` and TSL directly from TypeScript.

**Why:** it offers modern GPU features and a WebGL 2 fallback with a single set of materials.

**Alternatives:** raw WebGPU offers more control but requires rebuilding cameras, loaders and materials. A React renderer would place the scene inside the interface's update cycle.

**Cost:** existing GLSL code must be ported to TSL.

## 3. Different integrators for massive and small bodies

**Decision:** IAS15 for massive bodies and leapfrog for small ones.

**Why:** a few bodies determine the whole system and deserve high accuracy. Thousands of asteroids need a cheap step.

**Alternative:** a Wisdom-Holman integrator is faster for planetary systems, but it assumes a dominant central body and does not suit a sandbox.

**Cost:** two integrators must remain synchronized.

## 4. Generalized Newtonian force for the black hole

**Decision:** use the Tejeda-Rosswog force for motion and curved light paths for rendering.

**Why:** it reproduces the main effects around a non-rotating black hole at almost the cost of Newtonian gravity.

**Alternative:** solve Einstein's equations, which is not viable in real time in a browser.

**Cost:** rotation and pairs of black holes are not covered.

## 5. Precomputed light deflection

**Decision:** base the black hole renderer on Bruneton's tables.

**Why:** cost per pixel is constant and does not depend on many integration steps.

**Alternative:** integrate each light ray on the GPU. It is more flexible and remains the fallback for Phase 0.

**Cost:** nearby bodies require an extension, and a rotating black hole would need another method.

## 6. Cinematic mode by default

**Decision:** enlarge bodies by default and offer a real-scale mode.

**Why:** at real scale, planets are almost invisible and the asteroid belt looks empty.

**Cost:** enlarged bodies collide more often than they would in reality, except the ones of [decision 19](#19-which-radius-collides). The interface states which mode is active. The formulas are in [Rendering](rendering.md#cinematic-and-real-scale).

## 7. Results of Phase 0

**Decision:** keep the plan. The prototypes confirm decisions 1, 2 and 5 within the limits below, and the leapfrog part of decision 3. IAS15 and decisions 4 and 6 were not tested in this phase.

Medians at 3024×1964, the full screen of the reference computer, on WebGPU:

| Budget | Limit | 10,000 asteroids | Black hole |
|---|---|---|---|
| Frame | 16.6 ms, 60 FPS | 60.0 FPS | 59.9–60.0 FPS |
| Main thread | 4 ms | 1.8–2.0 ms | 1.1–1.2 ms |
| GPU | 12 ms | 7.5–9.6 ms | 6.8–7.7 ms |
| Physics | 8 ms | 1.2–1.5 ms (p99 3.5 ms) | Not used |

| Risk | Result |
|---|---|
| Physics of 10,000 bodies in the browser | Low. The budget allows 40 steps for each frame, or 20,000 bodies |
| Black hole with precomputed tables | Low. Full resolution, with a shadow error below 0.01%. Direct ray integration was not needed and was not evaluated |
| TSL for complex shaders | Low. One source gives the same image on WebGPU and WebGL 2 |
| WebGL 2 fallback | Medium. Both prototypes reach 60 FPS, but the GPU takes 13–16 ms, above the budget. Issue #71 follows this |
| Black hole and asteroids together | Open, until Phase 7. Without a frame limit, the prototypes take 6.5–6.8 ms and 3.9 ms of GPU time, so their sum is close to the budget. At 60% resolution the black hole takes 2.8 ms, which is the main reserve |
| Bodies seen near the black hole | Open, until Phase 7. The prototype bends only the sky and the disk |
| Synchronizing two integrators | Open, until Phase 1. The prototype moves both groups with leapfrog and the same step, without IAS15 |

**Code that stays:** build, tests, continuous integration and measurement; the worker, buffers and interpolation in `web/src/sim`; light tables, shader and its check in `web/src/render/black-hole`; the sky.

**Code that will be replaced:** the simplified physics of the asteroid scene, by the core of Phase 1 (done); random belt and stars, by real catalogs; asteroid shapes calculated in the browser, by Blender models; the scene pages, by the main interface. Both prototypes stay available until their replacement exists.

**Cost:** the GPU timer depends on the clock of the graphics card, so budgets must be checked both with and without a frame limit.

## 8. Step size of IAS15

**Decision:** choose the step from the second, third and fourth derivatives of the motion, as published by the authors of IAS15 in 2024, instead of the seventh term of the series used in the original paper. The formula is changed in two points:

1. The acceleration of a body is replaced by the sum of the sizes of the attractions on it. The total can be zero between two bodies, and the original formula then asks for an infinitely short step.
2. No step is longer than what the fastest pair of bodies needs by itself.

**Why:** the authors show that the original criterion fails for orbits around planets, because rounding hides the seventh term. They also describe the remaining problem that the second change solves: the Sun attracts the Moon twice as strongly as the Earth does, which doubled the step of a system with the Sun, the Earth and the Moon. Users of a sandbox create such hierarchies all the time.

**Alternative:** a smaller precision parameter, which makes every system slower.

**Cost:** one extra pass over the pairs of bodies at the end of each step, about 4% of its cost.

## 9. Synchronization of both integrators

**Decision:** the massive bodies advance first, with their own steps. The small bodies follow on a regular grid and read the positions of the massive ones from the last 64 steps of IAS15. The time on screen is read between steps.

**Why:** each group uses the step it needs. Results do not depend on the frame rate, on the speed chosen by the user or on how the work is divided, which makes them reproducible. Slow speeds are almost free, because most frames only read a state.

**Alternative:** end a step exactly at each frame. It is simpler, but the trajectory changes with the frame rate, leapfrog loses its stability and IAS15 loses its longer steps.

**Cost:** the core remembers the last steps and calculates up to one grid step ahead of the time on screen.

## 10. Results of Phase 1

**Decision:** build Phase 2 on this core. It confirms decisions 1 and 3, and closes the risk of synchronizing two integrators, which was open since Phase 0.

| Limit | Required | Measured |
|---|---|---|
| Energy, Sun and planets, 1,000 years | 1e-10 | 2.0e-15 |
| Energy of asteroids, 1,000 years | 1e-4, without steady growth | 4.8e-5, and 4.4e-5 at the end |
| Planets compared with JPL Horizons, one year | 1e-5 AU | 1.2e-6 AU |
| Solar system and 10,000 bodies in the technical view | 60 FPS | 60.0 FPS each |

| Finding | Consequence |
|---|---|
| Moons of giant planets drift along their orbits, because planets are points | Solved in Phase 2 with the flattening of planets, see [decision 11](#11-flattened-planets) |
| Moons limit the speed: the solar system reaches about 300 days per second, and 6.5 years per second without them | Accepted. The page shows the achieved speed |
| Above about 100 days per second, the fastest moons turn several times between frames | Their path is not visible. The view hides their trails |
| Two massive bodies that fall into each other stop the simulation with a message | Phase 4 adds collisions. Until then, bodies cannot be created in the interface |

**Code that stays:** the core, its tests and reference data; everything in `web/src/sim`; the time bar; the technical view, as a diagnostic tool.

**Code that will be replaced:** the random belt in `web/src/sim/systems.ts`, by real orbits; the scenes as separate pages, by the main interface.

## 11. Flattened planets

**Decision:** add the terms J2 and J4 of the gravity field to the massive bodies, with the constants of the ephemerides from which the moons are taken.

**Why:** moons are then where they really are on the date on screen. After 30 days, the largest difference is 0.019% of an orbit, instead of a turn of 8 degrees for Io.

**Alternative:** correct the masses so that the periods are right. It hides the drift, but the planes of the orbits do not turn and energy loses its meaning.

**Cost:** the solar system needs about 40% more time, and reaches about 200 days per second instead of 300. Systems without flattened bodies keep their speed.

## 12. Reversed floating-point depth

**Decision:** draw everything in one pass, with the camera at the origin and a reversed 32-bit floating-point depth buffer.

**Why:** the view can include a surface at 100 km and a planet at 30 AU. This depth has the same relative precision everywhere, costs nothing and works in the same way on WebGPU and on WebGL 2.

**Alternatives:** a logarithmic depth must be written by every shader, which prevents the graphics card from discarding hidden pixels early. It is only the fallback. Drawing the scene in several ranges of distance repeats the work and complicates transparent objects.

**Cost:** on WebGL 2 it depends on an extension.

## 13. Results of Phase 2

**Decision:** the solar system is the first public version, at <https://vinihcrosa.github.io/geodesic/>. Phases 3 and 4 build on it.

| Limit | Required | Measured |
|---|---|---|
| Solar system, "High", 3024×1964 | 60 FPS | 60.0 FPS on WebGPU and on WebGL 2 |
| GPU, median on the camera path | 12 ms | 6.0–7.7 ms on WebGPU, 11.9–12.3 ms on WebGL 2 |
| Main thread | 4 ms | 2.6–2.9 ms, median; 4.3 ms in the slowest 5% |
| "Low" compared with "High", GPU | 50% | 29–44% |
| Movement of a followed planet on the screen | Not visible | 0.00 pixels |
| Moons compared with JPL Horizons, 30 days | 1% of the orbit | 0.019% |
| Download of the first scene | 25 MB | 5.3 MB |

| Finding | Consequence |
|---|---|
| Four samples per pixel take almost half of a frame on WebGL 2, and nothing on WebGPU | Accepted, because 60 FPS are reached. Close to the Earth the GPU is above its budget on WebGL 2. #71 looks for another way |
| Enlarged planets cover the real positions of their moons in the core, and shadows on moons are larger than in reality | Collisions of Phase 4 need the real radius of a planet with its own moons |
| The brightness of stars depended on the resolution | Everything drawn as a point needs `pointLight()` in `web/src/render/sky.ts` |
| Browsers do not tell the speed of the graphics card | "Auto" starts in "High" and adapts to the time of the frames |
| Safari, Firefox and Windows could not be tested with the real browsers | #97 |

**Code that stays:** everything in `web/src/universe`, `web/src/render/bodies` and `web/src/ui`; the resolution control; the sky, which the black hole also uses.

**Code that will be replaced:** the asteroid scene, by the belt inside the solar system in Phase 3 (done); the black hole scene, in Phase 7.

## 14. The belt as a list of the brightest real asteroids

**Decision:** take the asteroids in order of absolute magnitude, and move their orbits to the date of the scene with a numerical integration when the files are created.

**Why:** the order is reproducible and does not depend on estimates, unlike the diameter. A smaller belt is the start of a larger one, so a file can be added without changing the others. The integration leaves an error of 1e-6 AU, thousands of times below what the scene needs, at no cost in the browser.

**Alternatives:** a random sample would represent the small objects better, but would leave out names that people know. Moving the orbits with Kepler's equation alone is simpler and less exact.

**Cost:** bright surfaces are preferred: at the same size, a stony asteroid enters the list before a dark one. The files have to be created again to use newer orbits.

## 15. One folded grid for every asteroid shape

**Decision:** calculate the shapes and their maps with numpy on a square grid folded as an octahedral map. Blender runs that code, builds the meshes, checks that they are closed, exports them as glTF and draws the preview.

**Why:** with the same grid for all shapes, one draw can mix them, levels of detail turn into each other exactly, and no tool has to unfold the surface. A bake from two million triangles takes about ten seconds for each shape and does not depend on the graphics card, so the same seeds give the same bytes.

**Alternatives:** the modifiers and the baking of Blender need a different mesh and a different unfolding for each level. The shapes would then need one draw each, and transitions between levels would be visible.

**Cost:** triangles are smaller near the folds, and very long shapes stretch the maps at their ends.

## 16. Where the shapes of Bennu and Eros come from

**Decision:** use the model of Eros in the archive of NAIF and the model of Bennu that NASA's Scientific Visualization Studio publishes, measure both with rays towards their centers and store them on the grid of decision 15.

**Why:** both are official, in the public domain and can be downloaded by a script. With the same grid, visited asteroids and the belt share the shader, the levels of detail and the tests. Rays keep the real orientation, so craters are at their published longitudes.

**Alternatives:** the Small Bodies Node has more detailed models, but its site does not accept automatic downloads. The decimation of Blender keeps overhanging rocks, but needs its own unfolding and gives visible changes between levels.

**Cost:** what is under an overhanging rock is lost. Each body needs its own maps, up to 4.5 MB.

## 17. One draw for each level of detail of the belt

**Decision:** draw the belt with one instanced draw for each level of detail, whatever the shape, and all the distant asteroids as one group of points that always has every asteroid. JavaScript decides in each frame, in a loop over all of them.

**Why:** the plan was one draw for each pair of shape and level, up to 150. With the shared grid of decision 15, five are enough. The loop takes about half a millisecond for 10,000 asteroids, so a compute shader, which WebGL 2 does not have, is not necessary.

**Cost:** the shader of the vertices reads positions from a texture. Asteroids behind others are drawn, because nothing looks for hidden ones: they almost never cover each other.

## 18. Results of Phase 3

**Decision:** 10,000 asteroids stay as the number of the solar system. 20,000 are available with `?bodies=20000`.

| Limit | Required | Measured |
|---|---|---|
| Solar system with 10,000 asteroids, "High", 3024×1964 | 60 FPS | 59.6–60.0 FPS on WebGPU, 59.9–60.0 FPS on WebGL 2 |
| The same with 20,000 | Extra goal | 59.9–60.0 FPS on WebGPU and on WebGL 2 |
| GPU, median, with 10,000 | 12 ms | 5.1–7.5 ms on WebGPU, 6.4–8.2 ms on WebGL 2 |
| Main thread, with 10,000 | 4 ms | 2.3–2.9 ms, median; up to 4.1 ms in the slowest 5% |
| Physics, with 10,000 | 8 ms | 0.2–0.3 ms, median |
| Ten known asteroids compared with JPL Horizons, 1 January 2026 | 0.01 AU | 8.9e-7 AU |
| Download of the first scene | 25 MB | 19.2 MB |

**Why:** 20,000 also reach the target on the reference computer, but simpler computers, which nobody has measured, have less margin, and the belt already looks full with 10,000.

| Finding | Consequence |
|---|---|
| The pass of light of Three.js was a large part of the cost of WebGL 2, and nobody read the depth it resolved | The scenes use `createGlow()`. The black hole and the technical view still use `BloomNode` |
| Only the closest asteroids can cost much, because their ground is calculated in each pixel | Fragments of Phase 4 can use the belt and its shapes. Measure many large ones on the page before |
| The first scene uses 19.2 of its 25 MB | New assets have to wait until they are needed |
| Rocky ground looks softer than in photographs when the Sun is behind the camera | Accepted |
| Safari works on both graphics interfaces with a local build. Firefox, Windows and a new user could not be tested | #97, moved to Phase 7 |

**Code that stays:** everything in `web/src/render/asteroids`, `web/src/universe` and `web/public/belt`. The asteroid prototype is removed.

## 19. Which radius collides

**Decision:** in cinematic mode, the original system collides with real radii between a planet and its moons, between those moons, and in every pair with an asteroid. All other pairs use the radius on screen, also every pair with a body that the user created or changed.

**Why:** the user expects a collision when two bodies are seen to touch. But moons are drawn at another distance and asteroids up to 46,000 times larger: with visible sizes, the solar system would lose its moons at once and its asteroids in some years. The [table](physics.md#which-radius-collides) keeps the untouched system as it is, and gives visible impacts to everything the user does.

**Alternative:** use visible radii always, and forbid the collisions of the original system. It would hide real ones, such as an asteroid that falls into a planet after the user changes an orbit.

**Consequence:** a moon stays at its real position in the core, inside the visible radius of its planet. A body thrown at the drawing of a moon passes through it, or hits the planet.

**Cost:** each pair needs a rule, so the search for contacts sorts some bodies twice when the user adds many of them.

## 20. The preview of a launch is a second simulation

**Decision:** the path of a body that waits for its launch comes from the same core in another worker, with a copy of the massive bodies. It is not a formula, and it does not use the main simulation.

**Why:** a path that bends next to a planet and hits a third one has no formula. A different calculation would also give a different result after the launch. In the main worker, long previews would delay the states of the simulation.

**Alternative:** copy the main simulation inside its worker (`geo_copy`). It is exact, but it copies 10,000 asteroids for each movement of the pointer and shares the time of the worker.

**Consequence:** the tests launch bodies and compare them with their path: the difference is under a tenth of the size of the body on screen, also for a moon and for a pass near Mars, and an impact arrives at the same time within a minute.

**Cost:** a second copy of the core in memory, created only at the first launch.

## 21. Fragments come from published laws, and they are light

**Decision:** the mass that stays together, the sizes and the speeds of the fragments come from laws that other people fitted to many detailed simulations. Fragments attract nothing, do not touch each other, and create only dust when they hit something. An impact creates up to 120 and there are up to 1,500. The limits do not depend on the quality level.

**Why:** a simulation of the inside of two planets needs hours for each impact. The laws need microseconds and give the mass that stays with an error of some percent, in the range where they were fitted. The limits belong to the physics: with fewer fragments on simple computers, the same scene would end in another way there.

**Alternative:** let the fragments of a planet attract each other, so that a moon grows from a ring. With 1,500 bodies that all attract each other each step costs hundreds of times more, and the growth takes longer than anyone watches. The largest piece of a disk is a moon from the start.

**Consequence:** the page can show the same impact again after an undo, or on another computer, fragment by fragment.

**Cost:** a hundred asteroids that arrive together need about 3 ms of physics for each impact, most of it to find the next one, so simulated time goes more slowly until they are gone. The page keeps 60 FPS.

## 22. The image of an impact is calculated from its report

**Decision:** heat, marks, sparks and dust are functions of the report that the physics gives for each impact, and of a clock of the animation. They are not part of the simulation. Marks are calculated in the shader of each world instead of painted on its textures.

**Why:** the physics stays the same on every computer, with any quality level. An undo only has to forget the impacts that did not happen yet. A mark has the same sharpness from any distance, and the textures of the planets do not need a copy for each one.

**Alternative:** simulate the hot gas and the melt on the graphics card. It would need WebGPU compute, which WebGL 2 does not have, and would still not be a real simulation of a fluid with shocks.

**Cost:** each world can show eight marks. Older ones become a uniform layer of ash.

## 23. Saving restarts the simulation that is saved

**Decision:** a file has only public values of the bodies. The simulation that is saved restarts its integrators at that moment, in the same way as the one that is opened later.

**Why:** both continue from identical numbers, so the copy is exact in every bit, and the file does not depend on the internal memory of an integrator. An experiment that someone shares ends in the same way for everyone, also after many impacts, where the smallest difference would grow.

**Alternative:** store the memory of the integrators. The simulation would not notice that it was saved, but any change of the core would make old files useless. Or accept a small difference, which changes every later impact.

**Cost:** saving changes the later trajectories a little: 100 times in ten years move a planet by 5.3e-13 AU, less than their error.

## 24. Results of Phase 4

**Decision:** Phase 5 builds on this version. The solar system is now a sandbox where the user creates, throws, breaks, undoes, saves and shares.

| Limit | Required | Measured |
|---|---|---|
| Mass, momentum and angular momentum in 10,000 random impacts | 1e-12 | 2.2e-16, 2.7e-15 and 4.4e-15 |
| The same in a session of 20 years with 50,061 impacts | 1e-12 | 5.8e-15, 2.3e-13 and 6.0e-13 |
| Detection of contacts, 10,000 asteroids | 2 ms for each day | 0.5–0.6 ms |
| 100 asteroids that hit the Earth within a second | The page does not freeze | 60 FPS, longest frame 21–49 ms in two runs on each interface |
| 2,400 impacts in 33 seconds | The page does not freeze | 60 FPS, longest frame 29 ms on WebGPU and 36 ms on WebGL 2 |
| Path of a launch while the pointer moves | 10 updates per second | 51–60 |
| A saved scene that continues | The documented tolerance, zero | Equal in every bit |
| Download of the first scene | 25 MB | 21.0 MB |

| Finding | Consequence |
|---|---|
| The page measured the graphics card wrongly on WebGL 2, and drew with 63–86% of the resolution | Fixed. `npm run check:quality` compares it on a large screen |
| After an undo, the next body that the user threw did not move, because time was still stopped | The launch makes time run again, unless the user stopped it |
| Each impact costs the physics some milliseconds, most of it to find the next one | In a rain, simulated time goes more slowly and the page says so. The number of frames does not change |
| The largest piece of a disk is a moon from the start, which takes months or centuries in reality | Accepted, and written in [physics.md](physics.md#fragments-and-dust) |
| Fragments attract nothing and do not touch each other | Accepted, see [decision 21](#21-fragments-come-from-published-laws-and-they-are-light) |
| 4 MB are left for the first scene | The lines and the grid of Phase 5 have to be calculated, not downloaded |

**Code that stays:** everything. The scenes in `web/src/universe/encounters.ts` are also a good test for the visualizations of Phase 5, because the field changes fast there.

## 25. The field has the scale of each body

**Decision:** the views of gravity use the real masses, and the place of each body on screen. In cinematic mode, the distance to each body is converted as the image converts it: on the surface that is drawn the field has the value of the real surface, and where a moon is drawn, the one of its real distance. Farther away distances are real. The number at the pointer is always the real one, calculated at the real place.

**Why:** in cinematic mode the Earth is 422 times larger than in reality. With distances on screen alone, the field on its surface would be 180,000 times weaker than the real one, and the lines would end at the wrong bodies. With real distances alone, the whole region where the Earth attracts more than the Sun would be hidden inside its drawing.

**Alternative:** one transformation of space for the whole image. It would be exact next to one planet, but regions of two planets that are drawn close to each other overlap, as before every impact, and the lines of the Sun would bend around each planet as if it pushed them away.

**Consequence:** in real mode, the image is the field of the core, within 0.003%. In cinematic mode the scales of two bodies meet between them. There the color can differ from the real value by a factor of about two, on a scale of 100 million. The number at the pointer does not have this difference.

**Cost:** two logarithms and two powers more for each body and place.

## 26. Each mass contracts the grid with a function that can be reversed

**Decision:** the grid of Phase 5 is a volume, not only a sheet. Each body contracts it with a function of its potential that always grows with the distance, and the bodies do it one after the other. The width of each well follows the real potential of the surface of its body with a power of 0.2. The formulas are in [rendering.md](rendering.md#grid-and-sheet).

**Why:** the grid must never turn inside out, and the Earth, Jupiter and the Sun have to be compared in one image although their potentials differ 3,000 times. A composition of reversible movements is always reversible, for any number of bodies at any distance, also in an impact.

**Alternatives:** a movement along the total attraction needs a limit that depends on every other body, and folds the grid between two close masses. Moving the points by the real potential would show nothing at the planets, as it is 7e-10 of the speed of light squared at the surface of the Earth.

**Consequence:** the order of the wells is the real one and their proportions are not. The page has to say that the grid shows the gravitational potential, and that it is not an image of spacetime.

**Cost:** the vertex shader goes through every body for each point. On WebGL 2 this is less than the difference between two measurements.

## 27. Results of Phase 5

**Decision:** Phase 6 builds on this version. Gravity can be seen in four ways that can be combined: a grid in space, a sheet, lines and a map.

| Limit | Required | Measured |
|---|---|---|
| Views that follow moving bodies | 60 FPS | 59.4–60.0 in 24 runs with all four, on both interfaces |
| GPU, median, with all four | 12 ms | 11.3 ms on WebGL 2 and 10.2 ms on WebGPU, in the worst case |
| Field of the graphics card against the core | 1% | 0.003% |
| Points of the grid against the page | 0.1% of the distance | 0.018% |
| The grid turns inside out | Never | 0 of 6,000 places |
| Lines that end at another body or go through one | 0 | 0 of 429 |
| Changes in the simulation because of the views | None | Every bit is equal, after an impact with 10,045 small bodies |

| Finding | Consequence |
|---|---|
| In cinematic scale, there is no single field that is right for every enlarged body | [Decision 25](#25-the-field-has-the-scale-of-each-body) |
| Lines that start at a small moon can go through it, as its planet pulls more than its own surface | Those starts have no line |
| The lines were the only view with a relevant cost | Their two passes run in alternate frames |
| Three wells side by side in one scene could not be told apart | The page compares the Earth, Jupiter and the Sun from the same number of radii instead |
| Nobody outside the project has read the explanations | That check is part of #97 |

**For the black hole:** the law of the attraction is in two functions, `attract` and `attraction`. The width of a well follows the potential of the surface, which would give a black hole a well of 200 radii or more, so Phase 6 has to choose a limit for it. The grid must not be presented as the spacetime of the black hole either.

## 28. The resolution only follows a graphics card that is really full

**Decision:** the resolution goes down when frames are late *and* the graphics card needed most of that time, or when the card needs more than a frame. One measurement a little over the margin is not enough, and the cost for each pixel is the lowest one that was measured.

**Why:** `check:quality` failed in 2 of 9 runs of Phase 5, once with 2237 of 3024 pixels. The check now records every frame. The recordings show two wrong assumptions of the page:

1. The time of the card was taken as proportional to the pixels. A card with time to spare lowers its clock, so with fewer pixels the time was almost the same. After any reduction, the page calculated from it that the full resolution would never fit.
2. Late frames were always blamed on the pixels. A delay of 1.2 s that had nothing to do with the card left the image at 1632 of 3024 pixels for ever, in 5 of 5 runs on both graphics interfaces, although the card needed 7 ms of each 16.7 ms.

**What was not the cause:** other work on the computer, by itself. With eight busy processes, and with another page that used the graphics card, the measured time went *down*, because the clock went up.

**Not proved:** that the failure of Phase 5 started with such a delay. In 50 new runs without an artificial delay it did not appear again. The steps from 3024 to 2600 and 2237 pixels are the ones that the first mistake gives.

**Cost:** on browsers that do not tell when the card finished a frame, nothing changes.

## 29. A black hole is a massive body, and its force has no border

**Decision:** a black hole is a massive body with a material of its own. Its horizon follows its mass. Every other body feels the complete force of the model at any distance, and the hole receives the opposite force.

**Why:**

- With a border, the force would jump there, or need a mixture that is not in the paper. The complete force costs one more term for each body and tends to Newton by itself.
- The force of the paper is for a body without mass, so it does not say what the hole receives. The opposite force keeps the momentum exact with a star of any mass, and is right in both known limits: a light body, and any two bodies far from each other. Between them, the page says that the result is not exact.
- As a material, it needed no other list of bodies, and saving, undo and copies work without changes.

**Alternative rejected:** the hole as a fixed center of the scene. It would be simpler, and a black hole could not cross the solar system.

**Cost:** the integrator of the massive bodies calculates velocities inside each step when a black hole exists. Without one, its results are the same bits as before.

## 30. Small bodies near a black hole have their own integrator

**Decision:** small bodies that can come within 3,000 horizon radii of a black hole use a Runge-Kutta method of order 8, in which each body chooses its own steps. It works inside the same grid as leapfrog and writes the same kind of curves, so reading, collisions and saving did not change.

**Why:**

- The force depends on the velocity, so leapfrog loses what makes it good for long times, and it needs 888 steps for each turn. The new method needs 18 steps of 12 forces, a quarter of the work, and its error is smaller.
- The border between both is not a border of the physics. Both follow the same force, so the only difference there is their error.
- A body on a long orbit that ends near the hole changes far away. Its speed near the hole depends on small differences far from it: with the change at 300 radii, the energy was wrong by 0.6% after three passages, and now by 0.003%.
- The first limit was 300 radii. The comparison with general relativity showed that it was too close: leapfrog alone changed the advance of the pericenter by 0.2% between 1,000 and 3,000 radii, more than the 0.1% that the project accepts.

**Alternatives rejected:**

- IAS15 for each body. It is more precise than anything on screen needs, and solves an equation in each step.
- A method of order 5. The curves between two steps already limit their length, and with so few steps for each turn it would not be precise enough.

**Cost:** collisions near a hole are examined in more and shorter parts. The search now separates the bodies with short steps from the others: without that, 10,000 bodies near a hole needed 1.8 s for one piece of work, and now 35 ms.

## 31. The clock of the model is accepted, and its error is exact

**Decision:** orbits are compared with general relativity by their shape and by their time separately. The shape has to agree. The time does not, and the documentation says by how much.

**Why:** comparing both formulas shows more than the "below 6%" of the paper. For a body with energy `E m c²`, everything in the model happens at `E` times the real speed, at every point of the path. The error is therefore one number for each orbit: 5.7% in the last stable orbit, 0.25% at 100 horizon radii and zero for whatever falls from rest far away. The path itself has no error.

**Alternative rejected:** to correct the speed of each body with its own energy. Two bodies would then have different clocks, and could not meet or collide at one moment.

**Consequence for the scenes:** a path around a black hole is drawn from where the body really was, for eight turns, and not as an ellipse calculated from its speed.

## 32. A black hole captures with its real size, and the image moves around it

**Decision:** in both scales, a black hole captures a body at 1.01 times its real horizon. When the hole is drawn larger than it is, everything next to it is drawn farther away in the same proportion.

**Why:**

- Other bodies collide with the size that they have on screen (decision 19). A black hole of 10 Suns has a radius of 30 km and is drawn with 4.5 million km. Capturing at that size would swallow everything that comes within 150,000 horizon radii, where the real orbits are those of Newton. No precession, no last stable orbit and no disruption could exist in this scale.
- With the real size and nothing else, bodies would go into the black sphere on screen and come out again.
- Moons already have this problem and this solution: their distance to an enlarged planet is spread out. The same law around a hole keeps the horizon, the marks and the orbits in proportion.

**Alternative rejected:** to draw the hole with its real size. From any distance where the rest is visible, it would be less than a pixel.

**Cost:** something that passes within 1 AU of a small hole is drawn up to a fraction of an AU away from its real place. Around a hole of 4.3 million Suns or more, everything is real.

## 33. Clocks are compared from a common start, and the distant one is always there

**Decision:** the page shows the clock of the simulation, named "Far away", next to the clocks of up to three bodies. Adding a body starts all of them again together.

**Why:**

- One clock alone says nothing. What people can understand is the difference, and it is only visible between clocks that started at the same moment.
- The date of the simulation looks like an absolute time. Next to the others, with its own name, it is one more clock: the one of somebody far away and at rest.
- The slow clock is drawn with the hand of the distant one behind it. The area between both is the time that it lost.

**Where it is calculated:** in the core, and not in the page. A body can go around a hole several times between two images, so the speeds that the page receives are not enough for the sum.

**Left out:** what each observer would see. Light needs time to arrive and changes its color, which belongs to the images of Phase 7.

## 34. A tide tears a body completely, and the stream is made of small bodies

**Decision:** a star or a planet that crosses `r_t = R (M/m)^(1/3)` becomes 3,000 small bodies with its velocity, and gravity does the rest. The rule is the same for every pair of bodies, with one limit: 200 km of radius.

**Why:**

- The parts are ordinary small bodies. The integrator for the surroundings of a hole, the captures, the saved scenes and undo work with them without any new case.
- The stretching, the half that escapes and the time of return are results and not settings. They agree with the published estimates, so there is nothing to adjust.
- 200 km is about the size from which gravity, and not the strength of rock, holds a body together. Without this limit, asteroids and small moons that really are inside that distance of their planets would be torn.

**Alternatives rejected:**

- A fluid simulation: out of scope, and far from what fits in a frame.
- Partial disruption. The part that a star loses depends on its structure, which the simulation does not know. A formula from published fits would look more precise than the rest of the rule is.

**In the same change:**

- Scenes of something that lasts seconds and then hours have a course for the clock and the camera, which the user can take at any moment. A constant pace shows either the disruption or the stream.
- The scene of the disruption uses a white dwarf and a hole of 5,000 Suns in real scale. For the Sun and the hole of the galaxy, the same images take months, and the star would be a dot next to the hole. Here everything happens within a minute at its real speed, and the star passes at 2.42 horizon radii, so that the hole swallows a part at once.
- A visitor of 10 Suns starts next to Jupiter instead of outside of the solar system: from there, small errors of the aim would grow to more than the distance at which it passes.

## 35. The disk of a black hole is a part of its mass, with an exact law

**Decision:** a disk is a mass and an angular momentum that belong to the body of its hole. It drains with an equation that has an exact solution, and the page calculates its light from what falls.

**Why:**

- The mass is conserved without any effort: gas that falls from the disk into the hole moves between two counts of the same body. No orbit changes, and no integrator has to restart.
- With an exact solution, the disk is the same at every pace, in every step and after opening a saved scene.
- The disk becomes wider while it drains, and fades more slowly at the end. Both follow from the conservation of the angular momentum, and were not added for the image.
- The brightness follows what falls and not the mass, as in real disks: a small disk close to the hole can shine more than a heavy one far from it.

**Alternatives rejected:**

- The parts as a visible disk of small bodies. Without pressure and friction they would stay in their long orbits, and thousands of bodies next to the hole are the most expensive case of the physics.
- Rings with their own density, which spread with time. It is a better model, but it needs a grid, steps and a file format for a difference that is hard to see before the final image exists.

**In the same change:**

- The course of the scene of the torn star returns to the hole for the moment when the gas comes back.
- A scene of its own starts with a disk of 200 Earths around the hole of the galaxy, just below the limit of Eddington, which fades in days.

## 36. Results of Phase 6

**Decision:** Phase 7 builds on this version. A black hole can be put in any scene, and what moves around it agrees with general relativity where the model claims it.

| Limit | Required | Measured |
|---|---|---|
| Turn of an orbit in each revolution, from 2.1 to 3,000 `rs`, against an independent calculation | 0.1% | 0.008% |
| Innermost stable orbit | 0.1% of 3 `rs` | 3.0007 `rs` |
| Marginally bound orbit | 0.1% of 2 `rs` | 2.0000 `rs` |
| Mercury | 42.98″ in a century | 42.9805″ |
| Clocks, at rest and in orbits | 0.1% | 2.5e-8 |
| Distance of a tidal disruption | 0.1% | 3.2e-6 |
| Mass and momentum in captures, disruptions and disks | 1e-12 | 4.9e-13 |
| Scenes next to a black hole | 60 FPS | 60.0 on both interfaces |
| GPU, median, in those scenes | 12 ms | 6.6 ms on WebGPU and 8.3 ms on WebGL 2, in the worst case |
| Physics | 8 ms | 0.6 ms in the median. Its 95% is up to 11.6 ms while a black hole tears Jupiter and its moons apart |

| Finding | Consequence |
|---|---|
| The model has exact paths but a wrong pace, by 5.72% in the last stable orbit | [Decision 31](#31-the-clock-of-the-model-is-accepted-and-its-error-is-exact). The local clocks of bodies do not have this error |
| An enlarged hole would capture what is far from it | [Decision 32](#32-a-black-hole-captures-with-its-real-size-and-the-image-moves-around-it) |
| Something lasts seconds, and what follows lasts hours | The scene of the torn star has a course for the clock and the camera |
| The physics cannot follow a visitor that tears five bodies in two hours at the usual pace | Time becomes slower on the page, which says it. It never stops for more than 0.3 s |
| The check that compares every bit of the simulation with and without the views of gravity could compare two different moments | A step across an impact ends at a time that depends on how busy the computer is, also without views. The check now repeats both pages until they stop at the same time. The tolerance is still zero |

**For the final image:** `World.disks` has everything that a disk needs, and the holes have their place, velocity, mass and radius in the lists of bodies. The scenes above leave between 5 and 8 ms of the graphics card for the final image on WebGPU, and between 3.5 and 5.5 ms on WebGL 2. The prototype of Phase 0 needs 6.8–7.7 ms and 13.3–13.6 ms for a full screen, sky included, so WebGL 2 needs fewer steps for each ray or fewer pixels.

## 37. Every pixel has one curve, and the black hole has no border in the image

**Decision:** the main scene does not use the shader of the prototype. For a camera at one distance, all the light paths are one family with one number, so a table of 2×1,024 values says everything that depends on the camera, and one fixed table has the curves. See [Black hole](rendering.md#black-hole).

**Why:**

- The prototype read four tables for each crossing of the disk, and needed 13 ms on WebGL 2. The sky of the main scene is still read once for each pixel, so bending it costs little.
- The inherited table of distances was precise for a disk near the hole, but had errors of up to 27% for a camera at 150 radii and of 4% next to the photon ring. The new one has 0.035%.
- The opposite question, where in the image something is seen, has a small image as answer. Planets, asteroids and lines can then use the same light as the sky, each with a few readings for each vertex.
- Nothing is joined: the sky with a black hole is the same background, with another direction.

**Alternatives rejected:**

- The bent part in its own image of lower resolution. It would need a careful border, and the edge of the shadow is what everybody looks at.
- An image of the surroundings for distant bodies, as the first plan says. It costs six more views of the scene, loses sharpness where gravity magnifies the most, and has to be joined with another method for near bodies.

**Cost:** the page calculates 2,048 values when the distance of the camera changes, which takes 1.5 ms of the main thread in those frames.

**In the same change:** the camera can have a velocity, a black hole on screen stops the camera at 4 radii, and the circles around it became an option.

## 38. The edges of the thin images of the disk are calculated, and no shift is reduced

**Decision:** the disk is drawn over the bent sky as two layers, one for the first crossing of its plane and one for the second and third. The brighter side keeps its whole relativistic brightness in cinematic colors too. See [Disk of a black hole](rendering.md#disk-of-a-black-hole).

**Why:**

- The ring next to the shadow is where every error is visible. More samples for each pixel draw dots there, or cost too much. The angles where each image starts and ends are already in the lens, so the covered part of each pixel is known without samples.
- *Interstellar* removed the difference between both sides because its public could find it confusing. Here it is the most important thing that the image teaches, and the brightness of the darker side is still visible. An option for less difference would only add a wrong image.
- Layers can be placed among planets and asteroids, and cost nothing when there is no disk.

**Alternatives rejected:** gas with thickness, calculated in steps along each path. It would look softer from the side, but needs tens of readings for each pixel on WebGL 2, and what the simulation knows is a thin disk.

**In the same change:** the scene of the prototype is gone, with its shader. Its old address opens the scene of the disk. Its table of light paths stays, because the new ones start from it.

## 39. Bodies bend by their vertices, without an image of the surroundings

**Decision:** near and distant bodies use one method: each vertex moves to the place where its light arrives from, once for each of two images. Issue #58 asked for an environment image for distant bodies, for the intersection of the light of each pixel with a list of near spheres, and for an invisible join between both. A trial before the disk was finished showed that none of them is necessary. See [Black hole](rendering.md#black-hole).

**Why:**

- The place where something is seen has an exact answer for any distance, in a few readings of the tables. There is nothing to join.
- The materials of the bodies stay the same. A planet behind the hole keeps its clouds, its rings, its shadows and all the detail of its map.
- An environment image needs six more views of the scene for each frame, and loses sharpness where the hole magnifies the most. Spheres inside the shader of every pixel would need every material there.
- The cost depends on the bodies, and not on the pixels: eight bodies with both images need about 1 ms.

**Limits:** the edge of a body has as many sides as its grid, up to 192, so it is 0.7 pixels from the reference at most. The list of bodies has no limit of its own.

## 40. A small body follows one path of light, and its shape comes from the next ones

**Decision:** asteroids, dust and gas follow the light of their centers only. The size and direction of the image come from the differences of the same table around that center. See [Black hole](rendering.md#black-hole).

**Why:**

- 10,000 asteroids with two images need 20,000 paths, once for each corner of a point. The gas of a torn star has 3,000 ellipses that cover up to five screens, so the cost of each pixel must not change.
- The alternative, to bend the final image of the small bodies, mixes what is in front of the hole with what is behind it, and has no second image.

**Limits:** see the approximations there. Right next to the camera the table has few values, and the check measures those places apart, with a limit of 5 pixels. The limit of 1 pixel for everything else did not change.

**Found in the same change:** since decision 38, the disk wrote its depth before it was calculated, so solid bodies behind the gas were drawn over it. `npm run check:black-hole` now places a sphere on each side of a disk, and fails with the old version.

**The belt is invented.** No belt of asteroids around such a hole is known. The issue asks for 10,000 of them next to a black hole, and the page says that they are not real.

## 41. The main scene has a short address, and its experiments are scenes too

**Decision:** `?scene=black-hole` opens the main scene, and the opening of the site has a button for it. The three experiments are small worlds with their own addresses, and not buttons that change the scene. See [The heart of the galaxy](architecture.md).

**Why:**

- **It is the address to share.** `https://vinihcrosa.github.io/geodesic/?scene=black-hole` starts with the introduction and ends at the strongest view. The site still opens with Saturn, because the solar system is what a visitor can explore for the longest time.
- **An experiment has to start again with the same result.** A new page starts from the same bits every time, and "Start again" is a link. A button that adds a star to a scene that already ran would meet other worlds each time.
- **The place of the camera is real.** From 86.8° in the ecliptic, the hole is in front of the real center of the galaxy, so the ring of light around it is the Milky Way.

**The experiments start without a disk.** The disk hides the ring that light makes of a star behind the hole, and the whirl next to the horizon. The third experiment shows how a disk is born.

**The disk of the main scene is always fed.** With the mass that gives it this light, it would fade in some days. See [Disk](physics.md#disk).

**The hole is not enlarged,** and no orbit is invented: all of them are the ones of the physics, and stay within 1% for an hour of watching. The planets and stars are drawn larger than they are, as in the rest of the application, and no planet could survive there. The page says it.

## 42. Any star can become a black hole, and one hole bends light

**Decision:** the panel of a star has "Replace with a black hole", and the one of a black hole has its disk, its size on screen and which hole bends light. A black hole can be as light as the lightest star, 0.075 Suns. Before, the editor asked for 2.5.

**Why:**

- **The question of the project is what happens to the planets,** and the answer has to be one click away: nothing, except the darkness. With the old limit, the Sun could not become a black hole at all. The panel does not say that nature does this.
- **It is one change, not a removal and an addition.** The body keeps its identifier in the simulation, so its orbit, its clock and the camera stay, and one undo brings the star back.
- **Darkness is real, and the page explains it.** Without a star, the planets are black, with only the lights of the cities on the Earth. An invented light would hide the main difference. A disk gives light back, and it is the gas that the user adds.
- **The levels of the disk are parts of the limit of Eddington,** and not a mass. The same words give a sensible image for 1 Sun and for 4.3 million. The disk is always fed, because the one of a small hole would otherwise disappear in less than a second.
- **Only one hole bends light.** Light between two holes has no exact path to look up: each pixel would need a numerical integration, which does not fit in a frame at 60 FPS on both graphics interfaces. The automatic choice is the largest on screen, and the user can choose another one. The page says this, and the limits of the physics, next to the choice.
- **Realistic mergers** stay out: two holes that meet become one, without waves.

## 43. The complete benchmark is a scene that anybody can open

**Decision:** `?scene=system&lesson=everything` has collisions, the light and dust of impacts, a star that is torn apart, 10,000 asteroids, the disk, the bent light and the views of gravity at the same time. `npm run benchmark -- --scene=system --params="lesson=everything&field=grid,lines"` measures it, and it is also the fourth experiment of the main scene.

**Why:**

- **The parts were fast alone, and the target is about all of them together.** A list of small benchmarks does not find what two features cost when they meet.
- **It repeats.** The bodies come from the scene and not from the clock of the page, so the same impacts happen at the same simulated moments in each run.
- **A benchmark that nobody can see says little.** As an experiment, it shows what the numbers are about, and any visitor can judge it on another computer.

**The asteroids of the rain have 50 m and not 10 km.** They hit at a quarter of the speed of light, and the light of larger ones covers the planet for the whole scene.

**The grid and the lines of gravity bend with the light.** With all the views together, straight lines crossed the shadow, and seemed to come out of a hole that nothing leaves. The map and the sheet are diagrams and stay straight.

**Two errors that only appeared here:**

- **Each scene kept the one before it in memory**, 67 MB for each saved scene or change of quality. `npm run check:memory` finds it in five minutes, and proves the absence of a slow one in an hour.
- **`check:collisions` and `check:interface` failed at times on a busy computer, and both were right to complain.** The first impact waited for the driver to translate its shader on WebGL 2. The page also said that it was ready a moment before its controls existed. No limit of the checks changed. The first check now starts to measure before the impact, with shaders that the system has never seen. Before, it started after it and usually missed the pause.

## 44. Results of Phase 7

**Decision:** publish version 1.0. The question of the project was if gravity in a browser can be beautiful, faithful and interactive at the same time, and the measurements say yes within the limits below.

| Limit | Required | Measured, equal on WebGPU and WebGL 2 |
|---|---|---|
| Direction of the sky around the hole, against a direct integration of each path of light | 1 pixel | 0.10 |
| Main and second image of a body | 1 pixel | 0.83 and 0.43 |
| Edges of a sphere in the page | 2 pixels | 0.72 |
| Radius of the shadow, from 60 to 7 `rs` | 1% | 0.42% |
| Energy of the light of the disk, against Luminet (1979) | 0.1% | 0.002% |
| Light of what is behind the hole inside of the shadow | 2% of the same in front | 0.000% |

| Limit | Required | WebGL 2 | WebGPU |
|---|---|---|---|
| [Everything at once](performance.md#everything-at-once) | 60 FPS | 60.0 | 60.0 |
| The same, 99% of the frames | 25 ms | 16.8 ms | 16.8 ms |
| The same, graphics card, median | 12 ms | 8.7 ms | 10.8 ms |
| Memory of an hour | No steady growth | 7% | 5% |

| Finding | Consequence |
|---|---|
| The prototype of Phase 0 integrated each ray and needed 13.3–13.6 ms on WebGL 2 for a full screen | A table with the curve of every ray replaced it. Its cost does not depend on the distance, and the whole main scene needs 7 ms |
| Bodies do not need rays either | Their vertices and points move to where the light shows them, twice. See decisions [39](#39-bodies-bend-by-their-vertices-without-an-image-of-the-surroundings) and [40](#40-a-small-body-follows-one-path-of-light-and-its-shape-comes-from-the-next-ones) |
| Checks that fail at times were right | Both had a real cause in the application, see [decision 43](#43-the-complete-benchmark-is-a-scene-that-anybody-can-open) |

**What 1.0 does not prove:** Firefox, Windows, integrated graphics, and people who see it for the first time ([#97](https://github.com/vinihcrosa/geodesic/issues/97)). "Ultra" on WebGL 2 has 59.2 FPS in the scene with everything. While many asteroids hit a world next to the hole, the physics cannot follow the usual pace, and time goes slower on the page.
