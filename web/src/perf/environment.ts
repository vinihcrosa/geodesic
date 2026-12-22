import type { WebGPURenderer } from 'three/webgpu';
import type { Backend } from '../render/options';

export interface Environment {
  readonly browser: string;
  /** Graphics interface that is really active, which may differ from the requested one. */
  readonly backend: Backend;
  readonly graphicsCard: string;
  readonly softwareRendering: boolean;
  readonly devicePixelRatio: number;
  readonly screen: readonly [width: number, height: number];
}

export function activeBackend(renderer: WebGPURenderer): Backend {
  return 'isWebGPUBackend' in renderer.backend ? 'webgpu' : 'webgl';
}

function webglRendererName(): string | null {
  const gl = document.createElement('canvas').getContext('webgl2');
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  if (!gl || !info) return null;
  const name = String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return name;
}

function browserName(): string {
  return /(?:Edg|Firefox|Chrome|Version)\/[\d.]+/.exec(navigator.userAgent)?.[0] ?? 'unknown';
}

export async function describeEnvironment(renderer: WebGPURenderer): Promise<Environment> {
  const adapter = 'gpu' in navigator ? await navigator.gpu.requestAdapter() : null;
  const webgl = webglRendererName();
  const webgpu = adapter && [adapter.info.vendor, adapter.info.architecture].join(' ').trim();
  return {
    browser: browserName(),
    backend: activeBackend(renderer),
    graphicsCard: [webgl, webgpu && `WebGPU: ${webgpu}`].filter(Boolean).join('; ') || 'unknown',
    softwareRendering:
      /swiftshader|llvmpipe|basic render/i.test(webgl ?? '') ||
      (adapter?.info.isFallbackAdapter ?? false),
    devicePixelRatio: window.devicePixelRatio,
    screen: [window.screen.width, window.screen.height],
  };
}
