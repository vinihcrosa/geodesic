import { useEffect, useRef, useState } from 'react';
import { downloadReport, type BenchmarkReport } from '../perf/benchmark';
import { startEngine, type Engine } from '../render/engine';
import { parseRunOptions } from '../render/options';
import type { ScaleControl, SceneToggle } from '../render/scene';
import type { SceneEntry } from '../scenes';
import type { SimulationClock } from '../sim/clock';
import type { Inspector } from '../sim/inspector';
import { InspectorPanel } from './InspectorPanel';
import { ScaleSwitch } from './ScaleSwitch';
import { TimeBar } from './TimeBar';

declare global {
  interface Window {
    /** Last benchmark result, read by tools/benchmark.mjs. */
    geodesicReport?: BenchmarkReport;
    /** True after the scene starts, read by automated tools. */
    geodesicReady?: boolean;
  }
}

export function SceneView({ scene, parameters }: { scene: SceneEntry; parameters: string }) {
  const container = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine>(null);
  const [status, setStatus] = useState<'loading' | 'running' | { error: string }>('loading');
  const [toggles, setToggles] = useState<readonly SceneToggle[]>([]);
  const [clock, setClock] = useState<SimulationClock | null>(null);
  const [inspector, setInspector] = useState<Inspector | null>(null);
  const [scale, setScale] = useState<ScaleControl | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [report, setReport] = useState<BenchmarkReport | null>(null);
  const [options] = useState(() => parseRunOptions(new URLSearchParams(parameters)));
  const [overlay, setOverlay] = useState(options.overlay);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const abort = new AbortController();
    void (async () => {
      try {
        const definition = await scene.load();
        const showControls = (started: Engine) => {
          setToggles(started.toggles);
          setClock(started.clock);
          setInspector(started.inspector);
          setScale(started.scale);
        };
        const started = await startEngine(element, definition, options, {
          onRestart() {
            if (engine.current) showControls(engine.current);
          },
          onReport(result) {
            window.geodesicReport = result;
            setReport(result);
          },
          onProblem: setProblem,
        });
        if (abort.signal.aborted) {
          started.dispose();
          return;
        }
        engine.current = started;
        window.geodesicReady = true;
        showControls(started);
        setStatus('running');
      } catch (error) {
        console.error(error);
        setStatus({ error: error instanceof Error ? error.message : String(error) });
      }
    })();
    return () => {
      abort.abort();
      engine.current?.dispose();
      engine.current = null;
      window.geodesicReady = false;
    };
  }, [scene, options]);

  const toggleOverlay = () => {
    engine.current?.setOverlay(!overlay);
    setOverlay(!overlay);
  };

  return (
    <div className="scene">
      <div ref={container} className="viewport" />
      {status === 'loading' && <p className="notice">Loading…</p>}
      {typeof status === 'object' && (
        <p className="notice" role="alert">
          This scene could not start: {status.error}
        </p>
      )}
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      {!options.benchmark && (
        <nav className="scene-bar">
          <a href="./">← Geodesic</a>
          <span>{scene.title}</span>
          {toggles.map((toggle) => (
            <ToggleButton key={toggle.label} toggle={toggle} />
          ))}
          <button type="button" aria-pressed={overlay} onClick={toggleOverlay}>
            Performance
          </button>
        </nav>
      )}
      {scale && !options.benchmark && <ScaleSwitch scale={scale} />}
      {inspector && !options.benchmark && <InspectorPanel inspector={inspector} />}
      {clock && !options.benchmark && <TimeBar clock={clock} />}
      {report && <ReportDialog report={report} />}
    </div>
  );
}

function ToggleButton({ toggle }: { toggle: SceneToggle }) {
  const [on, setOn] = useState(toggle.on);
  const change = () => {
    toggle.set(!on);
    setOn(!on);
  };
  return (
    <button type="button" aria-pressed={on} onClick={change}>
      {toggle.label}
    </button>
  );
}

function ReportDialog({ report }: { report: BenchmarkReport }) {
  const rows = [
    ['Frame', report.frameTime],
    ['Main thread', report.mainThreadTime],
    ['GPU', report.gpuTime],
    ['Physics', report.physicsTime],
  ] as const;
  const [width, height] = report.settings.renderSize;
  return (
    <section className="report">
      <h2>{report.framesPerSecond.toFixed(1)} FPS</h2>
      <p className="muted">
        {width} × {height}, {report.settings.quality} quality, {report.environment.backend}
      </p>
      <table>
        <thead>
          <tr>
            <th>Time in ms</th>
            <th>Median</th>
            <th>95%</th>
            <th>99%</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}>
              <th>{label}</th>
              {value ? (
                [value.median, value.p95, value.p99].map((time, column) => (
                  <td key={column}>{time.toFixed(2)}</td>
                ))
              ) : (
                <td colSpan={3} className="muted">
                  unavailable
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" onClick={() => downloadReport(report)}>
        Download JSON
      </button>
    </section>
  );
}
