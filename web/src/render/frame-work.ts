import type { WebGPURenderer } from 'three/webgpu';

/** The parts of the renderer that Three.js does not describe with types. */
interface Backends {
  readonly device?: GPUDevice;
  readonly gl?: WebGL2RenderingContext;
}

/** On WebGL 2 the page has to ask, and gives up after this time, in milliseconds. */
const PATIENCE = 150;

/**
 * Calls a function with the time from `begin` until the graphics card completes everything that it
 * received so far, in milliseconds. It includes the wait behind earlier frames.
 */
export function measureWork(
  renderer: WebGPURenderer,
  begin: number,
  onDone: (milliseconds: number) => void,
): void {
  const { device, gl } = renderer.backend as Backends;
  const done = () => {
    onDone(performance.now() - begin);
  };
  if (device) {
    device.queue.onSubmittedWorkDone().then(done, () => undefined); // The card can be lost.
    return;
  }
  const fence = gl?.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!gl || !fence) return;
  gl.flush();
  const ask = () => {
    if (gl.isContextLost()) return;
    const ready = gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.SIGNALED;
    if (ready) done();
    if (ready || performance.now() - begin > PATIENCE) gl.deleteSync(fence);
    else setTimeout(ask, 1);
  };
  setTimeout(ask, 1);
}
