import {
  AgXToneMapping,
  InstancedBufferGeometry,
  PerspectiveCamera,
  RenderPipeline,
  Scene,
  Vector2,
  type Mesh,
  type Node,
  type Object3D,
  type WebGPURenderer,
} from 'three/webgpu';
import {
  Fn,
  cameraFar,
  cameraNear,
  cameraViewMatrix,
  interleavedGradientNoise,
  luminance,
  mix,
  pass,
  renderOutput,
  screenCoordinate,
  uniform,
  vec4,
  viewZToLogarithmicDepth,
  viewZToReversedPerspectiveDepth,
} from 'three/tsl';
import { createGlow, type Glow } from './glow';
import { pointLight } from './sky';

/** Distances that the camera can see, in AU. */
const FARTHEST = 1e4;
const NEAREST = 1e-10;

/** Brightness from which light spreads around. Lit planets stay below it. */
const GLOW_START = 2.4;
const GLOW_STRENGTH = 0.16;
/** The AgX curve is made to be graded later: by itself, colors look faded. */
const SATURATION = 1.32;
const CONTRAST = 1.12;

/** A position in AU, in double precision. */
export type Position = readonly [number, number, number];

/**
 * What every scene of the universe shares: a camera, high dynamic range and the final image.
 *
 * The rendered camera never moves from the origin. Positions stay in double precision until the
 * position of the camera is subtracted, so an object keeps its place on the screen to a fraction of
 * a pixel at any distance from the Sun.
 */
export class Stage {
  readonly scene = new Scene();
  readonly eye = new PerspectiveCamera(40, 1, NEAREST, FARTHEST);
  /** Place of the camera in the coordinates of the simulation, in AU. */
  readonly camera: [number, number, number] = [0, 0, 0];
  /** Light of the scene that becomes white, as a multiplier. */
  readonly exposure = uniform(1);
  readonly glow = uniform(1);
  /** Uniforms for everything that is measured in pixels. */
  readonly screen = {
    size: uniform(new Vector2(1, 1)),
    /** Pixels of the image in each pixel of the page. */
    ratio: uniform(1),
    near: uniform(NEAREST),
    /** Angle covered by one pixel of the image at its center, in radians. */
    pixelAngle: uniform(0.001),
    /** See pointLight(). */
    pointLight: uniform(1),
  };
  /** Size of the page, in its own pixels. */
  width = 1;
  height = 1;
  private readonly renderer: WebGPURenderer;
  private readonly pipeline: RenderPipeline;
  private readonly image: ReturnType<typeof pass>;
  private readonly halo: Glow;

  constructor(renderer: WebGPURenderer, samples: number) {
    this.renderer = renderer;
    renderer.toneMapping = AgXToneMapping;
    renderer.toneMappingExposure = 1;
    this.image = pass(this.scene, this.eye, { samples });
    // Only the final color is read, so the samples and the depth do not have to be kept.
    const target = this.image.renderTarget;
    target.resolveDepthBuffer = false;
    target.storeMultisampledColorBuffer = false;
    target.storeMultisampledDepthBuffer = false;
    // Values above the range of half precision become infinite and would spread as black squares.
    const adjust = (color: Node<'vec3'>) => color.mul(this.exposure).min(3000);
    const texture = this.image.getTextureNode();
    this.halo = createGlow(texture, adjust, GLOW_START, GLOW_STRENGTH);
    const light = adjust(texture.rgb).add(this.halo.light.mul(this.glow));
    this.pipeline = new RenderPipeline(renderer);
    this.pipeline.outputColorTransform = false;
    // The noise hides the steps between colors in dark gradients. It is smaller than one step.
    const noise = interleavedGradientNoise(screenCoordinate).sub(0.5).div(255);
    this.pipeline.outputNode = Fn(() => {
      const mapped = renderOutput(vec4(light, 1)).rgb.toVar();
      const gray = luminance(mapped);
      const color = mix(gray, mapped, SATURATION).max(0).pow(CONTRAST);
      return vec4(color.add(noise), 1);
    })();
  }

