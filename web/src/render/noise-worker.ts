import { noiseValues } from './noise-values';

self.onmessage = ({ data }: MessageEvent<number>) => {
  const values = noiseValues(data);
  self.postMessage(values, { transfer: [values.buffer] });
};
