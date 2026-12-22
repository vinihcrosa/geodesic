# Credits

Every third-party asset, dataset or piece of code that enters the repository is listed here with its source, author, license and changes.

## Included in the repository

| Item | Source and author | License or terms | Changes |
|---|---|---|---|
| `web/public/textures/milky-way.webp` | [Deep Star Maps 2020](https://svs.gsfc.nasa.gov/4851), file `milkyway_2020_4k.exr`. NASA/Goddard Space Flight Center Scientific Visualization Studio, visualization by Ernie Wright. Gaia DR2: ESA/Gaia/DPAC | [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) | Values limited to 0.5, stored as square roots in 8 bits and compressed as WebP by `tools/assets/milky_way.py` |
| `tables.ts` and `shader.ts` in `web/src/render/black-hole/` | [Black hole shader](https://github.com/ebruneton/black_hole_shader), copyright 2020 Eric Bruneton | BSD-3-Clause, reproduced in both files and in `web/public/licenses.txt` | Ported from C++ and GLSL to TypeScript and TSL; camera without movement; tables calculated when the scene opens; different disk, time variable and antialiasing |
| `web/src/data/solar-system.json`, `core/tests/reference/solar-system.txt` and `core/tests/reference/horizons.txt` | [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/), NASA/JPL-Caltech, with the ephemerides DE441, mar099, jup365, sat441l, ura184, nep098 and plu060. Masses and radii: NAIF kernels [gm_de440.tpc and pck00011.tpc](https://naif.jpl.nasa.gov/pub/naif/generic_kernels/pck/), and Brozovic and Jacobson (2024) for Pluto and Charon. Flattening of planets: logs of the [satellite ephemerides](https://ssd.jpl.nasa.gov/ftp/eph/satellites/bsp/) and header of [DE440](https://ssd.jpl.nasa.gov/ftp/eph/planets/ascii/de440/), JPL | Public scientific data, see the [NAIF rules](https://naif.jpl.nasa.gov/naif/rules.html) | Converted to project units and moved to the center of mass by `tools/data/solar_system.py` |

Data and formulas, without copied code or files:

| Item | Source |
|---|---|
| IAS15 integrator, in `core/src/ias15.c` | Rein and Spiegel, [MNRAS 446, 1424 (2015)](https://arxiv.org/abs/1409.4779), and Pham, Rein and Spiegel, [Open Journal of Astrophysics 7 (2024)](https://arxiv.org/abs/2401.02849). Written from the papers, without code from REBOUND |
| Color of black bodies, in `web/src/render/blackbody.ts` | Fit of the CIE 1931 functions by Wyman, Sloan and Shirley (2013) |
| Random numbers | PCG (O'Neill) and mulberry32 (Ettinger) algorithms |

Libraries installed by npm, such as Three.js and React, keep their licenses in their packages.

## Planned sources

| Source | Planned use | License or terms |
|---|---|---|
| [Solar System Scope textures](https://www.solarsystemscope.com/textures/) | Planet and moon textures | CC BY 4.0 |
| [JPL Small-Body Database](https://ssd-api.jpl.nasa.gov/doc/sbdb_query.html) | Asteroid orbits | Source to be credited |
| [USGS small bodies](https://fdp.astrogeology.usgs.gov/fdp/smallbodies/) | Shapes of real asteroids | Confirmed per model before inclusion |

## Reference only

[REBOUND](https://github.com/hannorein/rebound) (GPL-3.0) is used outside the application to compare numerical results. `tools/reference/rebound_reference.py` runs an external installation and saves the numbers in `core/tests/reference/`. None of its code is included.
