import { bodyColor, starTint } from '../render/palette';
import type { KnownBody } from '../sim/systems';
import { temperatureOf } from '../universe/stars';

/** The color of the page for a color of the palette, which is linear. */
function toScreen(color: readonly number[]): string {
  const [r, g, b] = color.map((v) => Math.round(255 * Math.min(v, 1) ** (1 / 2.2)));
  return `rgb(${r} ${g} ${b})`;
}

/** The color that represents a body in the interface. */
export function swatch({
  id = '',
  look,
  kind,
  mass,
  radius,
}: Pick<KnownBody, 'look' | 'kind' | 'mass' | 'radius'> & { id?: string }): string {
  if (kind === 'black-hole') return toScreen(bodyColor(kind));
  if (kind === 'star' && id !== 'sun') return toScreen(starTint(temperatureOf({ mass, radius })));
  return toScreen(bodyColor(look ?? (kind === 'asteroid' && !id ? 'asteroid' : id)));
}
