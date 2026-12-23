// Checks how the application bends light, in Chromium, on the real GPU, with both graphics interfaces:
//
//   - the directions in the sky, the distances to the hole and the places where bodies are seen are
//     the ones of a direct integration of the light paths, which shares nothing with the shaders;
//   - the energy of the light of a disk is the one of the formula of Luminet (1979);
//   - the shadow of the final image has the size of the formula of Synge, from 60 to 2 radii of the
//     horizon, and it grows without jumps while the camera approaches.
//   - a sphere behind the hole, next to it or in front of it covers the same part of the page as in
//     an integration of the light of each direction, which is written here and shares nothing.
//   - an asteroid that is drawn as a point is seen in the same places as a sphere, and has the size and
//     the shape that an integration gives to it;
//   - the shadow stays dark with 1,500 asteroids or a stream of gas behind it, and they cross it when
//     they are in front.
//
//   npm run check:black-hole
import { CRITICAL_IMPACT_PARAMETER } from '../web/src/render/black-hole/geodesic.ts';
import { describeGpu, openPage, serveBuild } from './browser.mjs';

const WIDTH = 1200;
const HEIGHT = 900;
/** Field of view of the camera, in degrees. */
const FOV = 40;
const focal = HEIGHT / 2 / Math.tan((FOV * Math.PI) / 360);
/** Largest difference of a place in the image, in pixels of a page of 1,080 lines. */
const PIXELS = 1;
/** The same for what is closer to the camera than a tenth of its distance to the hole: 0.2 degrees. */
const CLOSE = 5;
/** Largest difference of a distance to the hole. */
const DISTANCE = 0.001;
/** The same for the size of the shadow, and for its change between two images of the approach. */
const SHADOW = 0.01;
const JUMP = 0.004;
/** Distances of the camera during the approach, in radii of the horizon. */
const APPROACH = Array.from({ length: 36 }, (_, i) => 60 * (2 / 60) ** (i / 35));

/** Largest error of the size of something small, as a part of the one that it has without gravity. */
const SIZE = 0.1;
/** Largest distance between a sphere and a point at the same place, and between their light. */
const ALIGNED = 0.5;
const LIGHT = 0.25;
/** A fainter second image is thinner than a pixel, and the tone of the screen changes its light. */
const THICK = 0.1;
const SMALL = [
  ['far behind', 20, 3, 0, 0.12],
  ['behind, to one side', 14, -6, 0, 0.12],
  ['close behind', 4, 2.5, 0, 0.12],
  ['next to the hole', 1.5, 4, 0, 0.4],
  ['in front', -12, 4, 0, 0.12],
];

/** Part of the light of the first one that can remain: its second image, and what thin gas lets pass. */
const VEIL = 0.25;
/** A sphere under the gas of a disk, and one above it, both as large in the image. */
const VEILED = ['3,0,-7,1.6', '-9,3,0.5,1'];
/** Largest distance between the edge of a body in the page and in the reference, in pixels. */
const EDGE = 2;
/** Camera at this distance, and bodies: place from the hole (the camera is at -x) and radius. */
const OBSERVER = 30;
const BODIES = [
  ['exactly behind', 20, 0, 0, 1],
  ['with its edge behind', 20, 0.75, 0.55, 1],
  ['almost behind', 20, 1.6, 0.7, 1],
  ['behind, to one side', 14, 6, -2, 1.2],
  ['very close to the hole', 1.5, 4, 1, 0.8],
  ['in front', -12, 1.2, 0.5, 0.7],
];

/**
 * Points of the page, from its center, where the edge of a sphere has to be. Every plane that has
 * the camera and the hole cuts the sphere in a circle, and light stays in its plane. The path of the
 * light is integrated from the camera, and the angles where it starts and stops to touch are searched.
 */
