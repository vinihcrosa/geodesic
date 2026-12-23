import { useEffect, useRef, useState } from 'react';
import { downloadReport, type BenchmarkReport } from '../perf/benchmark';
import { startEngine, type Engine } from '../render/engine';
import { parseRunOptions } from '../render/options';
import { savedQuality, type Quality } from '../render/quality';
import type { ScaleControl, SceneToggle } from '../render/scene';
import type { SceneEntry } from '../scenes';
import type { SimulationClock } from '../sim/clock';
import type { Inspector } from '../sim/inspector';
import type { Explorer } from '../universe/explorer';
import { ExplorerView } from './ExplorerView';
import { InspectorPanel } from './InspectorPanel';
import { QualitySelect, type QualityControl } from './QualitySwitch';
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

/** Checks before the start, because the renderer would fail with a message that does not help. */
function canDraw(): boolean {
  if ('gpu' in navigator) return true;
  return document.createElement('canvas').getContext('webgl2') !== null;
}

export function SceneView({
  scene,
  parameters,
  opening = false,
}: {
  scene: SceneEntry;
  parameters: string;
  /** Shows the title of the application over the scene. */
  opening?: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine>(null);
  const [status, setStatus] = useState<'loading' | 'running' | 'unsupported' | { error: string }>(
    () => (canDraw() ? 'loading' : 'unsupported'),
  );
  const [toggles, setToggles] = useState<readonly SceneToggle[]>([]);
  const [clock, setClock] = useState<SimulationClock | null>(null);
  const [inspector, setInspector] = useState<Inspector | null>(null);
  const [scale, setScale] = useState<ScaleControl | null>(null);
  const [explorer, setExplorer] = useState<Explorer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [report, setReport] = useState<BenchmarkReport | null>(null);
  const [options] = useState(() =>
    parseRunOptions(new URLSearchParams(parameters), savedQuality(), navigator),
  );
  const [level, setLevel] = useState<Quality>(options.quality);
  const [overlay, setOverlay] = useState(options.overlay);

  useEffect(() => {
    const element = container.current;
    if (!element || !canDraw()) return;
    const abort = new AbortController();
    void (async () => {
      try {
        const definition = await scene.load();
        const showControls = (started: Engine) => {
          setToggles(started.toggles);
          setClock(started.clock);
          setInspector(started.inspector);
          setScale(started.scale);
          setExplorer(started.explorer);
          setLevel(started.quality);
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
    };
  }, [scene, options]);

  // Only when the controls are on the page: a key pressed before them would do nothing.
  useEffect(() => {
    window.geodesicReady = status === 'running';
    return () => {
      window.geodesicReady = false;
    };
  }, [status]);

  const toggleOverlay = () => {
    engine.current?.setOverlay(!overlay);
    setOverlay(!overlay);
  };

  const quality: QualityControl = {
    level,
    set: (choice) => void engine.current?.setQuality(choice),
  };

  const interactive = status === 'running' && !options.benchmark;
  const technical = status === 'running' && !options.benchmark && !explorer;
  return (
    <main className="scene">
      <div ref={container} className={status === 'running' ? 'viewport ready' : 'viewport'} />
      {status === 'loading' && (
        <div className="notice" role="status">
          <strong className="wordmark">Geodesic</strong>
          <span className="progress" />
          <span className="muted">Preparing the scene…</span>
        </div>
      )}
      {status === 'unsupported' && (
        <div className="notice" role="alert">
          <strong className="wordmark">Geodesic</strong>
          <p>
            This browser cannot draw the scene, because it has neither WebGPU nor WebGL 2.
            <br />
            Use a recent version of Chrome, Edge, Firefox or Safari, with hardware acceleration on.
          </p>
        </div>
      )}
      {typeof status === 'object' && (
        <div className="notice" role="alert">
          <strong className="wordmark">Geodesic</strong>
          <p>
            The scene could not start. Reload the page, or try another browser.
            <br />
            <span className="muted">{status.error}</span>
          </p>
          <p className="actions">
            <a href={window.location.href}>Try again</a>
            <a href="./">Go to the solar system</a>
          </p>
        </div>
      )}
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      {interactive && explorer && clock && scale && (
        <ExplorerView
          explorer={explorer}
          clock={clock}
          scale={scale}
          opening={opening}
          quality={quality}
          overlay={overlay}
          onOverlay={toggleOverlay}
        />
      )}
      {technical && (
        <nav className="scene-bar panel">
          <a href="./">← Geodesic</a>
          <span>{scene.title}</span>
          {toggles.map((toggle) => (
            <ToggleButton key={toggle.label} toggle={toggle} />
          ))}
          <button type="button" aria-pressed={overlay} onClick={toggleOverlay}>
            Performance
          </button>
          <QualitySelect control={quality} />
        </nav>
      )}
      {technical && scale && <ScaleSwitch scale={scale} />}
      {technical && inspector && <InspectorPanel inspector={inspector} />}
      {technical && clock && <TimeBar clock={clock} />}
      {report && <ReportDialog report={report} />}
    </main>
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
