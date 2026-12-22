# Credits

Every third-party asset, dataset or piece of code that enters the repository is listed here with its source, author, license and changes.

## Included in the repository

| Item | Source and author | License or terms | Changes |
|---|---|---|---|
| `web/public/textures/milky-way.webp` | [Deep Star Maps 2020](https://svs.gsfc.nasa.gov/4851), file `milkyway_2020_8k.exr`. NASA/Goddard Space Flight Center Scientific Visualization Studio, visualization by Ernie Wright. Gaia DR2: ESA/Gaia/DPAC | [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) | Smoothed, without the uniform glow, limited to 0.25, stored as cube roots in 8 bits and compressed as WebP by `tools/assets/milky_way.py` |
| `web/public/textures/stars.bin`, stars up to magnitude 6.5 | [Yale Bright Star Catalogue, 5th edition](http://tdc-www.harvard.edu/catalogs/bsc5.html), D. Hoffleit and W. H. Warren Jr., 1991, distributed by the Astronomical Data Center of NASA | Public scientific data | Position moved to 2026, in the ecliptic frame, with the temperature calculated from the color, by `tools/assets/stars.py` |
| `web/public/textures/stars.bin`, fainter stars | [Deep Star Maps 2020](https://svs.gsfc.nasa.gov/4851), file `starmap_2020_4k.exr`, with the same credits as the Milky Way | [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) | Position, order of brightness and color of each point, by `tools/assets/stars.py` |
| `tables.ts` and `shader.ts` in `web/src/render/black-hole/` | [Black hole shader](https://github.com/ebruneton/black_hole_shader), copyright 2020 Eric Bruneton | BSD-3-Clause, reproduced in both files and in `web/public/licenses.txt` | Ported from C++ and GLSL to TypeScript and TSL; camera without movement; tables calculated when the scene opens; different disk, time variable and antialiasing |
| `web/src/data/solar-system.json`, `core/tests/reference/solar-system.txt` and `core/tests/reference/horizons.txt` | [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/), NASA/JPL-Caltech, with the ephemerides DE441, mar099, jup365, sat441l, ura184, nep098 and plu060. Masses and radii: NAIF kernels [gm_de440.tpc and pck00011.tpc](https://naif.jpl.nasa.gov/pub/naif/generic_kernels/pck/), and Brozovic and Jacobson (2024) for Pluto and Charon. Directions of the poles, prime meridians and speeds of rotation: `pck00011.tpc`, from the IAU working group (Archinal et al., 2018). Flattening of planets: logs of the [satellite ephemerides](https://ssd.jpl.nasa.gov/ftp/eph/satellites/bsp/) and header of [DE440](https://ssd.jpl.nasa.gov/ftp/eph/planets/ascii/de440/), JPL | Public scientific data, see the [NAIF rules](https://naif.jpl.nasa.gov/naif/rules.html) | Converted to project units and moved to the center of mass by `tools/data/solar_system.py` |
| `asteroids-*.bin` and `names-*.txt` in `web/public/belt/`, `web/src/data/asteroids.json` and `web/tests/reference/asteroids.json` | [JPL Small-Body Database](https://ssd-api.jpl.nasa.gov/doc/sbdb_query.html) and [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/), NASA/JPL-Caltech | Public scientific data | Orbits moved to 1 January 2026, and missing sizes, masses and kinds estimated, by `tools/data/asteroids.py` |
| `web/src/data/visited-asteroids.json` and `web/tests/reference/visited-asteroids.json` | [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/) and [JPL Small-Body Database](https://ssd-api.jpl.nasa.gov/doc/sbdb.html), NASA/JPL-Caltech, which name the publication of each value. Rotation: NAIF kernels [pck00011.tpc](https://naif.jpl.nasa.gov/pub/naif/generic_kernels/pck/) and [bennu_v17.tpc](https://naif.jpl.nasa.gov/pub/naif/pds/pds4/orex/orex_spice/spice_kernels/pck/), of the OSIRIS-REx mission | Public scientific data, see the [NAIF rules](https://naif.jpl.nasa.gov/naif/rules.html) | Converted to project units by `tools/data/visited_asteroids.py` |
| `eros.glb` and `eros-*.ktx2` in `web/public/belt/` | Gaskell, R.W., *Gaskell Eros Shape Model V1.0*, NEAR-A-MSI-5-EROSSHAPE-V1.0, NASA Planetary Data System, 2008, from images of NEAR Shoemaker. File [`near-a-msi-5-erosshape-v1_0_512q.bds`](https://naif.jpl.nasa.gov/pub/naif/generic_kernels/dsk/asteroids/eros/) of NAIF, NASA/JPL, saved as `eros.bds` | Public scientific data, see the [NAIF rules](https://naif.jpl.nasa.gov/naif/rules.html) | Simplified from 3.1 million triangles to levels of 131,072 to 128, with normals and horizons as textures, by `tools/assets/measured_asteroids.py` |
| `bennu.glb` and `bennu-*.ktx2` in `web/public/belt/` | [Global Bennu 3D model, OLA v21 PTM](https://svs.gsfc.nasa.gov/5069), described by Seabrook et al. (2022), from the laser altimeter of OSIRIS-REx. NASA/Goddard Space Flight Center Scientific Visualization Studio, NASA/University of Arizona/CSA/York University/MDA. File `bennu_OLA_v21_PTM_very-high.glb`, saved as `bennu.glb` | [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) | The same, from 17.9 million triangles |
| `basis/basis_transcoder.js` and `basis_transcoder.wasm`, added to the built application | [Basis Universal](https://github.com/BinomialLLC/basis_universal), copyright Binomial LLC, as distributed with Three.js | Apache License 2.0, reproduced in `web/public/licenses.txt` | None |
| Geist typeface, added to the built application by the package `@fontsource-variable/geist` | [Geist](https://github.com/vercel/geist-font), copyright 2024 The Geist Project Authors | SIL Open Font License 1.1, reproduced in `web/public/licenses.txt` | None |

### Maps of planets and moons

The files `<body>.ktx2`, `<body>-far.ktx2` and `<body>-normal.ktx2` in `web/public/textures/bodies/` come from these maps. `tools/assets/bodies.py` changes all of them: size, position of the prime meridian, contrast and color, closer to photographs in visible light, and compression as KTX2. The first column is the name that the script expects.

| Source file | Source and author | License or terms | Used for |
|---|---|---|---|
| `sss_mercury.jpg` | [Solar System Scope](https://www.solarsystemscope.com/textures/), INOVE, file `8k_mercury.jpg` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Mercury |
| `sss_venus.jpg` | [Solar System Scope](https://www.solarsystemscope.com/textures/), INOVE, file `4k_venus_atmosphere.jpg` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Clouds of Venus |
| `sss_mars.jpg` | [Solar System Scope](https://www.solarsystemscope.com/textures/), INOVE, file `8k_mars.jpg` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Mars |
| `sss_jupiter.jpg` | [Solar System Scope](https://www.solarsystemscope.com/textures/), INOVE, file `8k_jupiter.jpg` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Jupiter |
| `sss_saturn.jpg` | [Solar System Scope](https://www.solarsystemscope.com/textures/), INOVE, file `8k_saturn.jpg` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Saturn |
| `sss_ring.png` | [Solar System Scope](https://www.solarsystemscope.com/textures/), INOVE, file `8k_saturn_ring_alpha.png` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Rings of Saturn, in `saturn-rings.bin` |
| `sss_uranus.jpg` | [Solar System Scope](https://www.solarsystemscope.com/textures/), INOVE, file `2k_uranus.jpg` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Uranus |
| `sss_neptune.jpg` | [Solar System Scope](https://www.solarsystemscope.com/textures/), INOVE, file `2k_neptune.jpg` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Neptune |
| `sss_clouds.jpg` | [Solar System Scope](https://www.solarsystemscope.com/textures/), INOVE, file `8k_earth_clouds.jpg` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Clouds of the Earth |
| `blackmarble.jpg` | [Black Marble 2016](https://earthobservatory.nasa.gov/features/NightLights), file `BlackMarble_2016_3km.jpg`. NASA Earth Observatory, Joshua Stevens, with data of Miguel Román, NASA/GSFC | [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) | City lights |
| `bmng_dec.jpg`, `bmng_bathy_jul.jpg` | [Blue Marble Next Generation](https://visibleearth.nasa.gov/collection/1484/blue-marble), December, and the version with the sea floor. NASA Earth Observatory, Reto Stöckli | [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) | Earth |
| `moon_color.tif`, `moon_dem.tif` | [CGI Moon Kit](https://svs.gsfc.nasa.gov/4720), files `lroc_color_poles_8k.tif` and `ldem_16_uint.tif`. NASA/GSFC Scientific Visualization Studio, from the LROC and LOLA instruments (Arizona State University, NASA/GSFC) | [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) | Color and relief of the Moon |
| `mars_dem.img` | [MOLA MEGDR](https://pds-geosciences.wustl.edu/missions/mgs/megdr.html), file `megt90n000eb.img`. MOLA Science Team, NASA/GSFC, through the Planetary Data System | Public scientific data | Relief of Mars |
| `europa.tif` | USGS Astrogeology Science Center, [`Europa_Voyager_GalileoSSI_global_mosaic_500m.tif`](https://planetarymaps.usgs.gov/mosaic/Europa_Voyager_GalileoSSI_global_mosaic_500m.tif), from the images of Voyager and Galileo, NASA/JPL | Public domain | Europa |
| `ganymede.tif` | USGS Astrogeology Science Center, [`Ganymede_Voyager_GalileoSSI_Global_ClrMosaic_1435m.tif`](https://planetarymaps.usgs.gov/mosaic/Ganymede_Voyager_GalileoSSI_Global_ClrMosaic_1435m.tif), from the images of Voyager and Galileo, NASA/JPL | Public domain | Ganymede |
| `callisto.tif` | USGS Astrogeology Science Center, [`Callisto_Voyager_GalileoSSI_global_mosaic_1km.tif`](https://planetarymaps.usgs.gov/mosaic/Callisto_Voyager_GalileoSSI_global_mosaic_1km.tif), from the images of Voyager and Galileo, NASA/JPL | Public domain | Callisto |
| `io.tif` | USGS Astrogeology Science Center, [`Io_GalileoSSI-Voyager_Global_Mosaic_ClrMerge_1km.tif`](https://planetarymaps.usgs.gov/mosaic/Io_GalileoSSI-Voyager_Global_Mosaic_ClrMerge_1km.tif), from the images of Voyager and Galileo, NASA/JPL | Public domain | Io |
| `titan.tif` | USGS Astrogeology Science Center, [`Titan_ISS_P19658_Mosaic_Global_4km.tif`](https://planetarymaps.usgs.gov/mosaic/Titan_ISS_P19658_Mosaic_Global_4km.tif), from the images of Cassini, NASA/JPL | Public domain | Titan |
| `triton.tif` | USGS Astrogeology Science Center, [`Triton_Voyager2_ClrMosaic_GlobalFill_600m.tif`](https://planetarymaps.usgs.gov/mosaic/Triton_Voyager2_ClrMosaic_GlobalFill_600m.tif), from the images of Voyager 2, NASA/JPL | Public domain | Triton |
| `pluto.tif` | USGS Astrogeology Science Center, [`Pluto_NewHorizons_Global_Mosaic_300m_Jul2017_8bit.tif`](https://planetarymaps.usgs.gov/mosaic/Pluto_NewHorizons_Global_Mosaic_300m_Jul2017_8bit.tif), from the images of New Horizons, NASA/JPL | Public domain | Pluto |
| `charon.tif` | USGS Astrogeology Science Center, [`Charon_NewHorizons_Global_Mosaic_300m_Jul2017_8bit.tif`](https://planetarymaps.usgs.gov/mosaic/Charon_NewHorizons_Global_Mosaic_300m_Jul2017_8bit.tif), from the images of New Horizons, NASA/JPL | Public domain | Charon |
| `mercury_dem.tif` | USGS Astrogeology Science Center, [`Mercury_Messenger_USGS_DEM_Global_665m_v2.tif`](https://planetarymaps.usgs.gov/mosaic/Mercury_Messenger_USGS_DEM_Global_665m_v2.tif), from the images of MESSENGER, NASA/JPL | Public domain | Heights of Mercury |
| `mimas.tif` | [PIA18434](https://photojournal.jpl.nasa.gov/catalog/PIA18434), color map from the images of Cassini. NASA/JPL-Caltech/Space Science Institute/Lunar and Planetary Institute, by Paul Schenk | [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) | Mimas |
| `enceladus.tif` | [PIA18435](https://photojournal.jpl.nasa.gov/catalog/PIA18435), color map from the images of Cassini. NASA/JPL-Caltech/Space Science Institute/Lunar and Planetary Institute, by Paul Schenk | [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) | Enceladus |
| `tethys.tif` | [PIA18436](https://photojournal.jpl.nasa.gov/catalog/PIA18436), color map from the images of Cassini. NASA/JPL-Caltech/Space Science Institute/Lunar and Planetary Institute, by Paul Schenk | [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) | Tethys |
| `dione.tif` | [PIA18437](https://photojournal.jpl.nasa.gov/catalog/PIA18437), color map from the images of Cassini. NASA/JPL-Caltech/Space Science Institute/Lunar and Planetary Institute, by Paul Schenk | [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) | Dione |
| `rhea.tif` | [PIA18438](https://photojournal.jpl.nasa.gov/catalog/PIA18438), color map from the images of Cassini. NASA/JPL-Caltech/Space Science Institute/Lunar and Planetary Institute, by Paul Schenk | [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) | Rhea |
| `iapetus.tif` | [PIA18439](https://photojournal.jpl.nasa.gov/catalog/PIA18439), color map from the images of Cassini. NASA/JPL-Caltech/Space Science Institute/Lunar and Planetary Institute, by Paul Schenk | [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) | Iapetus |

Parts that no spacecraft photographed are filled by the script and are not real, mainly on Pluto, Charon and Triton. No global maps exist for Miranda, Ariel, Umbriel, Titania and Oberon: their surfaces are generated by this project from random impacts, with the real average color.

Data and formulas, without copied code or files:

| Item | Source |
|---|---|
| IAS15 integrator, in `core/src/ias15.c` | Rein and Spiegel, [MNRAS 446, 1424 (2015)](https://arxiv.org/abs/1409.4779), and Pham, Rein and Spiegel, [Open Journal of Astrophysics 7 (2024)](https://arxiv.org/abs/2401.02849). Written from the papers, without code from REBOUND |
| Runge-Kutta method of order 8 for small bodies near a black hole, in `core/src/near.c` | Dormand and Prince, coefficients of Hairer, Nørsett and Wanner, *Solving Ordinary Differential Equations I*, second edition (1993). The numbers come from the table of [SciPy](https://github.com/scipy/scipy/blob/v1.14.1/scipy/integrate/_ivp/dop853_coefficients.py) (BSD-3-Clause). The rest of the file is our own |
| Color of black bodies, in `web/src/render/blackbody.ts` | Fit of the CIE 1931 functions by Wyman, Sloan and Shirley (2013) |
| Amount of air along a path, in `web/src/render/bodies/atmosphere.ts` | Approximation of the Chapman function by Christian Schüler, GPU Pro 3 (2012). Written from the formula |
| Size of the rings of Jupiter, Uranus and Neptune (their brightness is adjusted by hand), in `web/src/render/bodies/rings.ts` | [Planetary ring fact sheets](https://nssdc.gsfc.nasa.gov/planetary/planetfact.html), NASA Space Science Data Coordinated Archive |
| Mean densities of asteroids, in `tools/data/asteroids.py` | Krasinsky, Pitjeva, Vasilyev and Yagudina, [Icarus 158, 98 (2002)](https://ui.adsabs.harvard.edu/abs/2002Icar..158...98K/abstract), as quoted in [Standard asteroid physical characteristics](https://en.wikipedia.org/wiki/Standard_asteroid_physical_characteristics) |
| Simulation of color vision deficiencies, in `web/tests/gravity-ramp.test.ts` | Machado, Oliveira and Fernandes, [IEEE Transactions on Visualization and Computer Graphics 15, 1291 (2009)](https://doi.org/10.1109/TVCG.2009.113). Published matrices |
| Random numbers | PCG (O'Neill) and mulberry32 (Ettinger) algorithms |

Libraries installed by npm, such as Three.js and React, keep their licenses in their packages.

## Planned sources

| Source | Planned use | License or terms |
|---|---|---|
| [USGS small bodies](https://fdp.astrogeology.usgs.gov/fdp/smallbodies/) | Shapes of real asteroids | Confirmed per model before inclusion |

## Reference only

[REBOUND](https://github.com/hannorein/rebound) (GPL-3.0) is used outside the application to compare numerical results. `tools/reference/rebound_reference.py` runs an external installation and saves the numbers in `core/tests/reference/`. None of its code is included.
