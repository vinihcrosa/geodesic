/** Representative color of each known body, as sRGB. */
const COLORS: Record<string, number> = {
  sun: 0xffdcae,
  mercury: 0x9a8f86,
  venus: 0xe3c58c,
  earth: 0x4b80d8,
  moon: 0xb9b6b0,
  mars: 0xc7633a,
  jupiter: 0xd2ab82,
  io: 0xe2cc6b,
  europa: 0xcdbba2,
  ganymede: 0xa39684,
  callisto: 0x8a7a6b,
  saturn: 0xdcc793,
  titan: 0xd9a24e,
  iapetus: 0xa08a72,
  uranus: 0x9ed4dc,
  neptune: 0x4a6fdc,
  triton: 0xcfb8ae,
  pluto: 0xb89a80,
  charon: 0x9c958f,
  bennu: 0x77797d,
  eros: 0xb09a82,
  'black-hole': 0xffc88a,
};
const OTHER = 0xb4bccb;

/** Colors of a star by its temperature in kelvin, as the camera sees them. */
const STARS = [
  [2400, 0xff9350],
  [3600, 0xffb878],
  [5772, 0xffdcae],
  [8500, 0xe9ecff],
  [14_000, 0xb9ccff],
  [40_000, 0x94b0ff],
] as const;

const toLinear = (color: number): [number, number, number] => {
  const linear = (shift: number) => (((color >> shift) & 255) / 255) ** 2.2;
  return [linear(16), linear(8), linear(0)];
};

/** Color of a star in linear light, from 0 to 1. */
export function starTint(temperature: number): [number, number, number] {
  const next = STARS.findIndex(([t]) => t >= temperature);
  if (next === 0) return toLinear(STARS[0][1]);
  const [low, high] = [STARS[next - 1], STARS[next]];
  if (!low || !high) return toLinear(STARS[STARS.length - 1]?.[1] ?? OTHER);
  const share = (temperature - low[0]) / (high[0] - low[0]);
  const [a, b] = [toLinear(low[1]), toLinear(high[1])];
  return [0, 1, 2].map((k) => (a[k] ?? 0) + ((b[k] ?? 0) - (a[k] ?? 0)) * share) as [
    number,
    number,
    number,
  ];
}

/** Color of a body in linear light, from 0 to 1. */
export function bodyColor(id: string | undefined): [number, number, number] {
  return toLinear(COLORS[id ?? ''] ?? OTHER);
}
