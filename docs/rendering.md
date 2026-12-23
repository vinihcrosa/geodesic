# Rendering

## Scale and precision

Distances range from meters to billions of kilometers. Single precision cannot represent that directly, so:

- positions stay in double precision until the camera position is subtracted;
- the camera is always at the origin of the rendered scene;
- depth is stored reversed, in 32-bit floating point: 1 at the near plane and 0 at infinity. Its relative precision is the same at any distance, so two bodies are drawn in the right order when their distances differ by more than about one part in a million. A normal depth buffer cannot tell the moons of Jupiter from the planet when the camera is next to the Earth.

The three rules are in `web/src/render/stage.ts` and `engine.ts`. On WebGL 2, reversed depth needs the extension `EXT_clip_control`. Browsers without it write a logarithmic depth for each pixel, which is slower.

`npm run check:scales` opens the scene `scales` in Chromium on both graphics interfaces. It has bodies from 50 to 16 million km and a surface 100 km from the camera. The image at 30 AU from the Sun is the same as at the center, pixel by pixel, also in movement. Bodies whose distances differ by 0.005% keep their order.

## Cinematic and real scale

The visual scale belongs to the renderer, in `web/src/universe/scale.ts`. Masses, orbits and time never change: a test runs both modes and compares every bit of the positions and velocities.

| | Cinematic | Real |
|---|---|---|
| Planets | 0.018 AU × (radius / radius of the Earth)^0.67: the Earth is 422 times larger, and Jupiter 192 | Published radius |
| Sun | 24 times larger | Published radius |
| Moons | Radius of the planet × (real ratio)^0.85 | Published radius |
| Asteroids | 0.0115 AU × (radius / radius of Ceres)^0.42: Ceres is 3,700 times larger, and one of 12 km about 46,000 | Published or estimated radius |
| Distance from a moon to its planet, in radii of the planet | The same up to 3, then 3 × (distance / 3)^0.4 | Real |

The exponents keep the order of the sizes and make small bodies visible. The rings of Saturn end at 2.3 radii, inside the part that is not compressed. A moon keeps its direction from the planet, so it passes in front of the planet at the right moment, but for longer. The compression also changes the visible shape of eccentric orbits a little.

