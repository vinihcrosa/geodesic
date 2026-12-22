import type { PerformanceRecorder } from './recorder';
import type { Summary } from './statistics';

const REFRESH_MS = 250;
const UNAVAILABLE = 'unavailable';

function milliseconds(summary: Summary | null): string {
  return summary ? `${summary.median.toFixed(2)} ms` : UNAVAILABLE;
}

/**
 * Small panel with live measurements. It writes to the page a few times per second, outside
 * React, and only exists while it is visible.
 */
export function createOverlay(
  parent: HTMLElement,
  recorder: PerformanceRecorder,
  bodyCount: number,
): () => void {
  const list = document.createElement('dl');
  list.className = 'performance-overlay';
  const addRow = (label: string): HTMLElement => {
    const term = document.createElement('dt');
    const value = document.createElement('dd');
    term.textContent = label;
    list.append(term, value);
    return value;
  };
  const fps = addRow('FPS');
  const frame = addRow('Frame');
  const worst = addRow('Frame p99');
  const mainThread = addRow('Main thread');
  const gpu = addRow('GPU');
  const physics = addRow('Physics');
  addRow('Bodies').textContent = bodyCount.toLocaleString('en');
  parent.append(list);

  const timer = setInterval(() => {
    const interval = recorder.frame.summary();
    fps.textContent = interval ? (1000 / interval.mean).toFixed(0) : '…';
    frame.textContent = milliseconds(interval);
    worst.textContent = interval ? `${interval.p99.toFixed(2)} ms` : '…';
    mainThread.textContent = milliseconds(recorder.mainThread.summary());
    gpu.textContent = milliseconds(recorder.gpu.summary());
    physics.textContent = milliseconds(recorder.physics.summary());
  }, REFRESH_MS);

  return () => {
    clearInterval(timer);
    list.remove();
  };
}
