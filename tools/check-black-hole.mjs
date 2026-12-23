// Checks how the application bends light, in Chromium, on the real GPU, with both graphics interfaces:
//
//   - the directions in the sky, the distances to the hole and the places where bodies are seen are
//     the ones of a direct integration of the light paths, which shares nothing with the shaders;
//   - the energy of the light of a disk is the one of the formula of Luminet (1979);
//   - the shadow of the final image has the size of the formula of Synge, from 60 to 2 radii of the
//     horizon, and it grows without jumps while the camera approaches.
//   - a sphere behind the hole, next to it or in front of it covers the same part of the page as in
//     an integration of the light of each direction, which is written here and shares nothing.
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
/** Largest difference of a distance to the hole. */
const DISTANCE = 0.001;
/** The same for the size of the shadow, and for its change between two images of the approach. */
const SHADOW = 0.01;
const JUMP = 0.004;
/** Distances of the camera during the approach, in radii of the horizon. */
const APPROACH = Array.from({ length: 36 }, (_, i) => 60 * (2 / 60) ** (i / 35));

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
    for (const { distance, sky, main, second, radius, energy, paths, points } of checks) {
      const worst = Math.max(sky, main, second);
      const numbers = [sky, main, second].map((v) => v.toFixed(2)).join(' / ');
      expect(
        `${backend}: light paths from ${distance} radii`,
        worst < PIXELS && radius < DISTANCE && energy < DISTANCE,
        `${paths} paths and ${points} places; sky, main and second image: ${numbers} px; distances: ${(100 * radius).toFixed(3)}%, energy: ${(100 * energy).toFixed(3)}%`,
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
      await page.evaluate(
        async ([distance, text]) => {
          const { dataset } = document.querySelector('[data-distance]');
          Object.assign(dataset, { distance: String(distance), body: text });
          for (let k = 0; k < 4; k += 1) await new Promise(requestAnimationFrame);
        },
        [OBSERVER, body.slice(1).join(',')],
      );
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
