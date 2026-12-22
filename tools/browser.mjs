// Shared helpers that open the application in the test browser of Playwright, on the real GPU. It is
// another application than the Chrome of the user, so that the checks never touch it.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

export const root = join(import.meta.dirname, '..');

/**
 * Makes a production build, or stops with its errors. With GEODESIC_BUILT, uses the one that
 * already exists, see check.mjs.
 */
export function build() {
  if (process.env.GEODESIC_BUILT) return;
  const { status, stdout, stderr } = spawnSync('npm', ['run', 'build'], {
    cwd: root,
    encoding: 'utf8',
  });
  if (status !== 0) {
    console.error(stdout, stderr);
    process.exit(1);
  }
}

/** Makes a production build and serves it on a free port. */
export async function serveBuild() {
  build();
  const server = await preview({
    root: join(root, 'web'),
    logLevel: 'silent',
    preview: { port: 0 },
  });
  return { url: server.resolvedUrls.local[0], close: () => server.close() };
}

/**
 * Opens a page in a separate, temporary profile of Chromium.
 * The complete browser, and not its small version for tests without a window, is the one that has the
 * graphics card, also without a window. `describeGpu` confirms it.
 */
export async function openPage({
  width = 1920,
  height = 1080,
  scale = 1,
  headed = false,
  args = [],
}) {
  const browser = await chromium.launch({
    channel: 'chromium',
    headless: !headed,
    args: ['--hide-scrollbars', ...args],
  });
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: scale,
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => console.error(`[page error] ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') {
      console.error(`[page ${message.type()}] ${message.text()}`);
    }
  });
  return { browser, page };
}

/** Fails when the browser is drawing with the processor, which would make every measurement useless. */
export async function describeGpu(page) {
  const gpu = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    return gl && info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'unavailable';
  });
  if (/swiftshader|llvmpipe|unavailable/i.test(gpu)) {
    throw new Error(`The browser is not using a real graphics card: ${gpu}`);
  }
  return gpu;
}