function edgesOf([, x, y, z, size], focalLength) {
  const points = [];
  const start = 1 / OBSERVER;
  for (let turn = 0; turn < 360; turn += 2) {
    const [c, s] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
    const [side, apart] = [y * c + z * s, z * c - y * s];
    if (Math.abs(apart) >= size) continue;
    const radius = Math.sqrt(size ** 2 - apart ** 2);
    /** How far from the circle the light passes, or less than zero when it touches it. */
    const miss = (eta) => {
      let [u, slope] = [start, (start * Math.sqrt(1 - start)) / Math.tan(eta)];
      let closest = Infinity;
      const h = 0.004;
      const bend = (v) => 1.5 * v * v - v;
      let [lastX, lastY] = [-OBSERVER, 0];
      for (let phi = h; phi < 12; phi += h) {
        const k1 = bend(u);
        const k2 = bend(u + 0.5 * h * slope);
        const k3 = bend(u + 0.5 * h * slope + 0.25 * h * h * k1);
        const k4 = bend(u + h * slope + 0.5 * h * h * k2);
        u += h * slope + (h * h * (k1 + k2 + k3)) / 6;
        slope += (h * (k1 + 2 * k2 + 2 * k3 + k4)) / 6;
        if (u >= 1 || u <= 0.004) break;
        const [nextX, nextY] = [-Math.cos(phi) / u, Math.sin(phi) / u];
        const [dx, dy] = [nextX - lastX, nextY - lastY];
        const along = ((x - lastX) * dx + (side - lastY) * dy) / (dx * dx + dy * dy);
        const part = Math.min(Math.max(along, 0), 1);
        const distance = Math.hypot(lastX + part * dx - x, lastY + part * dy - side);
        closest = Math.min(closest, distance);
        [lastX, lastY] = [nextX, nextY];
      }
      return closest - radius;
    };
    const step = 0.0012;
    let before = miss(step);
    for (let eta = 2 * step; eta < 0.5; eta += step) {
      const now = miss(eta);
      if (before < 0 !== now < 0) {
        let [low, high] = [eta - step, eta];
        for (let i = 0; i < 14; i += 1) {
          const middle = (low + high) / 2;
          if (miss(middle) < 0 === before < 0) low = middle;
          else high = middle;
        }
        // To the right of the page is -y, and up is z.
        const far = focalLength * Math.tan((low + high) / 2);
        points.push([-far * c, -far * s]);
      }
      before = now;
    }
  }
  return points;
}

/** Largest distance from each of these points to the edge of what is bright in the page. */
const measureEdges = (page, points) =>
  page.screenshot().then((image) =>
    page.evaluate(
      async ([data, expected]) => {
        const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
        const bitmap = await createImageBitmap(blob);
        const { width, height } = bitmap;
        const context = new OffscreenCanvas(width, height).getContext('2d');
        context.drawImage(bitmap, 0, 0);
        const { data: bytes } = context.getImageData(0, 0, width, height);
        const light = (x, y) => bytes[4 * (y * width + x)];
        let most = 0;
        for (let i = 0; i < bytes.length; i += 4) most = Math.max(most, bytes[i]);
        const half = most / 2;
        return expected.map(([px, py]) => {
          const [cx, cy] = [width / 2 + px - 0.5, height / 2 + py - 0.5];
          let nearest = 9;
          for (let y = Math.floor(cy) - 5; y <= cy + 6; y += 1) {
            for (let x = Math.floor(cx) - 5; x <= cx + 6; x += 1) {
              for (const [dx, dy] of [
                [1, 0],
                [0, 1],
              ]) {
                const [a, b] = [light(x, y), light(x + dx, y + dy)];
                if (a < half === b < half) continue;
                const part = (half - a) / (b - a);
                nearest = Math.min(nearest, Math.hypot(x + part * dx - cx, y + part * dy - cy));
              }
            }
          }
          return nearest;
        });
      },
      [image.toString('base64'), points],
    ),
  );

/** Center and amount of light on each half of the page, and the light inside a circle in its center. */
const measureLight = async (page, radius) => {
  const image = (await page.screenshot()).toString('base64');
  return page.evaluate(
    async ([data, inside]) => {
      const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
      const bitmap = await createImageBitmap(blob);
      const { width, height } = bitmap;
      const context = new OffscreenCanvas(width, height).getContext('2d');
      context.drawImage(bitmap, 0, 0);
      const { data: bytes } = context.getImageData(0, 0, width, height);
      const halves = [0, 1].map(() => ({ x: 0, y: 0, light: 0 }));
      let shadow = 0;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const light = (bytes[4 * (y * width + x)] / 255) ** 2.2;
          if (light < 1e-4) continue;
          const half = halves[x < width / 2 ? 0 : 1];
          half.x += light * x;
          half.y += light * y;
          half.light += light;
          if (Math.hypot(x + 0.5 - width / 2, y + 0.5 - height / 2) < inside) shadow += light;
        }
      }
      return {
        shadow: shadow / (Math.PI * inside ** 2),
        halves: halves.map(({ x, y, light }) => ({ x: x / light, y: y / light, light })),
      };
    },
    [image, radius],
  );
};

