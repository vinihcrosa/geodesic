# Rendering

## Scale and precision

Distances range from meters to billions of kilometers. Single precision cannot represent that directly, so:

- positions stay in double precision until the camera position is subtracted;
- the camera is always at the origin of the rendered scene;
- the depth strategy must work on both the WebGPU and WebGL 2 paths.

The visual scale belongs to the renderer. In cinematic mode it enlarges bodies and spreads moons on screen without changing masses or orbits. The visible radius is sent to the core as the collision radius. Changing mode restarts the scene.

## Image

The scene is rendered in high dynamic range, followed by bloom, exposure and tone mapping. Quality levels control resolution, texture size, asteroid detail and black hole samples. Resolution also adapts automatically to the frame time.

## Materials

| Object | Approach |
|---|---|
| Planets and moons | Sphere, scientific textures and shaders |
| Earth | Day, night, clouds, ocean reflection and atmosphere |
| Sun | Procedural shader for surface, edge darkening and corona |
| Asteroids | Blender base shapes and seed-based variation |
| Stars | Map based on real star catalogs |

## Asteroids

1. A Blender script generates about 30 base shapes with several levels of detail.
2. Each asteroid has a seed that selects its shape and changes proportions, rotation, color and surface.
3. Instancing draws each group of shape and detail level together.
4. Distant asteroids become points with matching brightness.

Bennu and Eros use simplified versions of their measured shapes.

The Phase 0 prototype already uses instancing, four levels of detail and shapes calculated from a seed, without Blender. Its approximations:

- Rocks smaller than 0.8 pixels keep that radius and become darker in proportion, so that they do not flicker.
- Rocks reflect light with the Lommel-Seeliger law, which suits dusty surfaces without atmosphere. They do not cast shadows on each other.
- Sizes are cinematic: visible radii between 0.003 and 0.034 AU, thousands of times larger than in reality.

## Sky

`web/src/render/sky.ts` draws the sky in both prototypes. The Milky Way is a NASA map with the correct orientation. Stars are points whose size on screen does not depend on resolution or light bending. In Phase 0 their positions are random and only their density follows the Milky Way; a real catalog replaces them in Phase 2.

## Black hole

The base is the method by [Eric Bruneton (2020)](https://arxiv.org/abs/2010.08735). Precomputed tables provide the deflection of light and its intersection with the disk at constant cost per pixel.

| Content | Method |
|---|---|
| Shadow, photon ring, disk and stars | Precomputed tables |
| Distant bodies | An environment image sampled along the deflected direction |
| Nearby planets and stars | Intersection of the curved light path with a limited list of spheres |
| Nearby asteroids and debris | Main and secondary images calculated for each point |

The disk includes relativistic beaming and gravitational color shift. One black hole bends light at a time. If several exist, the one with the largest visible effect is chosen, and the interface reports it.

Bruneton's method covers the disk and the stars. Nearby bodies are an extension created by this project and the greatest graphical risk. If performance is insufficient, distant asteroids are simplified first.

## Compatibility

Materials are written in TSL, the Three.js shading language, for WebGPU and WebGL 2. Compute shaders may improve performance, but no essential feature may depend on them.
