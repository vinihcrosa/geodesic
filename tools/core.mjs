// Builds and tests the C core.
//
//   node tools/core.mjs wasm              build to WebAssembly for the web application
//   node tools/core.mjs test native       build natively and run the tests
//   node tools/core.mjs test sanitize     the same, with memory and undefined-behavior checks
//   node tools/core.mjs test accuracy     every accuracy check, also the long ones, with its results
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const core = join(root, 'core');

// Emscripten runs JavaScript tools: use this Node.js instead of whichever it finds.
process.env.EM_NODE_JS ??= process.execPath;

function run(command, args) {
  const result = spawnSync(command, args, { cwd: core, stdio: 'inherit' });
  if (result.error?.code === 'ENOENT') {
    console.error(`"${command}" was not found. See "Installation" in README.md.`);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function checkEmscriptenVersion() {
  const expected = readFileSync(join(root, '.emscripten-version'), 'utf8').trim();
  const output = spawnSync('emcc', ['--version'], { encoding: 'utf8' });
  const found = output.stdout?.match(/\) (\d+\.\d+\.\d+)/)?.[1];
  if (found && found !== expected) {
    console.warn(`Warning: Emscripten ${found} found, but the project is tested with ${expected}.`);
  }
}

const [command, preset] = process.argv.slice(2);

if (command === 'wasm') {
  checkEmscriptenVersion();
  const build = join(core, 'build', 'wasm');
  run('emcmake', ['cmake', '-S', core, '-B', build, '-DCMAKE_BUILD_TYPE=Release']);
  run('cmake', ['--build', build]);
  const output = join(root, 'web', 'src', 'sim', 'generated');
  mkdirSync(output, { recursive: true });
  for (const name of ['geodesic.wasm', 'geodesic-scalar.wasm']) {
    copyFileSync(join(build, name), join(output, name));
  }
} else if (command === 'test' && ['native', 'sanitize', 'accuracy'].includes(preset)) {
  // Each preset has its own build folder, so that they can run at the same time.
  run('cmake', ['--preset', preset]);
  run('cmake', ['--build', '--preset', preset]);
  run('ctest', ['--preset', preset]);
} else {
  console.error('Usage: node tools/core.mjs wasm | test native | test sanitize | test accuracy');
  process.exit(2);
}
