import type { WebGPURenderer } from 'three/webgpu';

/** The parts of the renderer that Three.js does not describe with types. */
interface Backends {
  readonly device?: GPUDevice;
  readonly gl?: WebGL2RenderingContext;
}

/** On WebGL 2 the page has to ask, and gives up after this time, in milliseconds. */
const PATIENCE = 150;

/**
 * Calls a function with the time that the graphics card needed to complete everything that it
 * received so far, in milliseconds. It includes the wait behind earlier frames.
 *
 * WebGPU tells the moment, and the time counts from `begin`, the start of the frame. On WebGL 2 the
 * page only knows that it was between two questions, which browsers keep 4 or 5 ms apart. That
 * would look like a slow card, so the time counts from now to the middle of both.
 */
export function measureWork(
  renderer: WebGPURenderer,
  begin: number,
  onDone: (milliseconds: number) => void,
): void {
  const { device, gl } = renderer.backend as Backends;
  if (device) {
    device.queue.onSubmittedWorkDone().then(
      () => {
        onDone(performance.now() - begin);
      },
      () => undefined, // The card can be lost.
    );
    return;
  }
  const fence = gl?.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!gl || !fence) return;
  gl.flush();
  const sent = performance.now();
  let asked = sent;
  const ask = () => {
    if (gl.isContextLost()) return;
    const now = performance.now();
    const ready = gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.SIGNALED;
    if (ready) onDone((asked + now) / 2 - sent);
    if (ready || now - sent > PATIENCE) gl.deleteSync(fence);
    else setTimeout(ask, 1);
    asked = now;
  };
  setTimeout(ask, 1);
}
