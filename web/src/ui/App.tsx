import { useEffect, useState } from 'react';
import { scenes } from '../scenes';
import type { WorkerMessage } from '../sim/messages';
import { SceneView } from './SceneView';

type CoreState = { status: 'loading' } | WorkerMessage;

function useCore(): CoreState {
  const [state, setState] = useState<CoreState>({ status: 'loading' });
  useEffect(() => {
    const worker = new Worker(new URL('../sim/worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<WorkerMessage>) => setState(event.data);
    worker.onerror = (event) => setState({ type: 'error', message: event.message });
    return () => worker.terminate();
  }, []);
  return state;
}

function CoreStatus() {
  const state = useCore();
  if ('status' in state) return <p className="muted">Starting the physics core…</p>;
  if (state.type === 'error') return <p role="alert">Physics core failed: {state.message}</p>;
  return (
    <p>
      <span className="value">{state.yearLength.toFixed(6)}</span> days
      <br />
      <span className="muted">
        One orbit at 1 AU around the Sun, calculated in C inside a Web Worker
      </span>
    </p>
  );
}

function Home() {
  return (
    <main className="home">
      <h1>Geodesic</h1>
      <p className="muted">A gravity simulator for the browser</p>
      <ul className="scenes">
        {scenes.map((scene) => (
          <li key={scene.id}>
            <a href={`?scene=${scene.id}`}>
              <strong>{scene.title}</strong>
              <span className="muted">{scene.summary}</span>
            </a>
          </li>
        ))}
      </ul>
      <CoreStatus />
    </main>
  );
}

export function App() {
  const parameters = window.location.search;
  const id = new URLSearchParams(parameters).get('scene');
  const scene = scenes.find((entry) => entry.id === id);
  return scene ? <SceneView scene={scene} parameters={parameters} /> : <Home />;
}
