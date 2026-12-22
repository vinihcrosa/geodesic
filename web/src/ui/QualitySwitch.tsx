import { useState } from 'react';
import {
  QUALITIES,
  isQuality,
  savedQuality,
  saveQuality,
  type Quality,
  type QualityChoice,
} from '../render/quality';

const CHOICES: readonly QualityChoice[] = ['auto', ...QUALITIES];
const NAMES: Record<QualityChoice, string> = {
  auto: 'Auto',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  ultra: 'Ultra',
};

/** What the interface needs to show and change the quality of the image. */
export interface QualityControl {
  /** Level in use. */
  readonly level: Quality;
  set(choice: QualityChoice): void;
}

/** A level written in the address of the page comes before the saved one. */
function useChoice(control: QualityControl) {
  const [choice, setChoice] = useState<QualityChoice>(() => {
    const written = new URLSearchParams(window.location.search).get('quality');
    return isQuality(written) ? written : savedQuality();
  });
  const change = (next: QualityChoice) => {
    if (next === choice) return;
    setChoice(next);
    saveQuality(next);
    control.set(next);
  };
  return [choice, change] as const;
}

/** Choice of the image quality, for a menu. */
export function QualitySwitch({ control }: { control: QualityControl }) {
  const [choice, change] = useChoice(control);
  return (
    <>
      <div className="segments" role="radiogroup" aria-label="Image quality">
        {CHOICES.map((name) => (
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={name === choice}
            onClick={() => change(name)}
          >
            {NAMES[name]}
          </button>
        ))}
      </div>
      <small aria-live="polite">
        {choice === 'auto' && `Now in ${NAMES[control.level]}. `}
        The resolution adapts to keep 60 frames per second.
      </small>
    </>
  );
}

/** The same choice in one line. */
export function QualitySelect({ control }: { control: QualityControl }) {
  const [choice, change] = useChoice(control);
  return (
    <select
      aria-label="Image quality"
      value={choice}
      onChange={({ target }) => change(isQuality(target.value) ? target.value : 'auto')}
    >
      {CHOICES.map((name) => (
        <option key={name} value={name}>
          {name === 'auto' ? `Auto (${NAMES[control.level]})` : NAMES[name]}
        </option>
      ))}
    </select>
  );
}