/** Changes what the scene shows, and waits until it is on the page. */
const show = (page, values) =>
  page.evaluate(async (given) => {
    const { dataset } = document.querySelector('[data-distance]');
    for (const name of ['body', 'rock', 'cloud', 'stream', 'disk']) delete dataset[name];
    Object.assign(dataset, given);
    for (let k = 0; k < 4; k += 1) await new Promise(requestAnimationFrame);
  }, values);

/** Mean difference of the light of two images, from 0 to 1. */
const differenceOf = (page, images) =>
  page.evaluate(
    async (list) => {
      const [a, b] = await Promise.all(
        list.map(async (data) => {
          const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
          const bitmap = await createImageBitmap(blob);
          const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
          context.drawImage(bitmap, 0, 0);
          return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
        }),
      );
      return a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length / 255;
    },
    images.map((image) => image.toString('base64')),
  );

const server = await serveBuild();
const failures = [];
const expect = (name, good, detail) => {
  console.log(`${good ? 'ok    ' : 'FAILED'} ${name} (${detail})`);
  if (!good) failures.push(name);
};

/** Angle of the edge of the shadow in the page, from the part of the image that it covers. */
async function measureShadow(page, distance) {
  await page.evaluate(async (value) => {
    document.querySelector('[data-distance]').dataset.distance = String(value);
    for (let i = 0; i < 3; i += 1) await new Promise(requestAnimationFrame);
  }, distance);
  const image = (await page.screenshot()).toString('base64');
  const area = await page.evaluate(async (data) => {
    const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
    const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    context.drawImage(bitmap, 0, 0);
    const { data: bytes } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    let dark = 0;
    // The sky is the first pixel, with one step of noise. A pixel at the edge is partly dark.
    for (let i = 0; i < bytes.length; i += 4) {
      const light = bytes[i] / bytes[0];
      if (light < 0.97) dark += 1 - light;
    }
    return dark;
  }, image);
  return Math.atan(Math.sqrt(area / Math.PI) / focal);
}

