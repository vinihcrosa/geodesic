// Runs the benchmark of a scene in Chrome, on the real GPU, and saves the reports.
// Close other heavy programs first and do not run anything else at the same time.
// See docs/performance.md.
//
//   npm run benchmark -- --scene=calibration [--runs=3] [--backend=webgpu|webgl]
//       [--quality=high] [--size=3024x1964] [--duration=15] [--params="name=value&..."]
//       [--uncapped] [--headed] [--out=bench-results]
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { preview } from 'vite';
import { describeGpu, openPage } from './browser.mjs';

const { values } = parseArgs({
  options: {
    scene: { type: 'string', default: 'calibration' },
    runs: { type: 'string', default: '3' },
    backend: { type: 'string', default: 'webgpu' },
    quality: { type: 'string', default: 'high' },
    size: { type: 'string', default: '3024x1964' },
    duration: { type: 'string', default: '15' },
    warmup: { type: 'string', default: '3' },
    seed: { type: 'string', default: '1' },
    params: { type: 'string', default: '' },
    uncapped: { type: 'boolean', default: false },
    headed: { type: 'boolean', default: false },
    out: { type: 'string', default: 'bench-results' },
  },
});

const root = join(import.meta.dirname, '..');
const build = spawnSync('npm', ['run', 'build'], { cwd: root, encoding: 'utf8' });
if (build.status !== 0) {
  console.error(build.stdout, build.stderr);
  process.exit(1);
}

const parameters = new URLSearchParams({
  scene: values.scene,
  benchmark: '1',
  backend: values.backend,
  quality: values.quality,
  duration: values.duration,
  warmup: values.warmup,
  seed: values.seed,
  ...Object.fromEntries(new URLSearchParams(values.params)),
});
const [width, height] = values.size.split('x').map(Number);
const server = await preview({ root: join(root, 'web'), logLevel: 'silent', preview: { port: 0 } });
const reports = [];

try {
  for (let run = 1; run <= Number(values.runs); run += 1) {
    const { browser, page } = await openPage({
      width,
      height,
      headed: values.headed,
      args: values.uncapped ? ['--disable-frame-rate-limit', '--disable-gpu-vsync'] : [],
    });
    try {
      await describeGpu(page);
      await page.goto(`${server.resolvedUrls.local[0]}?${parameters}`);
      const limit = (Number(values.duration) + Number(values.warmup) + 60) * 1000;
      const handle = await page.waitForFunction(
        () => window.geodesicReport ?? document.querySelector('[role=alert]')?.textContent,
        null,
        { timeout: limit },
      );
      const report = await handle.jsonValue();
      if (typeof report === 'string') throw new Error(report);
      if (report.environment.softwareRendering) throw new Error('Software rendering is active');
      if (report.environment.backend !== values.backend) {
        throw new Error(`Requested ${values.backend}, but ${report.environment.backend} is active`);
      }
      reports.push({ ...report, uncapped: values.uncapped, headed: values.headed });
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}

const text = (summary) =>
  summary
    ? [summary.median, summary.p95, summary.p99].map((value) => value.toFixed(2)).join(' / ')
    : 'unavailable';
const [{ environment, settings, bodies }] = reports;
console.log(`${environment.browser}, ${environment.graphicsCard}, ${environment.backend}`);
console.log(
  `${values.scene}: ${settings.renderSize.join('x')} rendered, ${bodies} bodies` +
    `${values.uncapped ? ', frame limit disabled' : ''}. Times: median / p95 / p99 in ms.`,
);
console.table(
  reports.map((report) => ({
    FPS: report.framesPerSecond.toFixed(1),
    frame: text(report.frameTime),
    'main thread': text(report.mainThreadTime),
    GPU: text(report.gpuTime),
    physics: text(report.physicsTime),
  })),
);
const spread = (select) => {
  const medians = reports.map((report) => select(report)?.median).filter(Number.isFinite);
  if (medians.length < 2) return 'not available';
  const low = Math.min(...medians);
  return `${(((Math.max(...medians) - low) / low) * 100).toFixed(1)}%`;
};
console.log(
  `Difference between medians: frame ${spread((r) => r.frameTime)}, GPU ${spread((r) => r.gpuTime)}`,
);
for (const report of reports) {
  if (Object.keys(report.details).length) console.log(JSON.stringify(report.details));
}

const output = join(root, values.out);
mkdirSync(output, { recursive: true });
const stamp = reports[0].date.slice(0, 19).replaceAll(':', '');
const file = join(output, `${values.scene}-${values.backend}-${stamp}.json`);
writeFileSync(file, `${JSON.stringify(reports, null, 2)}\n`);
console.log(`Saved ${file.slice(root.length + 1)}`);
