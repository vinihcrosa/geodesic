// Runs every check of the application in Chromium, with a single build.
// The ones that measure the time of frames run alone, one after the other.
//
//   npm run check [-- camera quality ...]
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { build } from './browser.mjs';

const TOGETHER = ['black-hole', 'scales', 'site', 'field', 'holes'];
const ALONE = [
  'belt',
  'camera',
  'simulation',
  'quality',
  'interface',
  'editing',
  'collisions',
  'saving',
  'tides',
  'disk',
  'heart',
];

const chosen = process.argv.slice(2);
const wanted = (name) => chosen.length === 0 || chosen.includes(name);
const failed = [];

/** Shows the output of a check when it ends, so that the lines of two checks never mix. */
const run = (name) =>
  new Promise((resolve) => {
    const start = performance.now();
    const child = spawn(process.execPath, [join(import.meta.dirname, `check-${name}.mjs`)], {
      env: { ...process.env, GEODESIC_BUILT: '1' },
    });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (text) => (output += text));
    }
    child.on('close', (code) => {
      if (code !== 0) failed.push(name);
      const seconds = ((performance.now() - start) / 1000).toFixed(0);
      console.log(`\n=== ${name}: ${code === 0 ? 'passed' : 'FAILED'} in ${seconds} s\n${output}`);
      resolve();
    });
  });

build();
await Promise.all(TOGETHER.filter(wanted).map(run));
for (const name of ALONE.filter(wanted)) await run(name);
console.log(failed.length > 0 ? `FAILED: ${failed.join(', ')}` : 'Every check passed');
process.exitCode = failed.length > 0 ? 1 : 0;
