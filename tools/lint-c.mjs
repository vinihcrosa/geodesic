// Checks the format of C sources and runs the Clang static analyzer.
// With --fix, only rewrites the files with the expected format.
import { spawnSync } from 'node:child_process';
import { globSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fix = process.argv.includes('--fix');
const files = globSync('core/{include,src,tests}/**/*.{c,h}', { cwd: root });

function run(command, args) {
  const { status, error } = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  if (error) console.error(`${command}: ${error.message}`);
  return status === 0;
}

let ok = run(join(root, 'node_modules', '.bin', 'clang-format'), [
  ...(fix ? ['-i'] : ['--dry-run', '--Werror']),
  ...files,
]);

if (!fix) {
  for (const file of files.filter((name) => name.endsWith('.c'))) {
    const args = ['--analyze', '--analyzer-output', 'text', '-Xclang', '-analyzer-werror'];
    ok =
      run('clang', [
        ...args,
        '-std=c11',
        '-Icore/include',
        '-Icore/src',
        '-DREFERENCE_DIRECTORY=""',
        file,
      ]) && ok;
  }
}
process.exit(ok ? 0 : 1);
