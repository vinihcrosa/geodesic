// Captures the application page with the real GPU. The application must already be running.
//
//   npm run screenshot -- "http://localhost:5173/" output.png [--size=1920x1080] [--scale=1]
//                         [--wait=3000] [--ready=<JavaScript expression>] [--run=<JavaScript>]
import { parseArgs } from 'node:util';
import { describeGpu, openPage } from './browser.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    size: { type: 'string', default: '1920x1080' },
    scale: { type: 'string', default: '1' },
    wait: { type: 'string', default: '1000' },
    ready: { type: 'string' },
    run: { type: 'string' },
  },
});
const [url, output] = positionals;
if (!url || !output) {
  console.error('Usage: npm run screenshot -- <url> <output.png> [options]');
  process.exit(2);
}

const [width, height] = values.size.split('x').map(Number);
const { browser, page } = await openPage({ width, height, scale: Number(values.scale) });
try {
  await page.goto(url);
  if (values.ready) await page.waitForFunction(values.ready, null, { timeout: 60_000 });
  if (values.run) await page.evaluate(values.run);
  await page.waitForTimeout(Number(values.wait));
  await page.screenshot({ path: output });
  console.log(`${output}: ${values.size}, ${await describeGpu(page)}`);
} finally {
  await browser.close();
}
