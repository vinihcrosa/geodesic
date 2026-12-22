// Shared helpers that open the application in the installed Google Chrome, on the real GPU.
import { chromium } from 'playwright-core';

/**
 * Opens a page in a separate, temporary Chrome profile.
 * Headless Chrome still uses the real graphics card on macOS; `describeGpu` confirms it.
 */
export async function openPage({
  width = 1920,
  height = 1080,
  scale = 1,
  headed = false,
  args = [],
}) {
  const browser = await chromium.launch({
    channel: 'chrome',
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

/** Fails when Chrome is drawing with the processor, which would make every measurement useless. */
export async function describeGpu(page) {
  const gpu = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    return gl && info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'unavailable';
  });
  if (/swiftshader|llvmpipe|unavailable/i.test(gpu)) {
    throw new Error(`Chrome is not using a real graphics card: ${gpu}`);
  }
  return gpu;
}
