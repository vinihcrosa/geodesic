import { scenes } from '../scenes';
import { SceneView } from './SceneView';

/** The solar system, or the scene of the page address. */
export function App() {
  const parameters = new URLSearchParams(window.location.search);
  // The first version of the black hole had a scene of its own.
  if (parameters.get('scene') === 'black-hole') {
    parameters.set('scene', 'system');
    if (!parameters.has('lesson')) parameters.set('lesson', 'disk');
  }
  const chosen = scenes.find(({ id }) => id === parameters.get('scene'));
  const scene = chosen ?? scenes[0];
  if (!scene) return null;
  // The application opens on its most beautiful view, unless the address asks for something.
  const opening = !chosen && !['focus', 'encounter', 'lesson'].some((name) => parameters.has(name));
  if (opening) parameters.set('focus', 'saturn');
  return <SceneView scene={scene} parameters={`?${parameters}`} opening={opening} />;
}
