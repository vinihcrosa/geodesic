import { useEffect, useState } from 'react';
import { scenes } from '../scenes';
import { CoreConnection } from '../sim/client';
import { SceneView } from './SceneView';

type CoreState = 'loading' | { yearLength: number } | { error: string };

function useCore(): CoreState {
  const [state, setState] = useState<CoreState>('loading');
  useEffect(() => {
    const core = new CoreConnection();
    core
      .request({ type: 'load', simd: true }, 'ready')
      .then(({ yearLength }) => setState({ yearLength }))
      .catch((error: unknown) => setState({ error: String(error) }));
    return () => core.dispose();
  }, []);
  return state;
}

function CoreStatus() {
  const state = useCore();
  if (state === 'loading') return <p className="muted">Starting the physics core…</p>;
  if ('error' in state) return <p role="alert">Physics core failed: {state.error}</p>;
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
      <p className="muted">
        <a href="licenses.txt">Third-party licenses</a>
      </p>
    </main>
  );
}

export function App() {
  const parameters = window.location.search;
  const id = new URLSearchParams(parameters).get('scene');
  const scene = scenes.find((entry) => entry.id === id);
  return scene ? <SceneView scene={scene} parameters={parameters} /> : <Home />;
}
