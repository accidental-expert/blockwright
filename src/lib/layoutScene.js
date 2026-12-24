// The 3D view of a whole layout, drawn with three.js from the blocks' STLs.
//
// The layout grid maps to the scene with x to +X and y (down the screen) to
// -Y, with Z up, so the scene seen from above looks like the 2D grid. A tile
// turns clockwise, seen from above, by a quarter for each step of its
// orientation, and is centred on the cells it covers.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CELL_MM, drawnTurns } from './layout.js';

const DEFAULT_COLOR = 0xc4a066;
const MISSING_COLOR = 0xc0392b;

// Returns { update(placed, heights, blocks, options), fit(), fitNext(), destroy() }.
// fitNext() fits the camera again after the next update, for a newly opened layout.
// `blocks` is the layout block loader's map (see layoutBlocks.svelte.js).
// options: { colorFor(version) -> CSS color or null, hideAbove, hidden (a Set of level indexes not to draw), selected: the selected tiles, [{ level, position }],
//   highlight: a version id whose tiles are lit, with the rest faded, or null,
//   loading: true while blocks are still loading, so a new layout is fitted again when they arrive }
// onpick({ level, position }, adding) is called when a tile is clicked, and onpick(null, adding)
// for a click on empty space (`adding`: with Shift or Ctrl held); a drag that turns the camera is not a click.
const SELECTED_COLOR = 0xe8a33d;
const CLICK_SLOP_PX = 5;
const HIGHLIGHT_COLOR = 0x3fb6d4;
const FADED_OPACITY = 0.25;

// Where the camera looks from: the front right and above.
const VIEW_DIRECTION = new THREE.Vector3(0.45, -0.75, 0.6).normalize();
const FIT_MARGIN = 1.06;

// Moves the camera back along VIEW_DIRECTION until the whole box is in view, both ways:
// in a narrow view the width decides, in a wide one the height. Returns the box's middle, to look at.
export function fitCamera(camera, box) {
  const center = box.getCenter(new THREE.Vector3());
  camera.position.copy(center).add(VIEW_DIRECTION);
  camera.lookAt(center);
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix.makeRotationFromQuaternion(camera.quaternion), 0);
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1);
  const tall = Math.tan((camera.fov * Math.PI) / 360) / FIT_MARGIN;
  const wide = tall * camera.aspect;
  let distance = 0;
  for (const x of [box.min.x, box.max.x]) {
    for (const y of [box.min.y, box.max.y]) {
      for (const z of [box.min.z, box.max.z]) {
        const corner = new THREE.Vector3(x, y, z).sub(center);
        // A corner nearer the camera than the middle needs that much more distance.
        distance = Math.max(distance, corner.dot(VIEW_DIRECTION) + Math.max(Math.abs(corner.dot(right)) / wide, Math.abs(corner.dot(up)) / tall));
      }
    }
  }
  camera.position.copy(center).addScaledVector(VIEW_DIRECTION, distance);
  return center;
}

