import { useState } from 'react';
import type { ScaleControl } from '../render/scene';
import type { ScaleMode } from '../universe/scale';

const MODES: Record<ScaleMode, { title: string; explanation: string }> = {
  cinematic: {
    title: 'Cinematic',
    explanation:
      'Bodies are enlarged, from 24 times for the Sun to more than 400 for the Earth, and moons are spread out around them. Masses, orbits and time are real.',
  },
  real: {
    title: 'Real',
    explanation:
      'Every size and distance is real. Planets are tiny compared with the space between them.',
  },
};

/** Shows, explains and changes how sizes are drawn. */
export function ScaleSwitch({ scale }: { scale: ScaleControl }) {
  const [mode, setMode] = useState(scale.mode);
  const change = (next: ScaleMode) => {
    if (next === mode) return;
    setMode(next);
    scale.set(next);
  };
  return (
    <section className="scale-switch" aria-label="Scale">
      <div role="radiogroup" aria-label="Scale of the bodies">
        {(Object.keys(MODES) as ScaleMode[]).map((name) => (
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={name === mode}
            onClick={() => change(name)}
          >
            {MODES[name].title}
          </button>
        ))}
      </div>
      <p aria-live="polite">{MODES[mode].explanation}</p>
    </section>
  );
}
