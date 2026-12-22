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
};
const OTHER = 0xb4bccb;

/** Color of a body in linear light, from 0 to 1. */
export function bodyColor(id: string | undefined): [number, number, number] {
  const color = COLORS[id ?? ''] ?? OTHER;
  const linear = (shift: number) => (((color >> shift) & 255) / 255) ** 2.2;
  return [linear(16), linear(8), linear(0)];
}