export function createLayoutScene(element, { onpick = () => {} } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  element.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3428, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(-0.6, -1, 1.4);
  scene.add(sun);

  const camera = new THREE.PerspectiveCamera(40, 1, 1, 50000);
  camera.up.set(0, 0, 1);
  camera.position.set(400, -600, 500);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  // Turning or zooming by hand ends the fitting that goes on while blocks load.
  controls.addEventListener('start', () => (fitted = true));

  const group = new THREE.Group();
  scene.add(group);
  const geometries = new Map(); // version id -> centred BufferGeometry
  const materials = new Map(); // color -> material
  const missingGeometry = new THREE.BoxGeometry(CELL_MM * 0.9, CELL_MM * 0.9, 8);
  const selectedMaterial = new THREE.MeshStandardMaterial({ color: SELECTED_COLOR, emissive: SELECTED_COLOR, emissiveIntensity: 0.35, roughness: 0.7 });
  const highlightMaterial = new THREE.MeshStandardMaterial({ color: HIGHLIGHT_COLOR, emissive: HIGHLIGHT_COLOR, emissiveIntensity: 0.3, roughness: 0.7 });
  const raycaster = new THREE.Raycaster();
  let pressed = null;

  function onpointerdown(event) {
    pressed = event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
  }

  function onpointerup(event) {
    if (!pressed || event.button !== 0) return;
    const moved = Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y);
    pressed = null;
    if (moved > CLICK_SLOP_PX) return;
    const rect = renderer.domElement.getBoundingClientRect();
    const pointer = new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(group.children.filter((child) => child.isMesh), false)[0];
    onpick(hit ? hit.object.userData.tile : null, event.shiftKey || event.ctrlKey || event.metaKey);
  }
  renderer.domElement.addEventListener('pointerdown', onpointerdown);
  renderer.domElement.addEventListener('pointerup', onpointerup);
  let fitted = false;
  let bounds = new THREE.Box3();

  function geometryFor(id, block) {
    let geometry = geometries.get(id);
    if (geometry) return geometry;
    geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(block.triangles, 3));
    // Centred on what it stands on (see footprintCenter), standing on z = 0.
    geometry.translate(-block.center[0], -block.center[1], -block.box.min[2]);
    geometry.computeVertexNormals();
    geometries.set(id, geometry);
    return geometry;
  }

  function materialFor(color, opacity = 1) {
    const key = `${color}/${opacity}`;
    let material = materials.get(key);
    if (!material) {
      material = new THREE.MeshStandardMaterial({ color, roughness: 0.85, transparent: opacity < 1, opacity, depthWrite: opacity === 1 });
      materials.set(key, material);
    }
    return material;
  }

  function update(placed, heights, blocks, { colorFor = () => null, hideAbove = null, hidden = null, selected = [], highlight = null, loading = false } = {}) {
    for (const child of group.children) if (child.isLineSegments) child.geometry.dispose(); // selection outlines
    group.clear();
    const chosen = new Set(selected.map((tile) => `${tile.level}/${tile.position}`));
    placed.forEach((item, i) => {
      if (hideAbove !== null && item.level > hideAbove) return;
      if (hidden?.has(item.level)) return;
      const centerX = (item.x + item.width / 2) * CELL_MM;
      const centerY = -(item.y + item.height / 2) * CELL_MM;
      let mesh;
      const block = item.version && blocks.get(item.version.id);
      if (block) {
        const color = colorFor(item.version) ?? DEFAULT_COLOR;
        const material = !highlight ? materialFor(color) : item.version.id === highlight ? highlightMaterial : materialFor(color, FADED_OPACITY);
        mesh = new THREE.Mesh(geometryFor(item.version.id, block), material);
      } else if (!item.version) {
        mesh = new THREE.Mesh(missingGeometry, materialFor(MISSING_COLOR, 0.8));
        mesh.position.z = 4;
      } else {
        return; // still loading
      }
      mesh.position.x = centerX;
      mesh.position.y = centerY;
      mesh.position.z += heights[i];
      mesh.rotation.z = (-drawnTurns(item.tile.orientation, item.version) * Math.PI) / 2;
      mesh.userData.tile = { level: item.level, position: item.position };
      if (chosen.has(`${item.level}/${item.position}`)) {
        mesh.material = selectedMaterial;
        group.add(new THREE.BoxHelper(mesh, SELECTED_COLOR));
      }
      group.add(mesh);
    });
    bounds = new THREE.Box3().setFromObject(group);
    if (!fitted && !bounds.isEmpty()) {
      fit();
      fitted = !loading; // blocks still to come make the layout larger
    }
  }

  // Shows the whole layout (see fitCamera).
  function fit() {
    if (bounds.isEmpty()) return;
    controls.target.copy(fitCamera(camera, bounds));
    fitClipping();
  }

  // Keeps the whole layout between the near and far clipping planes however far
  // the camera is zoomed out or the layout grows. Set once at the first fit, the
  // far plane cut away everything past 20 times the size of the first block.
  const clipCenter = new THREE.Vector3();
  function fitClipping() {
    const radius = bounds.isEmpty() ? CELL_MM : bounds.getSize(clipCenter).length() / 2;
    const center = bounds.isEmpty() ? controls.target : bounds.getCenter(clipCenter);
    const distance = camera.position.distanceTo(center);
    const far = distance + radius * 2 + CELL_MM * 10;
    const near = Math.max(0.5, Math.min(distance - radius, far / 2000), far / 20000);
    if (Math.abs(far - camera.far) > far * 0.05 || Math.abs(near - camera.near) > near * 0.05) {
      camera.far = far;
      camera.near = near;
      camera.updateProjectionMatrix();
    }
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = element;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(element);
  resize();

  let frame = requestAnimationFrame(function draw() {
    controls.update();
    fitClipping();
    renderer.render(scene, camera);
    frame = requestAnimationFrame(draw);
  });

  function destroy() {
    cancelAnimationFrame(frame);
    observer.disconnect();
    renderer.domElement.removeEventListener('pointerdown', onpointerdown);
    renderer.domElement.removeEventListener('pointerup', onpointerup);
    selectedMaterial.dispose();
    highlightMaterial.dispose();
    controls.dispose();
    for (const geometry of geometries.values()) geometry.dispose();
    for (const material of materials.values()) material.dispose();
    missingGeometry.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  }

  return { update, fit, fitNext: () => (fitted = false), destroy };
}