async function check(backend) {
  const { browser, page } = await openPage({ width: WIDTH, height: HEIGHT });
  try {
    // Without the transition that shows the scene at the start.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`${server.url}?scene=light&backend=${backend}&scale=1`);
    await describeGpu(page);
    const handle = await page.waitForFunction(
      () => document.querySelector('[data-checks]')?.dataset.checks,
      null,
      { timeout: 60_000 },
    );
    const checks = JSON.parse(await handle.jsonValue());
    expect(`${backend}: the comparison ran`, checks.length === 6, `${checks.length} distances`);
    for (const {
      distance,
      sky,
      main,
      second,
      close,
      radius,
      energy,
      size,
      paths,
      points,
    } of checks) {
      const worst = Math.max(sky, main, second);
      const numbers = [sky, main, second].map((v) => v.toFixed(2)).join(' / ');
      expect(
        `${backend}: light paths from ${distance} radii`,
        worst < PIXELS && close < CLOSE && radius < DISTANCE && energy < DISTANCE && size < SIZE,
        `${paths} paths and ${points} places; sky, main and second image: ${numbers} px, ${close.toFixed(1)} px next to the camera; distances: ${(100 * radius).toFixed(3)}%, energy: ${(100 * energy).toFixed(3)}%, sizes: ${(100 * size).toFixed(1)}%`,
      );
    }

    await page.addStyleTag({
      content: '.scene-bar, .notice { display: none !important }',
    });
    // From closer, this formula has the angle on the other side: more than half of the sky is dark.
    const errors = [];
    for (const distance of APPROACH) {
      const sine = (CRITICAL_IMPACT_PARAMETER / distance) * Math.sqrt(1 - 1 / distance);
      errors.push((await measureShadow(page, distance)) / Math.asin(sine) - 1);
    }
    // The page does not have room for the whole shadow from very close.
    const fits = APPROACH.map(
      (distance) =>
        focal *
          Math.tan(
            Math.asin((CRITICAL_IMPACT_PARAMETER / distance) * Math.sqrt(1 - 1 / distance)),
          ) <
        HEIGHT / 2 - 2,
    );
    const seen = errors.filter((_, i) => fits[i]);
    const jumps = seen.slice(1).map((error, i) => Math.abs(error - seen[i]));
    const [largest, jump] = [Math.max(...seen.map(Math.abs)), Math.max(...jumps)];
    expect(
      `${backend}: the shadow has the size of the theory`,
      largest < SHADOW,
      `${seen.length} distances from 60 to ${APPROACH[seen.length - 1].toFixed(1)} radii, up to ${(100 * largest).toFixed(2)}%`,
    );
    expect(
      `${backend}: it grows without jumps`,
      jump < JUMP,
      `up to ${(100 * jump).toFixed(2)}% between images`,
    );

    // At the size where the limit is defined.
    await page.setViewportSize({ width: 1920, height: 1080 });
    for (const [i, body] of BODIES.entries()) {
      await show(page, { distance: String(OBSERVER), body: body.slice(1).join(',') });
      const errors = (await measureEdges(page, references[i])).sort((a, b) => a - b);
      const [middle, largest] = [errors[errors.length >> 1], errors.at(-1)];
      expect(
        `${backend}: a body ${body[0]}`,
        largest < EDGE,
        `${errors.length} points of its edges, ${middle.toFixed(2)} px apart from the reference and up to ${largest.toFixed(2)} px`,
      );
      if (process.env.PICTURES)
        await page.screenshot({ path: `${process.env.PICTURES}/${backend}-body-${i}.png` });
    }

    for (const [name, ...values] of SMALL) {
      const seen = [];
      for (const kind of ['body', 'rock']) {
        await show(page, { [kind]: values.join(',') });
        seen.push((await measureLight(page, 1)).halves);
      }
      const [sphere, point] = seen;
      // The first one is the main image, and the other one is always fainter.
      const main = sphere[0].light > sphere[1].light ? 0 : 1;
      const both = sphere[1 - main].light > 0.5;
      const apart = (both ? [0, 1] : [main]).map((i) =>
        Math.hypot(sphere[i].x - point[i].x, sphere[i].y - point[i].y),
      );
      const share = ([a, b]) => Math.min(a.light, b.light) / Math.max(a.light, b.light);
      const [expected, found] = [share(sphere), share(point)];
      expect(
        `${backend}: a sphere and an asteroid ${name}`,
        Math.max(...apart) < ALIGNED &&
          (expected < THICK || Math.abs(found / expected - 1) < LIGHT),
        `${apart.map((v) => v.toFixed(2)).join(' and ')} px apart${both ? `, light of the second image: ${(100 * found).toFixed(1)}% and ${(100 * expected).toFixed(1)}% of the main one` : ', only one image'}`,
      );
    }

    // Almost all of the shadow, without the pixels at its edge.
    const sine = (CRITICAL_IMPACT_PARAMETER / OBSERVER) * Math.sqrt(1 - 1 / OBSERVER);
    const dark = 0.96 * (540 / Math.tan((FOV * Math.PI) / 360)) * Math.tan(Math.asin(sine));
    for (const kind of ['cloud', 'stream']) {
      const light = {};
      for (const side of ['behind', 'front']) {
        await show(page, { [kind]: side });
        light[side] = (await measureLight(page, dark)).shadow;
        if (process.env.PICTURES)
          await page.screenshot({ path: `${process.env.PICTURES}/${backend}-${kind}-${side}.png` });
      }
      expect(
        `${backend}: ${kind === 'cloud' ? 'asteroids' : 'gas'} behind the hole and the shadow`,
        light.behind < 0.02 * light.front && light.front > 0.01,
        `light inside of it: ${(100 * light.behind).toFixed(3)}% behind, ${(100 * light.front).toFixed(1)}% in front`,
      );
    }

    // The camera is above the disk, and the first sphere is under it.
    const shots = [];
    for (const [i, body] of ['0,0,40,0.01', ...VEILED].entries()) {
      await show(page, { disk: '', body });
      shots.push(await page.screenshot());
      if (process.env.PICTURES)
        await page.screenshot({ path: `${process.env.PICTURES}/${backend}-disk-${i}.png` });
    }
    const [hidden, shown] = await Promise.all(
      [1, 2].map((i) => differenceOf(page, [shots[0], shots[i]])),
    );
    expect(
      `${backend}: the gas hides a body behind it, and not one in front`,
      hidden < VEIL * shown && shown > 1e-3,
      `the images change by ${(100 * hidden).toFixed(3)}% and ${(100 * shown).toFixed(3)}%`,
    );
  } finally {
    await browser.close();
  }
}

const references = BODIES.map((body) => edgesOf(body, 540 / Math.tan((FOV * Math.PI) / 360)));

try {
  await Promise.all(['webgpu', 'webgl'].map(check));
} finally {
  await server.close();
}
console.log(failures.length > 0 ? `FAILED: ${failures.join(', ')}` : 'Every check passed');
process.exitCode = failures.length > 0 ? 1 : 0;
