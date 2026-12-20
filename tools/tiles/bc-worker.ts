import { encodeBc7 } from "./bc";

declare const self: Worker;

self.onmessage = ({ data: { data, width, height } }: MessageEvent<{ data: Float32Array; width: number; height: number }>) => {
  const blocks = encodeBc7(data, width, height, 4);
  self.postMessage(blocks, [blocks.buffer]);
};