The core knows both radii of each body and uses the visible one for some collisions, see [Physics](physics.md#which-radius-collides). A change of mode only tells it the new sizes: the simulation continues from the same moment.

## Image

The scene is rendered in high dynamic range (16-bit floating point, four samples per pixel), followed by exposure, bloom and tone mapping with the AgX curve, which keeps colors natural in very bright areas. The bloom, `web/src/render/glow.ts`, reduces the image five times with soft filters and adds the results: six passes instead of the twelve of `BloomNode`, which cost more than anything else on WebGL 2. A noise smaller than one step of the screen hides bands in dark gradients.

If the browser loses the graphics card, the engine creates the renderer again and the scene continues. After three losses in one minute, it stops and asks to reload the page.

### Quality levels

| | Low | Medium | High | Ultra |
|---|---|---|---|---|
| Resolution on each axis, relative to the screen | 0.55 | 0.8 | 1 | 1.4 |
| Samples per pixel at edges | 1 | 4 | 4 | 4 |
| Segments around a large body | 128 | 256 | 384 | 384 |
| Samples of a texture seen from the side | 2 | 4 | 8 | 16 |
| Edges of the triangles of asteroids, in pixels | 9 | 6 | 5 | 4 |
| Size of the textures, on each axis | Half | Full | Full | Full |
| Particles of light and dust after impacts | 1,500 | 4,000 | 8,000 | 14,000 |

The menu saves the choice in the browser. The default, "Auto", starts in High, or in Medium on a computer with at most four processor cores or 4 GB of memory, because browsers do not tell the speed of the graphics card. A change creates the renderer again with the function that recovers a lost graphics card, so the simulation and the camera continue.

In every level, `web/src/render/adaptive-resolution.ts` changes the resolution between 46% and 100% of the one in the table. The rules avoid visible changes:

- It goes down when frames miss the refresh of the screen, to the value that the lost time suggests.
- Frames wait for the screen, so their time does not tell how much margin exists. A higher resolution has to be tried. This only happens in the first four seconds after an action of the user or a journey.
- During that time, the page also measures how long the graphics card needs to complete each frame (`frame-work.ts`). A card with its queue full can deliver 60 frames per second and need 50 ms for each one, until it starts to lose them. A resolution that needs more than the time of a frame, or more than 92% of it in two measurements in a row, is left. On WebGL 2 the page has to ask if the card finished, and browsers only let it ask every 4 or 5 ms, so the middle of the last two questions counts. Without that, WebGL 2 lost up to 37% of its resolution for no reason.
- **A card with time to spare lowers its clock**, and the same work then seems slower. On the reference computer, the same view needed from 6 to 14 ms, and 6.5 times more pixels only changed 8.8 ms to 12 ms. The page therefore uses the lowest estimate of the cost, and does not decide with one measurement.
- When frames are late and the card had time to spare, pixels are not the cause, and the resolution stays.
- After that, it only goes down: after two seconds of lost frames, or after four seconds with a small slowness, below 59 frames per second. The second case happens once at most until the next action of the user.
- If fewer pixels do not help, the cause is another one, such as a slow processor. The full resolution returns.
- If the lowest resolution is still slow, "Auto" goes down one level.

Stars always cover the same number of pixels, so a lower resolution makes them larger. Their brightness is corrected to keep the same total light, or the sky would change with the resolution. The interface is part of the page and always uses all the pixels of the screen.

**The first image is prepared completely.** `Stage.prepare()` creates every shader and then draws once, before the image is on the page. What is still empty takes part with one copy without size: the light of impacts, the gas of torn stars, paths and marks. On WebGL 2 the driver translates a shader for its first draw and the image waits for it. Before, the first impact on a computer that had never seen the page stopped the image for 0.13–0.17 s, and 0.3 s when other programs were working. `npm run check:collisions` measures that first impact with shaders that no cache knows.

`npm run check:quality` checks this in Chromium with an artificial load.

## Materials

| Object | Approach |
|---|---|
| Planets and moons | Sphere, scientific maps and their own light, see below |
| Earth | Day, night, clouds, ocean reflection and atmosphere |
| Stars | Calculated surface, edge darkening and corona, for any temperature, see below |
| Asteroids | Blender base shapes and seed-based variation |
| Stars | Map based on real star catalogs |

## Planets and moons

The code is in `web/src/render/bodies/`, and `web/src/scenes/system.ts` places the bodies for each frame.

**Shape and rotation.** Each body is a sphere stretched to its real equatorial and polar radii. `web/src/universe/rotation.ts` turns it around its real pole, from the real orientation on 1 January 2026, with the constants of the International Astronomical Union.

**Textures.** Maps are KTX2 files, which stay compressed in the memory of the graphics card. Each body starts with a map of 1024×512 pixels. When its radius on the page is larger than 90 pixels, the complete map, of up to 8192×4096, is downloaded, decoded in a worker and sent to the graphics card in a frame of its own. It is released 40 seconds after it is no longer needed. The coordinates of the map are calculated for each pixel from the direction of the point, with their derivatives, so there is no seam and the poles are not distorted.

**Light.** All light comes from the position of the Sun. Dusty bodies follow the lunar-Lambert law, almost as bright at the edge as in the center, like the real full moon. Planets with thick clouds become darker at the edge, and air makes the line between day and night softer.

**Shadows.** The planet and moons of the same group hide the Sun from each other, calculated for each pixel with spheres instead of a shadow map, so the edge is exact at any distance. The width of the soft edge comes from the real size of the Sun in the sky of that body.

**Air.** `atmosphere.ts` draws a shell around the Earth, Mars, Venus, Titan and Pluto. For each pixel it adds the light that gas and dust scatter in nine points of the line of sight, after crossing the air twice: from the Sun and to the camera. Gas scatters blue in every direction, and dust mostly forward, which makes the bright line against the light. The same calculation colors the sunlight that reaches the ground, so sunsets are red. The composition of each air is in `air.ts`.

**Earth.** Clouds (`clouds.ts`) are a separate layer, lit through the air, with shade between them and shadows on the ground. The sea reflects the Sun. City lights appear where the Sun is more than about one degree below the horizon.

**Rings.** `rings.ts` draws the rings of the four giant planets as a flat disk. A profile of 4096 points has the color and the part of the light that they stop at each distance from the planet. The light of each pixel is the one scattered once by a layer of particles, so thick rings are bright on the side of the Sun and dark on the other, where thin rings shine. Ice sends light back to the Sun, and the dust of Jupiter and Neptune sends it forward, so those rings are clear only against the light. The planet and its moons cast shadows on the rings, and the rings on the planet, all of them calculated from the position of the Sun. Seen from the edge, the rings fade when they are thinner than a pixel, so they do not flicker.

Approximations:

- Air is about three times taller than the real one, to be visible from space, and has half of the real amount of gas on the Earth, so that the ground stays clear. Light that is reflected several times is an estimate.
- Clouds are one real picture and do not change. Their details in very close views are invented.
- Every body receives the same light, as if the eye or the camera adapted to it. In reality Neptune receives 900 times less than the Earth.
- The relief of the Moon and Mercury is 2.2 times the real one, and that of Mars 6 times. Real slopes are almost invisible at these distances. Relief changes the light but not the outline, and mountains cast no shadows.
- Colors are adjusted by hand to agree with photographs in visible light, because most maps come from filters that the eye does not have.
- Areas without photographs, mainly on Pluto, Charon and Triton, are filled with invented ground. The surfaces of the five moons of Uranus are completely invented.
- Moons look exactly at their planet. The real ones oscillate, the Moon by up to 8 degrees.
- A body never turns faster than 1.6 radians per second on the page. When time is faster than that, the visible rotation is slower than the real one, and later returns to it.
- When the Sun is close to the plane of the rings, as at Saturn in 2026, the real rings are almost dark and their shadow is a black line. Here both follow the square root of the height of the Sun, which keeps the rings bright and their gaps visible in the shadow.
- The narrow rings of Uranus, of 2 to 100 km, are at least 150 km wide, and the faint rings of Jupiter and Neptune are brighter than the real ones. The arcs of Neptune, the F ring and the wide faint rings of Saturn are missing.
- From very close, the rings of Saturn show ringlets that are finer than the map. They are invented.
- Clouds do not move by themselves on Venus and the giant planets, and winds are not represented.

## Stars

`web/src/render/bodies/star.ts` draws the Sun, or a star of any temperature: its color is the one of a black body. `?scene=stars` shows six of them side by side, and `temperature=` changes the star of the solar system and the color of its light on the planets.

- **Surface**: cells of rising gas in two sizes, large waves of heat, dark spots in two bands next to the equator and bright threads around them. Everything is made of noise in space, so there is no seam and no pole. The patterns change without sliding over the surface.
- **Noise**: a worker fills a cube of 96×96×96 points when the scene opens, in about half a second, and the shader reads it. Calculating the same noise in each pixel took 26 ms per frame, and reading it takes 2.7 ms. The cube repeats, but it is cut at an angle that never lines up with the surface. The clouds of the Earth use it too.
- **Corona**: light and streamers around the star, calculated from the distance between each line of sight and its center.
- **Brightness**: 26 times white from far away, where the star is a glare, and about 1 when it covers the page, as an eye that adapts. This keeps the other bodies visible.

- **Hot stars**: over about 8,000 K the surface is smoother, brighter and has no spots, because their heat leaves as light and not in moving gas.
- **Stars of the user**: the light of a star grows with its mass to the power of 3.5, and its temperature comes from that light and its radius. Each planet and asteroid is drawn with one light, so with several stars it takes the direction of the one that gives more light there, and a mix of their colors. The change from one to another is gradual. Shadows from the other stars are not drawn.

Approximations: the cells are about 30 times larger than the real ones, which would be invisible. A white balance of 10,500 K and stronger colors make the difference between temperatures clear; with the one of the eye, the Sun is white. Spots are invented and do not follow the solar cycle.

## Asteroids

1. Blender creates 30 base shapes with several levels of detail.
2. Each asteroid has a seed that selects its shape and changes proportions, rotation, color and surface.
3. Instancing draws all the asteroids with the same level of detail together, with any mixture of shapes.
4. Distant asteroids become points with matching brightness.

### The belt

`web/src/render/asteroids/belt.ts` decides in each frame how to draw each asteroid, from its radius on the image:

| Radius in pixels | Drawing |
|---|---|
| Less than 2 | A point with the light of a lit ball with the same size, color and phase |
| From 2 to 3.6 | Both. The light of one goes down while the other one grows |
| More than 3.6 | A mesh, with triangles whose edges have about 5 pixels. See the quality levels |

- Meshes outside the view are not drawn. Points are cheap: all of them are one draw of the same buffer.
- Before a level of detail takes the place of another one, its vertices have moved to the triangles of the next one, so nothing jumps.
- A long asteroid seen from its end has less light than a ball. The point follows the outline of the shape when it is close to become a mesh.
- In cinematic mode, asteroids with less than 1.15 pixels of the page are brighter than in reality, or the belt would be invisible from far away. In real mode they are not, so the belt looks almost empty, as the real one. An option marks each asteroid with a point of 0.75 pixels: it shows where they are, not their size or light.
- Every buffer has its final size from the start. `npm run check:belt` counts the reservations of memory of the graphics card during a flight, which must be zero, and measures the light of an asteroid during a slow approach.
- Asteroids turn with their real period, or with one between 5 and 20 hours when it is unknown. The axes are invented. No turn is faster than 1.6 radians per second on screen.
- They do not cast shadows on each other. In reality they are too far apart.

### Ground of the asteroids

The maps of the shapes end at details of 1% of the radius. From closer, `web/src/render/asteroids/ground.ts` calculates the rest in each pixel, from the position and the seed of the asteroid:

- **Craters and stones**: one or none in each cell of four grids, from 34 to 780 cells in each radius. Old craters are shallow, new ones have bright rock around them, some areas have more of them, and none is a perfect circle. Large stones are rare, except on Bennu.
- **Dust**: five sizes of waves, up to 1,900 in each radius, change the slope and the brightness.
- **Cost**: each part starts when it has some pixels, and empty cells end early. A surface that covers the page is the most expensive view of the belt: see [performance](performance.md#ground-of-the-asteroids).

The surface depends on the kind that the data gives to the asteroid:

| Kind | Look |
|---|---|
| Rocky | Reddish dust. On steep slopes, where dust falls, the rock is brighter and less red, as on Ida and Eros |
| Rich in carbon | Dark and gray, with more stones |
| Metallic | Dust with a wide and weak reflection of the Sun, stronger on steep slopes |

The seed changes the shape, proportions, color, roughness, number of craters and stones, law of the reflected light, axis and, when it is unknown, period. `web/tests/asteroid-appearance.test.ts` checks that each asteroid is always the same, and that no two of each 100 have the same look.

Approximations: everything on this ground is invented, also on Bennu and Eros, where it only adds what is smaller than the measured details. The look of metallic asteroids is a guess: no spacecraft has seen one that is mostly metal from close. Small craters and stones do not cast shadows.

### Bennu and Eros

Both have the shape that their missions measured: Eros from the images of NEAR Shoemaker and Bennu from the laser altimeter of OSIRIS-REx. `tools/assets/measured_asteroids.py` runs Blender, which measures the original model with 4.2 million rays towards its center, and saves it on the same grid as the library below:

```sh
uv run --with spiceypy==8.4.0 python tools/assets/measured_asteroids.py <sources> --blender <program>
```

- The most detailed level has 131,072 triangles, the maps of normals have 1536 × 1536 pixels, and each body needs less than 5 MB. They are downloaded when the camera approaches.
- Poles, prime meridians and speeds of rotation are the measured ones, so the side that is seen at each moment is the real one for the real speed of time.
- **Dust**: most of the light follows the Lunar-Lambert law, as on the moons, and between 25% and 60% the law of a matte surface, which shows the relief better.
- **Own shadows**: the maps have the height of the horizon in eight directions. A point is dark when the Sun is under the horizon in its direction.

Approximations: rays towards the center cannot see what is under an overhanging rock. The camera cannot be closer to the center than the longest side of the asteroid. The differences of brightness on the ground are invented, and Bennu is much brighter than in reality, where it is darker than asphalt. The edges of shadows are softer than the real ones.

### Library of shapes

![The 30 shapes, and the levels of detail of one of them](asteroid-shapes.jpg)

`tools/assets/asteroids.py` runs Blender without its interface and creates everything from seeds. The program is an option or the variable `BLENDER`, and `basisu` 2.50 must be installed:

```sh
python3 tools/assets/asteroids.py --blender <program>            # create the library
python3 tools/assets/asteroids.py --blender <program> --check    # compare with the files
```

It takes about three minutes. Blender 5.3.0 always gives the same files, byte by byte. The files are in the repository, so the application and the checks do not need Blender.

- **Kinds**: 10 angular fragments, 7 long and bent ones as Eros, 4 piles of rubble with a ridge at the equator as Bennu, 3 round ones, 3 of two joined bodies as Itokawa, and 3 with craters almost as large as themselves as Mathilde.
- **Surface**: craters from 1.3% of the radius up to half of it, where the small ones are the most common, with raised edges and flat bottoms; boulders, broken ridges and grooves. A large crater makes the shape irregular; small ones only change the maps.
- **Grid**: every shape is the same square grid, folded into a closed surface as in an octahedral map. All of them share their triangles, the place of a vertex is also its coordinate in the maps, and the vertices of a level are also in the previous one. One draw can therefore mix shapes, and a level can turn into the next one without a jump.
- **Levels**: 32,768, 8,192, 2,048, 512 and 128 triangles, all with the same volume.
- **Maps**: 512 × 512 pixels with the normal, calculated from two million triangles, and the visible part of the sky; 128 × 128 pixels with the height of the horizon in eight directions, for the shadows that a body casts on itself. The square has a border where the image continues, which hides its edges.

The complete library has 15 MB, and is downloaded after the first image.

## Impacts

`web/src/universe/aftermath.ts` turns each report of the physics into what is left on screen, and two parts of the renderer draw it. Nothing here changes the simulation.

**How large and how hot.** Three numbers decide everything, and they come from the impact:

- The **speed** decides the heat: below 1.5 km/s rock breaks without melting, and above 9 km/s it melts.
- The **size of the mark** comes from the law for craters where gravity decides the size (Collins and others, 2005). An asteroid of 12 km leaves a crater of more than 100 km on the Earth, as Chicxulub. On a planet of gas, the dark cloud follows the cube root of the energy, from the ones that comet Shoemaker-Levy 9 left on Jupiter in 1994.
- The **energy, compared with the one that holds the body together**, decides how much of the world takes part: from a mark, to a wave of heat that goes around the planet and leaves an ocean of molten rock.

**On the surface** (`bodies/wounds.ts`): each world shows up to eight marks, with a wall, rays of ejecta and molten rock that cools from the edges and through the cracks of its crust. The color of the hot rock is the one of a black body. Older marks become ash that covers part of the world, and their smoke darkens the air. City lights, clouds and the reflection of the sea disappear there. The marks are stored along the axes of the body, so they turn with it.

**Light, sparks and dust** (`impacts/`): the graphics card moves up to the number of particles of the quality level, in one draw. Each one is written once, in the place of the oldest one, so the limit cannot be passed. Dust receives the light of the star and hides what is behind it. What a small impact throws turns with the ground. After a giant one, a hot disk turns around the planet, faster on the inside.

**Fragments** start as hot as the impact and cool to the rock, metal or carbon of the body they come from.

**The turn of a world** follows the angular momentum that the simulation calculates. After an impact as the one that made the Moon, the Earth turns once in four and a half hours. It continues from the orientation that it had, without a jump.

What is not real, to see it in a minute:

- Everything cools in less than two minutes of the animation, instead of the years or millions of years of real rock. The animation goes a little faster when time does, and stops in a pause.
- In cinematic mode, bodies are larger, and a mark is at least as large as the body that is seen to hit.
- Sparks are slower than what an impact really throws.
- The fragments with mass belong to the physics, but the sparks and the dust on screen do not. The report of the impact has the mass of the real dust, which only makes the image denser.

With reduced motion in the system, flashes have a quarter of their light. An undo removes everything that the impact left.

## Gravity

`web/src/universe/gravity.ts` is the only source of the field for everything that shows it. It reads the massive bodies of the world for each frame, and changes nothing in them. `web/src/render/gravity/field.ts` does the same calculation on the graphics card, with the bodies as uniforms. It needs no compute shader, so WebGPU and WebGL 2 run the same code.

**Scale.** In cinematic mode, the field around each body has the scale of the body, see [decision 25](decisions.md#25-the-field-has-the-scale-of-each-body):

| Distance on screen, in visible radii | Real distance |
|---|---|
| Planets and moons, up to 3 | The same number of real radii |
| From there to 11.2 | The inverse of the distance of the moons, up to 80 real radii |
| From 11.2 to 24.6 | A gradual change to the distance on screen |
| Stars, up to 1, and from 2.6 | The same number of radii, and the distance on screen |

The distance never goes back, so each value of a body appears once in each direction. The number at the pointer is not read from the image: it is the real field at the real place that the image shows there.

**Limits.** Inside a body the field falls to zero at its center. Values go from 1e-8 to 270 m/s² in the solar system, so colors follow their logarithm, from 1e-6 to 1,000 m/s² (`strengthLevel`). What is outside this range has the color of its end.

**Small moons.** A moon with less than 0.3 pixels is added to its planet.

`npm run check:field` compares about 30,000 places around every body, and in the whole system, with the C core:

| | Largest difference, WebGPU and WebGL 2 |
|---|---|
| Real scale | 0.003% |
| Cinematic scale, with the same calculation in double precision | 0.003% |

### Lines

`render/gravity/lines.ts`. Each line starts on the surface of a body and goes against the attraction, so all of them end at the body where they started, and two of them never cross in space. On the page they can, as any lines at different distances.

- Two small passes write the points of every line in an image, 72 for each line and one row for each line. The first pass calculates one of every eight points, and the second one the others from there, which needs a fifth of the work of starting again for each point. Each step goes a part of the distance to the closest body, with the midpoint method. Each frame runs one of the two passes, so the shape of a line is up to two frames old. The points are relative to their body, so the lines still move with it in every frame.
- The number of lines is the same for every planet. In reality they would follow the mass, and the Earth would have one line for each 333,000 of the Sun.
- A point of the surface where the attraction does not go to the center of the body has no line. This happens at small moons: at Enceladus the pull of Saturn is six times the gravity of its own surface.
- Lights fall along the lines toward the mass, which shows the direction. For people who prefer less movement they are still, and their tail shows it.
- Lines disappear with the size of their body on the page, next to the camera and in front of their own body.

`check:field` reads the points back from the graphics card and follows the attraction from the far end of each line, with steps five times shorter. All of them arrive at their own body, and none goes through another one.

### Map

`render/gravity/plane.ts`. A plane through the body in the center, which can be moved and tilted. Its color is the strength at each pixel, and its lines join places with the same potential. Their interval is a power of two that changes with the slope, so that they have a similar distance on the page everywhere. Where the slope grows, every second line disappears gradually.

In cinematic scale the potential of these lines is the one whose slope is the attraction *as it is drawn* (`GravityField.drawnPotential`), so they cross the lines of the field at right angles. Their shape is useful and their values are not, so the page gives no numbers for them.

Between two bodies whose masses differ less than 20 times, a mark shows the place where their pulls cancel out.

### Grid and sheet

`render/gravity/grid.ts`, with the calculation and its explanation in `universe/deformation.ts`. The grid is a drawing of the gravitational potential. **It is not an image of spacetime**, and distances along its lines have no meaning.

**The function.** Each body moves the points around it toward its center. A point at a distance `r`, where the potential of the body is `P = -GM / r`, goes to

`r' = r / sqrt(1 + (P / Pw)²)`

`Pw` is the potential at the distance `w`, the width of the well, so this is also `r² / sqrt(r² + w²)`. Far away nothing moves, and at the distance `w` a point loses 29% of its distance. `r'` always grows with `r`, so no point passes another one.

**The width** is `4 × (surface potential / the one of the Earth)^0.2`, in radii of the body. The real potentials of the surfaces of the Moon, the Earth, Jupiter and the Sun go from 1 to 68,000, and the widths from 2.2 to 20 radii, so all of them fit in the same kind of image, in the correct order. From far away, each body has the well of one with a radius of at least 1.8% of the distance of the camera. Without this, the well of the Sun would be a point in the view of the whole system. The user can change the depth of all wells.

**Several bodies.** They move the grid one after the other, from the heaviest one. Each movement can be reversed, so all of them together also can, and the grid never turns inside out. With a sum of movements, two close bodies could pull a point past each other. As the later movements also move the centers of the first ones, the page calculates where each center has to be at the start, with the inverse functions. The bottom of each well is then exactly at its body. `web/tests/deformation.test.ts` checks both.

**The cells** follow the distance of the camera in steps of two. When it moves away, one of every two lines disappears gradually. The grid is centered on the body in the center and goes with it. A well needs 0.35 s to appear or to follow a new mass, so an impact does not make the grid jump.

**The image.** The part of the grid at the distance of the center stands out: lines close to the camera, far behind and in front of the body are weaker. Each corner of a cell has a small light, which shows the depth. The colors are the ones of the strength of gravity, brighter where it is weak.

**The sheet** is the usual drawing with a flat grid, for comparison: under each body it sinks by `0.55 × w² / sqrt(d² + w²)`, where `d` is the distance. Bodies stay in their place over it. What is far out of the view does not move the sheet down, it only tilts it: around the Earth it falls toward the Sun.

`check:field` compares the points of the grid on the graphics card with the ones of the page. The largest difference is 0.018% of the distance to the body.

### Colors

`universe/gravity-ramp.ts` has seven colors from dark blue to pale yellow. Their lightness always grows. `web/tests/gravity-ramp.test.ts` checks it, and that neighbors stay apart, for normal vision and for complete protanopia, deuteranopia and tritanopia.

### Black hole

`attract` and `attraction` know a black hole by its radius, because no other body is as small as its own horizon. Its well has a limit of 40 radii (`wellWidth`): the potential of the horizon is the same for every mass and would give 236 radii, wider than the whole inner system. So the wells of two black holes can only be compared by the size of their horizons, and the page still says that the grid is not real space.

**The grid in space and the lines follow the bent light.** Each of their points moves to where the light around the hole shows it, as every other thin object (`bendLine` in `render/gravity/strips.ts`). They end at the edge of the shadow, and a line whose next point is seen on the other side of the hole is cut there, so nothing crosses the darkness. Only the first image is drawn: a second image of a drawing would explain nothing. **The map and the sheet stay straight**, because they are diagrams over the image and not things in space.

## Marks and scale of a black hole

Three circles can show the distances that matter, on the plane of the axis of the hole or of its [disk](#disk-of-a-black-hole): the photon sphere (1.5 `rs`), the capture radius of what falls from far away (2 `rs`) and the last stable orbit (3 `rs`). They are off, except in the scenes that explain them, and the details of a black hole have a switch. `web/src/render/technical/hole-marks.ts` draws them. The image of the hole itself is in [Black hole](#black-hole-1).

In cinematic scale, a black hole with less than 4.3 million solar masses is enlarged: its visible radius grows with the mass to the power of 0.08, from 0.027 AU for 2.5 Suns to 0.085 AU. From there, it has its real size in both scales.

The user can make a hole 2 or 4 times larger than that, as an artistic choice. It multiplies the same law, so it does nothing in real scale.

An enlarged hole also moves what is drawn around it, with the law of the moons: up to three horizon radii, the image is an enlarged copy of the real one, so the circles, the orbits and the bodies agree, and a body disappears exactly when it touches the horizon on screen. Farther away the distances are compressed, and everything is in its real place again after some AU. The order of the distances never changes. `holeFactor` in `web/src/universe/scale.ts` calculates it, and the user who places a body in the image uses its inverse.

What falls inside the last stable orbit has an orange path, which stays for nine seconds after the capture (`recent-paths.ts`). A circle leaves the edge of the shadow at the moment of a capture. With reduced motion, it only fades.

## Gas of a torn star

The physics gives 3,000 points. `web/src/render/stream/` draws them as one continuous stream, on the processor and with a single draw of soft ellipses that add their light.

- **Shape.** Each part remembers the six parts that were around it in the star. Where they are now says how the gas between them is stretched and squeezed, and the image of that ellipsoid is the ellipse of the part. Distances are measured along circles around the hole, so a stream that turns around it stays curved.
- **Brightness and temperature** fall with the density, but much less than in reality: with its powers 0.33 and 0.24. The density falls more than a million times in an hour, and with the real law all of it except the first minute would be black. The color is the one of a black body with that temperature, never below 2,100 K, and up to 2.6 times hotter next to the horizon. This is an illustration: the physics does not calculate temperatures.
- **Cost.** When the ellipses cover more than five times the screen, only a part of them is drawn, with more light each.
- In cinematic scale the gas starts with the size that the body had on screen, and takes its real place within a second. Near an enlarged hole it follows the same law as everything else.

**The camera and the clock have a course** (`web/src/universe/course.ts`): a disruption lasts seconds and the return of the gas lasts hours. The pace and the distance change by equal factors in equal times. As soon as the user moves the camera or changes the speed, that one is theirs.

## Disk of a black hole

`web/src/render/lens/disk.ts` draws the gas around the hole that bends light, with every image that light makes of it. Everything it uses is in `Disk`, in `web/src/universe/accretion.ts`: the mass, the radii, the axis, what falls each day, the luminosity, that luminosity as a part of the limit of Eddington, and the temperature. `World.disks` has them for the moment on screen. The disk of any other hole is a flat ring (`web/src/render/technical/hole-disks.ts`).

**Its images.** The disk is a plane without thickness. The light of a pixel crosses that plane every half turn around the hole, and [the curve of that pixel](#black-hole) says at which distance.

| Crossing | What it shows |
|---|---|
| First | The disk in front of the hole, and its far side, as an arch above the shadow |
| Second | The other face of the disk, as a ring against the edge of the shadow |
| Third | A ring thinner than a pixel in most views |

The second and third images can be thinner than a pixel. Their edges are not found by samples: the opposite question of the lens gives the angle where each one starts and ends, so the part of the pixel that they cover is exact. The fourth crossing would be 23 times thinner than the third, and is not drawn.

**What is physical, in both kinds of colors:**

- **Where it starts.** At the last stable orbit, 3 `rs`. Gas that is closer falls too fast to shine.
- **How hot each radius is.** The one of a thin disk (Shakura and Sunyaev, 1973).
- **Brightness and color of each side.** Gas next to the hole turns at 0.4–0.5 of the speed of light. The light of the side that comes closer has more energy, and all of it loses some while it climbs away from the hole. The brightness changes with the fourth power of that energy. It has the formula of Luminet (1979), and the application agrees with it within 0.002%.
- **The direction of the turn**, from the momentum of the gas in the simulation.

**What is chosen for the image:**

| | Cinematic colors (default) | Physical colors (`colors=physical`) |
|---|---|---|
| Temperature | The hottest gas has 6,400 K at the limit of Eddington, and the rest is colder in the right proportion | The one of the simulation, in general much hotter, which is blue everywhere |
| Fall of the brightness to the outside | With the power 2.6 of the heat, instead of 4, so the outer gas is visible | The part of the light that eyes see |

- **How much light.** With `s`, the part of the limit of Eddington, it is `2.2 s^0.7 / (1 + s^0.7)` in both. It always grows when the real one does, but the real one changes by a million times.
- **Texture of the gas.** It is invented. It turns with the speed of the orbit at each radius, so it would be wound up for ever. Two patterns with a limited life take turns, each time with another part of a volume of noise, so there is no repetition and no seam around the disk. Details that are smaller than a pixel disappear before they can flicker.
- **Speed.** A disk around a large hole turns at its real speed, 33 minutes for a turn at 3 `rs` with 4.3 million Suns. When that would be faster than 1.15 radians for each second on screen, the whole disk becomes slower, with the right relation between its radii.
- **The outer edge** is soft, at 2.2 times the mean radius of the gas and at most 80 horizon radii. Around an enlarged hole, distances follow `holeFactor`, like everything else.
- **A new disk grows.** The simulation adds all the gas that arrives to the whole disk at once. On screen it starts as a ring at the mean radius of the gas and reaches both edges in a quarter of a turn. Real gas needs many turns. A disk that exists at the start of a scene is complete.
- **No thickness and no scattered light.** From exactly the side only the bent images are visible. There the plane is turned by a fifth of a degree at most, because light would cross it in no definite direction. The disk does not illuminate itself with bent light.

## Technical view

`web/src/render/technical/` draws bodies as spheres and points, and orbits and trails as lines with a width in pixels.

- Bodies have their real size. When it is too small to be seen, a marker of a few pixels takes its place. Moons disappear when they are too close to their planet on the page.
- **Orbits** are the ellipses that bodies would follow if only their parent attracted them, calculated again for each frame. A planet with moons uses the center of mass of the group. Points are closer to each other near the body, so the line meets it even in a close view.
- **Trails** are the real path during the last turn at most. They have one point every two degrees, so fast and slow orbits look the same. A body that turns more than 40 degrees between two frames has no trail.
- **Paths around a black hole** are the real ones too, for eight turns. Behind the hole the image turns much faster than the path, so a segment there has up to 40 parts.
- Among small bodies, only the selected one has an orbit and a trail.
- The near plane of the camera follows the distance to the closest body, which allows views from 100 AU down to a few kilometers.

## Sky

`web/src/render/sky.ts` draws the sky of every scene from two sources, both in the ecliptic frame of the simulation:

- **The Milky Way** is NASA's Deep Star Maps 2020, in `milky-way.webp`. `tools/assets/milky_way.py` removes the noise of its faint stars and the uniform glow, and stores cube roots, so that 8 bits are enough for dark areas.
- **The stars** are 65,000 real ones, up to magnitude 8.5. The 9,096 brightest come from the Yale Bright Star Catalogue and the rest from the points of the Deep Star Maps. The map is white for every star brighter than magnitude 4.5, so only the catalog can give them a high dynamic range. `tools/assets/stars.py` joins both.

A picture of the stars would lose sharpness, and stars would flicker when gravity stretches it. Instead, `star-catalog.ts` puts the stars in the cells of six grids over a cube, with one star per cell at most. To color any direction, the shader reads one cell of each grid and calculates the distance to its star. A star is always as large as a pixel of the screen, and gravity changes only its brightness. The sky around a black hole is this one, with several images of the same star.

Approximations: differences of brightness are 5% smaller than the real ones on the scale of magnitudes, and bright stars are up to 2.6 times wider, as in photographs. The Milky Way is brighter than the eye sees it. About 12% of the stars, almost all fainter than magnitude 6 and next to others, do not fit in the grids. The magnitudes under 6.5 are estimated from the order of brightness. The sky does not change with the place of the camera, because the stars are too far away.

## Black hole

`web/src/render/lens/` bends the light of the main scene with the exact paths of general relativity around a hole that does not rotate. Lengths are in radii of the horizon (`rs`) as it is on screen. One black hole bends light at a time: the one that looks largest. Another one has to look 25% larger to take its place, so two similar holes do not alternate. The user can also choose one, which then keeps it (`World.bending`). The others are dark spheres, with a flat disk.

**One curve for each pixel.** Light stays in a plane, so its path is one curve: the inverse of the distance to the hole, by the angle around it. Seen from the end at the sky, that curve depends on a single number, so one table has all of them (`pathTable`, 256×256, always the same). A pixel only has to know which curve it is, where on it the camera is (`start`) and where it is closest to the hole (`turn`). For a camera at a fixed distance, both depend only on the angle from the center of the hole. The page calculates them for 2,048 angles when that distance changes, in about 1.5 ms, with more of them next to the edge of the shadow.

| Question | Answer |
|---|---|
| Where does the light of a pixel come from? | `2 × turn − start` is the angle around the hole of the direction in the sky |
| Which distance does it have after some angle around the hole? | One reading of the table |
| Is it dark? | The edge of the shadow has an exact formula (Synge, 1966) |
| Where in the image is something? | The opposite question. The graphics card searches the answer for 128×256 places when the camera moves, and one step of Newton on the exact path corrects it |

**The sky** (`backdrop.ts`) is read once for each pixel, in the direction where the light comes from and over the area that the pixel covers there, which is also calculated from the paths. The Milky Way keeps its sharpness and stars stay points. There is no second image and no border: the bent sky is the sky of the scene. Without a black hole, nothing of this is calculated.

**Color.** Light that falls towards the camera gains energy, and the sky becomes bluer and brighter near the hole, as if all of it had 6,500 K.

**Bodies** (`sight.ts`). Planets, moons and stars are not drawn in the place where they are, but where their light arrives from. The vertices of each layer (ground, clouds, air, rings and corona) ask the lens the opposite question, twice: for the main image, and for the light that goes around the other side of the hole. Both are the same mesh and the same material, drawn two times. Their light, shadows and maps are calculated for the place where the body really is, and for the direction in which the light leaves it.

- **A ring.** When the line behind the hole crosses a body, one point of it is seen as a whole ring. The grid of the body has its center there, with a tiny hole, and the same number of points in each direction from it. The two images then meet in the ring.
- **Order.** The depth of everything is its place along the light, so a planet can be in front of the shadow and behind the disk in the same image. Layers that are transparent calculate which part of their light the gas hides.
- **Names and clicks** use the same paths, calculated by the page.
- **Far from the hole**, when a body would move by less than 0.08 pixels, it is drawn as usual, and so is everything in a scene without a black hole.

**Small things** (`small.ts`): asteroids, sparks, dust and the gas of a torn star. Only the center of each one is followed. How its light bends next to the center says how much larger the image is along the circle around the hole and across it, and in which direction, so a point becomes a small arc. A larger image has more light, because its surface keeps the same brightness.

- **Second image.** Every shape has a second copy of its triangles, which is drawn only next to a black hole. An image with less than 0.15% of the light of the main one is left out before its path is followed. That is the simplification of distant bodies: most of a belt has no visible second image.
- **Shadow.** Nothing is seen inside of it unless it is in front of the hole. Each pixel of the gas checks the edge of the shadow too, because an ellipse can be larger than its distance from it.
- **Limits.** An image is at most 14 times larger, and never longer than 45% of its distance from the center, because it is flat and cannot follow a ring.
- **Lines** of orbits, trails and paths bend with their main image only, or they would cover the ring. The views of gravity and the marks of the horizon do not bend: they are drawings of space, and not things that send light.

**A belt around a black hole** (`web/src/universe/ring.ts`). The asteroids of the scene `lesson=belt` are invented, and the page says it. Each one has the speed of a circular orbit in the gravity of the model. A disk that shines gives light to everything around it, as a star.

**Movement of the camera.** A camera that follows a body has the velocity of that body from the hole. The sky moves towards the direction of the movement and is bluer there. For this, bodies are drawn where they were when their light left, so the one that the camera follows stays in front of it. Turning around a body with the pointer is not a movement in space and changes nothing. With reduced motion, the camera is always at rest.

**From near and far.** The camera can go to 4 `rs` from the center. From closer, the shadow covers the whole page. A camera that follows a body can go to 1.8 `rs`.

**Quality levels** change the number of pixels and of samples, as in the rest of the scene. The method has no steps that could be fewer.

`npm run check:black-hole` compares the shaders of the application with `geodesic.ts`, which integrates each path directly and shares nothing with them, and measures the shadow in the final image during an approach:

| Quantity | Largest error, equal on WebGPU and WebGL 2 |
|---|---|
| Direction of the sky, from 1.8 to 3,000 `rs`, in pixels of a page of 1,080 lines | 0.10 |
| Place of the main image of a body, from 1.8 to 3,000 `rs` | 0.83 |
| The same next to the camera, closer than a tenth of its distance to the hole | 3.9 from 6 `rs`, and 1.1 from farther |
| Size of something small in both images | 8.3% |
| Place of an asteroid, compared with a sphere at the same place | 0.16 |
| Light inside the shadow of 1,500 asteroids, or of a stream of gas, behind the hole | 0.000%, and 3.8% and 12.7% when they are in front |
| Place of the second image of a body, whose light goes around the other side | 0.43 at 1.8 `rs`, 0.22 at 3 `rs` and less from farther |
| Distance to the hole of what a pixel sees | 0.035% |
| Energy of the light of the gas of a disk, against the formula of Luminet (1979) | 0.002% |
| Edges of a sphere in the page, behind the hole, next to it and in front of it, in six positions | 0.72 pixels of a page of 1,080 lines |
| Radius of the shadow in the image, at 23 distances from 60 to 7 `rs` | 0.42% |
| Change of that error between two images of the approach | 0.06% |

Approximations:

- The hole does not rotate and has no charge. A rotating one would have an asymmetric shadow.
- An enlarged black hole bends light as if it had the size that it has on screen. Its mass and the orbits do not change.
- Bodies are drawn where they are now, and not where they were when their light left, unless the camera follows a moving one.
- The light of a star reaches planets, and their shadows other planets, along straight lines.
- Something next to the camera is drawn up to 0.2° from its place, because the table has few values there. Everything around it has the same error, so nothing moves apart.
- A small body has one light for its whole image, and its shape is an ellipse and not a part of a ring.
- The third image of a body, and the next ones, are not drawn. They would be thinner than a pixel, next to the edge of the shadow.
- Bodies do not become dimmer or redder deep in the gravity of the hole. Closer than 3 `rs` that would be visible.

## Compatibility

Materials are written in TSL, the Three.js shading language, for WebGPU and WebGL 2. Compute shaders may improve performance, but no essential feature may depend on them.