  /**
   * Creates the shaders before the first frame, without blocking the page, and draws once.
   *
   * On WebGL 2 the driver only translates a shader for its first draw, and the image waits for it.
   * What is still empty, such as the light of impacts and the gas of stars, would stop the image
   * for 0.15 to 0.3 s when it appears. So it takes part in this draw, which nobody sees, with one
   * copy whose values are all zero and that has no size.
   */
  async prepare(): Promise<void> {
    await this.image.compileAsync(this.renderer);
    const empty: InstancedBufferGeometry[] = [];
    this.scene.traverseVisible((object) => {
      const { geometry } = object as Partial<Mesh>;
      if (geometry instanceof InstancedBufferGeometry && geometry.instanceCount === 0) {
        empty.push(geometry);
      }
    });
    for (const geometry of empty) geometry.instanceCount = 1;
    this.render();
    for (const geometry of empty) geometry.instanceCount = 0;
  }

  /**
   * Creates the shaders of objects that join the scene while it runs. The frames continue, and the
   * objects stay hidden until their owner shows them.
   */
  async warm(...objects: readonly Object3D[]): Promise<void> {
    const others = this.scene.children.filter(
      (object) => object.visible && !objects.includes(object),
    );
    for (const object of others) object.visible = false;
    for (const object of objects) object.visible = true;
    // The list of what has to be compiled is complete when this function returns.
    const done = this.image.compileAsync(this.renderer);
    for (const object of others) object.visible = true;
    for (const object of objects) object.visible = false;
    await done;
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    const ratio = this.renderer.getPixelRatio();
    this.screen.ratio.value = ratio;
    this.screen.size.value.set(width * ratio, height * ratio);
    this.eye.aspect = width / height;
    this.eye.updateProjectionMatrix();
    this.screen.pixelAngle.value = this.pixelAngle / ratio;
    this.screen.pointLight.value = pointLight(this.renderer);
  }

  /** Value for the depth of something at a distance from the camera, in some direction. */
  depthOf(direction: Node<'vec3'>, distance: Node<'float'>): Node<'float'> {
    const z = cameraViewMatrix.mul(vec4(direction.mul(distance), 0)).z.min(cameraNear.negate());
    if (this.renderer.reversedDepthBuffer) {
      return viewZToReversedPerspectiveDepth(z, cameraNear, cameraFar);
    }
    return viewZToLogarithmicDepth(z, cameraNear, cameraFar);
  }

  /** Angle covered by one pixel of the page at its center, in radians. */
  get pixelAngle(): number {
    return (2 * Math.tan((this.eye.fov * Math.PI) / 360)) / this.height;
  }

  /**
   * Sets the distance from the camera to the closest surface, in AU. Nothing closer than half of it
   * is drawn. Depth keeps its precision even when this is much smaller than the distances.
   */
  setNearest(distance: number): void {
    this.eye.near = Math.min(Math.max(distance * 0.5, NEAREST), 0.05);
    this.screen.near.value = this.eye.near;
    this.eye.updateProjectionMatrix();
  }

  /** Moves the image to the right and up, by a part of the size of the page. */
  setFraming(right: number, up: number): void {
    const { eye, width, height } = this;
    if (right === 0 && up === 0) {
      if (eye.view?.enabled) eye.clearViewOffset();
      return;
    }
    eye.setViewOffset(width, height, -right * width, up * height, width, height);
  }

  /** Places an object of the scene at a position of the simulation. */
  place(object: Object3D, x: number, y: number, z: number): void {
    object.position.set(x - this.camera[0], y - this.camera[1], z - this.camera[2]);
  }

  render(): void {
    this.pipeline.render();
  }

  dispose(): void {
    this.pipeline.dispose();
    this.halo.dispose();
    this.image.dispose();
  }
}
