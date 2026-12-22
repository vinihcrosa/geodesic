// Compares the black hole drawn by the graphics card with a direct integration of light paths.
// The scene writes exact values in the image, which are read back from a screenshot of the page.
//
//   npm run check:black-hole
import { CRITICAL_IMPACT_PARAMETER, traceRay } from '../web/src/render/black-hole/geodesic.ts';
import { describeGpu, openPage, serveBuild } from './browser.mjs';

const WIDTH = 1200;
const HEIGHT = 900;
const FOV = 50;
const ELEVATION = 10;
const DISTANCES = [6, 8, 20];
const SAMPLES = 250;
/** Edges of the disk, in Schwarzschild radii. */
const DISK = [3, 13];

const focal = HEIGHT / 2 / Math.tan((FOV * Math.PI) / 360);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const scale = (a, s) => a.map((x) => x * s);
const normalize = (a) => scale(a, 1 / Math.hypot(...a));

/** Reads a view of the scene as numbers from 0 to `range`. */
async function readView(page, url, backend, distance, view, range) {
  const parameters = new URLSearchParams({
    scene: 'black-hole',
    scale: 1,
    backend,
    distance,
    elevation: ELEVATION,
    azimuth: 0,
    fov: FOV,
    check: view,
  });
  await page.goto(`${url}?${parameters}`);
  await page.waitForFunction(() => window.geodesicReady, null, { timeout: 60_000 });
  await page.addStyleTag({ content: '.scene-bar { display: none !important }' });
  await page.waitForTimeout(300);
  const image = (await page.screenshot()).toString('base64');
  const steps = await page.evaluate(async (data) => {
    const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
    const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    context.drawImage(bitmap, 0, 0);
    const { data: bytes } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    const values = new Array(bytes.length / 4);
    for (let i = 0; i < values.length; i += 1) {
      values[i] = bytes[i * 4] * 65536 + bytes[i * 4 + 1] * 256 + bytes[i * 4 + 2];
    }
    return values;
  }, image);
  return steps.map((value) => (value / 16777215) * range);
}

/** Angle from the direction away from the black hole, and angle until the plane of the disk. */
function pixelRay(x, y) {
  const elevation = (ELEVATION * Math.PI) / 180;
  const ex = [Math.cos(elevation), 0, Math.sin(elevation)];
  const forward = scale(ex, -1);
  const right = normalize(cross(forward, [0, 0, 1]));
  const up = cross(right, forward);
  const a = (x + 0.5 - WIDTH / 2) / focal;
  const b = -(y + 0.5 - HEIGHT / 2) / focal;
  const q = normalize(forward.map((f, i) => f + a * right[i] + b * up[i]));
  const ez = normalize(cross(ex, q));
  const ey = cross(ez, ex);
  let node = normalize(cross([0, 0, 1], ez));
  if (dot(node, ey) < 0) node = scale(node, -1);
  return { angle: Math.acos(dot(q, ex)), alpha: Math.acos(dot(ex, node)) };
}

const percentile = (values, p) =>
  values.length ? values.toSorted((a, b) => a - b)[Math.floor((values.length - 1) * p)] : NaN;

const server = await serveBuild();
let failed = false;
const rows = [];
try {
  await Promise.all(
    ['webgpu', 'webgl'].map(async (backend) => {
      const { browser, page } = await openPage({
        width: WIDTH,
        height: HEIGHT,
        args: ['--force-color-profile=srgb'],
      });
      try {
        await page.goto(server.url);
        // Without the transition that shows the scene at the start.
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await describeGpu(page);
        for (const distance of DISTANCES) {
          const read = (view, range) => readView(page, server.url, backend, distance, view, range);
          const escape = await read('escape', 32);
          const first = await read('first', 1);
          const second = await read('second', 1);

          // The shadow is a circle in the center of the image.
          const area = escape.filter((value) => value === 0).length;
          const shadowAngle = Math.atan(Math.sqrt(area / Math.PI) / focal);
          const impact = (distance * Math.sin(shadowAngle)) / Math.sqrt(1 - 1 / distance);
          const shadowError = impact / CRITICAL_IMPACT_PARAMETER - 1;

          const skyErrors = [];
          const diskErrors = [];
          let missing = 0;
          for (let i = 1; i <= SAMPLES; i += 1) {
            // A regular sequence that covers the image (Roberts, 2018).
            const x = Math.floor(((i * 0.7548776662) % 1) * WIDTH);
            const y = Math.floor(((i * 0.5698402909) % 1) * HEIGHT);
            const pixel = y * WIDTH + x;
            const { angle, alpha } = pixelRay(x, y);
            const traced = traceRay(distance, angle, alpha);
            if (traced.escapeAngle !== null && escape[pixel] > 0) {
              skyErrors.push(Math.abs(escape[pixel] - traced.escapeAngle));
            } else if ((traced.escapeAngle === null) !== (escape[pixel] === 0)) {
              missing += 1;
            }
            const drawn = [first[pixel], second[pixel]].filter((u) => u > 0);
            for (const u of drawn) {
              const errors = traced.crossings.map((c) => Math.abs(1 / u - 1 / c) * u);
              diskErrors.push(Math.min(...errors, 1));
            }
            for (const c of traced.crossings) {
              const inDisk = 1 / c > DISK[0] * 1.05 && 1 / c < DISK[1] * 0.95;
              if (inDisk && !drawn.some((u) => Math.abs(u / c - 1) < 0.02)) missing += 1;
            }
          }
          rows.push({
            backend,
            distance,
            'shadow (3√3/2 = 2.5981)': impact.toFixed(4),
            'shadow error': `${(shadowError * 100).toFixed(3)}%`,
            'sky error median / 99% (rad)': [0.5, 0.99]
              .map((p) => percentile(skyErrors, p).toExponential(1))
              .join(' / '),
            'disk radius error median / 99%': [0.5, 0.99]
              .map((p) => `${(percentile(diskErrors, p) * 100).toFixed(3)}%`)
              .join(' / '),
            'disk points': diskErrors.length,
            missing,
          });
          failed ||=
            !(Math.abs(shadowError) < 0.01) ||
            !(percentile(skyErrors, 0.99) < 0.005) ||
            !(percentile(diskErrors, 0.99) < 0.01) ||
            missing > SAMPLES * 0.01;
        }
      } finally {
        await browser.close();
      }
    }),
  );
} finally {
  await server.close();
}
console.table(rows);
console.log(failed ? 'FAILED' : 'Passed');
process.exitCode = failed ? 1 : 0;
