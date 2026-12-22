import { readFile } from 'node:fs/promises';
import { instantiateCore, type CoreExports } from '../src/sim/core';

/** The value, or an error when it does not exist. */
export function defined<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('Expected a value');
  return value;
}

/** Loads a build of the C core from the disk. */
export async function loadCoreFile(name = 'geodesic'): Promise<CoreExports> {
  const url = new URL(`../src/sim/generated/${name}.wasm`, import.meta.url);
  return instantiateCore(await readFile(url));
}
