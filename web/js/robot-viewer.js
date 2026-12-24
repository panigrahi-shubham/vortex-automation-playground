import * as THREE from '/js/vendor/three/three.module.js';

const COLORS = { forest: 0x2f6b52, sand: 0xd9b98a, slate: 0x4b5563 };
const START = { rotation: 0, zoom: 100, color: 'forest', selected: null };
// name, box size, position. The backpack sits behind the body, so it can only be clicked after turning the robot round.
const PARTS = [
  ['Head', [1.1, 0.85, 0.9], [0, 1.65, 0]],
  ['Body', [1.5, 1.5, 0.9], [0, 0.35, 0]],
  ['Backpack', [1, 1, 0.45], [0, 0.45, -0.72]],
  ['Left arm', [0.38, 1.3, 0.5], [1.05, 0.4, 0]],
  ['Right arm', [0.38, 1.3, 0.5], [-1.05, 0.4, 0]],
  ['Left leg', [0.5, 1, 0.6], [0.4, -1, 0]],
  ['Right leg', [0.5, 1, 0.6], [-0.4, -1, 0]],
];
export const partNames = PARTS.map(([name]) => name);

/** Draws the robot in `stage` and calls `onChange(state)` after every change. Throws when WebGL is unavailable. */
export function mountRobot(stage, onChange) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  const canvas = renderer.domElement;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 50);
  camera.position.set(0, 0.7, 8);
  camera.lookAt(0, 0.25, 0);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f86, 2.6));
  const light = new THREE.DirectionalLight(0xffffff, 2.4);
  light.position.set(3, 5, 6);
  scene.add(light);

  const robot = new THREE.Group();
  scene.add(robot);
  const disposables = [];
  const mesh = (size, color, position, parent) => {
    const geometry = new THREE.BoxGeometry(...size);
    const material = new THREE.MeshStandardMaterial({ color, roughness: 0.55 });
    disposables.push(geometry, material);
    const box = new THREE.Mesh(geometry, material);
    box.position.set(...position);
    parent.add(box);
    return box;
  };
  const parts = new Map(PARTS.map(([name, size, position]) => {
    const part = mesh(size, COLORS.forest, position, robot);
    part.name = name;
    return [name, part];
  }));
  const head = parts.get('Head');
  for (const x of [-0.25, 0.25]) mesh([0.2, 0.2, 0.08], 0xfff7e8, [x, 0.08, 0.47], head);
  mesh([0.7, 0.4, 0.06], 0xe8dcc6, [0, 0.2, 0.47], parts.get('Body'));

  const state = { ...START };
  let destroyed = false;
  const raycaster = new THREE.Raycaster();
  const partAt = (ndc) => {
    raycaster.setFromCamera(ndc, camera);
    let object = raycaster.intersectObjects(robot.children, true)[0]?.object;
    while (object && !parts.has(object.name)) object = object.parent;
    return object?.name ?? null;
  };
  const draw = () => {
    if (destroyed) return;
    robot.rotation.y = THREE.MathUtils.degToRad(state.rotation);
    camera.zoom = state.zoom / 100;
    camera.updateProjectionMatrix();
    for (const [name, part] of parts) {
      part.material.color.setHex(COLORS[state.color]);
      part.material.emissive.setHex(name === state.selected ? 0xb45309 : 0x000000);
    }
    scene.updateMatrixWorld();
    renderer.render(scene, camera);
  };
  function set(change) {
    Object.assign(state, change);
    state.rotation = ((Math.round(state.rotation) % 360) + 360) % 360;
    state.zoom = Math.min(200, Math.max(60, Math.round(state.zoom)));
    draw();
    onChange({ ...state });
  }

  const observer = new ResizeObserver(() => {
    const { width, height } = stage.getBoundingClientRect();
    if (!width || !height) return;
    camera.aspect = width / height;
    renderer.setSize(width, height);
    draw();
  });

  let press = null;
  canvas.addEventListener('pointerdown', (event) => {
    press = { x: event.clientX, y: event.clientY, rotation: state.rotation, moved: false };
    canvas.setPointerCapture(event.pointerId);
  }, { signal });
  canvas.addEventListener('pointermove', (event) => {
    if (!press) return;
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) press.moved = true;
    if (press.moved) set({ rotation: press.rotation + (event.clientX - press.x) / 2 });
  }, { signal });
  canvas.addEventListener('pointerup', (event) => {
    const click = press && !press.moved;
    press = null;
    if (!click) return;
    const box = canvas.getBoundingClientRect();
    set({ selected: partAt(new THREE.Vector2(((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2)) });
  }, { signal });
  canvas.addEventListener('pointercancel', () => { press = null; }, { signal });
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    set({ zoom: state.zoom + (event.deltaY < 0 ? 10 : -10) });
  }, { signal, passive: false });

  stage.append(canvas);
  observer.observe(stage);
  set({});

  return {
    canvas,
    set,
    reset: () => set({ ...START }),
    state: () => ({ ...state }),
    /** Where the centre of a part is in the viewport, and whether something in front of it would take the click. */
    locate(name) {
      const part = parts.get(name);
      if (!part) throw new Error(`Unknown part "${name}". Use one of: ${partNames.join(', ')}`);
      const point = part.getWorldPosition(new THREE.Vector3()).project(camera);
      const box = canvas.getBoundingClientRect();
      return {
        x: box.left + ((point.x + 1) / 2) * box.width,
        y: box.top + ((1 - point.y) / 2) * box.height,
        clickable: partAt(new THREE.Vector2(point.x, point.y)) === name,
      };
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      lifetime.abort();
      observer.disconnect();
      for (const item of disposables) item.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
