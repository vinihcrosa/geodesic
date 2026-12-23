import type { SceneContext, SceneDefinition, SceneInstance } from '../render/scene';
import { Star } from '../render/bodies/star';
import { Lens } from '../render/lens/lens';
import { Sight } from '../render/lens/sight';
import { createNoise } from '../render/noise-cube';
import { Stage } from '../render/stage';
import { numberParameter } from '../render/options';

/** From a red dwarf to a blue giant, in kelvin. The third one is the Sun. */
const TEMPERATURES = [3000, 4300, 5772, 7500, 11_000, 28_000];
const AXES = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** Stars of several temperatures next to each other, to compare the material. */
async function create({ renderer, options }: SceneContext): Promise<SceneInstance> {
  const stage = new Stage(renderer, 4);
  const age = numberParameter(options.parameters, 'age', 0, 0, 1e6);
  const noise = await createNoise();
  const lens = new Lens();
  const stars = TEMPERATURES.map(
    (temperature, i) => new Star(noise, new Sight(lens), temperature, i),
  );
  for (const { surface, corona } of stars) stage.scene.add(surface, corona);
  stage.eye.up.set(0, 0, 1);
  stage.eye.lookAt(1, 0, 0);
  await stage.prepare();
  return {
    bodyCount: stars.length,
    resize: (width, height) => stage.resize(width, height),
    render(frame) {
      stars.forEach((star, i) => {
        const column = (i % 3) - 1;
        const row = i < 3 ? 1 : -1;
        const distance = 9;
        star.place([distance, -2.9 * column, 1.55 * row], 1, AXES, 200, age + frame.time);
      });
      stage.render();
    },
    dispose() {
      for (const star of stars) star.dispose();
      noise.dispose();
      lens.dispose();
      stage.dispose();
    },
  };
}

export const starsScene: SceneDefinition = { id: 'stars', create };
