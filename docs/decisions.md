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

**Cost:** enlarged bodies collide more often than they would in reality. The interface states which mode is active.
