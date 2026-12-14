// The 3D view of the kitbash page, drawn with three.js. Z is up, -Y is the front.
//
// Returns { setBase(triangles), update(parts, selected), fit(), destroy() }.
//   parts: [{ shape, turn, x, y, z, warn }] where shape is the part's triangle soup from
//          partShape (centred, standing on z = 0); the same shape object keeps its geometry.
//   selected: the index of the selected part, or null.
// onpick(index | null) runs for a click on a part or on empty space.
// ondrag(index, x, y) runs while a part is dragged across the base; ondragend(index) after.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const BASE_COLOR = 0x8a7d6a;
const PART_COLOR = 0xc4a066;
const SELECTED_COLOR = 0xe8a33d;
const WARN_COLOR = 0xc0392b;
const CLICK_SLOP_PX = 5;

export function createKitbashScene(element, { onpick = () => {}, ondrag = () => {}, ondragend = () => {} } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.localClippingEnabled = true; // a catalog block's plug is cut off (trimBelow)
  element.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3428, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(-0.6, -1, 1.4);
  scene.add(sun);

  const camera = new THREE.PerspectiveCamera(35, 1, 0.5, 5000);
  camera.up.set(0, 0, 1);
  camera.position.set(80, -120, 110);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.target.set(0, 0, 15);

  const baseMaterial = new THREE.MeshStandardMaterial({ color: BASE_COLOR, roughness: 0.9 });
  const partMaterial = new THREE.MeshStandardMaterial({ color: PART_COLOR, roughness: 0.8 });
  const selectedMaterial = new THREE.MeshStandardMaterial({ color: SELECTED_COLOR, emissive: SELECTED_COLOR, emissiveIntensity: 0.25, roughness: 0.7 });
  const warnMaterial = new THREE.MeshStandardMaterial({ color: WARN_COLOR, emissive: WARN_COLOR, emissiveIntensity: 0.2, roughness: 0.7 });

  let baseMesh = null;
  const partGroup = new THREE.Group();
  scene.add(partGroup);
  const geometries = new WeakMap(); // shape -> BufferGeometry
  const live = new Set(); // geometries in use, to dispose of the rest

  // A small arrow on the floor at the front edge.
  const front = new THREE.Mesh(
    new THREE.ConeGeometry(3, 6, 3).rotateZ(Math.PI),
    new THREE.MeshBasicMaterial({ color: 0xe8a33d })
  );
  scene.add(front);

  function geometryFor(shape) {
    let geometry = geometries.get(shape);
    if (!geometry) {
      geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(shape, 3));
      geometry.computeVertexNormals();
      geometry.computeBoundingSphere();
      geometries.set(shape, geometry);
    }
    return geometry;
  }

  function setBase(triangles) {
    if (baseMesh) {
      scene.remove(baseMesh);
      baseMesh.geometry.dispose();
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(triangles, 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    baseMesh = new THREE.Mesh(geometry, baseMaterial);
    scene.add(baseMesh);
    front.position.set(0, geometry.boundingBox.min.y - 6, 1.5);
  }

  // The material with everything below `z` cut away, one per material and height.
  const trimmedMaterials = new Map();
  function trimmed(material, z) {
    const key = `${material.uuid}/${z}`;
    let out = trimmedMaterials.get(key);
    if (!out) {
      out = material.clone();
      out.clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, 0, 1), -z)];
      out.side = THREE.DoubleSide;
      trimmedMaterials.set(key, out);
    }
    return out;
  }

  function update(parts, selected) {
    const used = new Set();
    partGroup.clear();
    parts.forEach((part, index) => {
      const geometry = geometryFor(part.shape);
      used.add(geometry);
      const material = index === selected ? selectedMaterial : part.warn ? warnMaterial : partMaterial;
      const mesh = new THREE.Mesh(geometry, part.trimBelow != null ? trimmed(material, part.trimBelow) : material);
      mesh.position.set(part.x, part.y, part.z);
      mesh.rotation.z = (part.turn * Math.PI) / 180;
      mesh.userData.index = index;
      partGroup.add(mesh);
    });
    for (const geometry of live) if (!used.has(geometry)) geometry.dispose();
    live.clear();
    for (const geometry of used) live.add(geometry);
  }

  // Looks at the base and everything on it from the front right and above.
  function fit() {
    const box = new THREE.Box3();
    if (baseMesh) box.expandByObject(baseMesh);
    box.expandByObject(partGroup);
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const size = Math.max(40, box.getSize(new THREE.Vector3()).length());
    controls.target.copy(center);
    camera.position.set(center.x + size * 0.8, center.y - size * 1.3, center.z + size * 1.0);
    controls.update();
  }

  // Clicks pick parts; a drag that starts on a part moves it across the base.
  const raycaster = new THREE.Raycaster();
  let pressed = null;
  let drag = null; // { index, plane, offset }

  function rayAt(event) {
    const rect = renderer.domElement.getBoundingClientRect();
    raycaster.setFromCamera(new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1), camera);
  }

  function onpointerdown(event) {
    if (event.button !== 0) return;
    pressed = { x: event.clientX, y: event.clientY };
    rayAt(event);
    // A part's cut-off plug is not drawn, so a click there is not on the part.
    const hit = raycaster.intersectObjects(partGroup.children, false).find((h) => {
      const trim = h.object.material.clippingPlanes?.[0];
      return !trim || trim.distanceToPoint(h.point) >= 0;
    });
    if (!hit) return;
    const mesh = hit.object;
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -hit.point.z);
    drag = { index: mesh.userData.index, plane, offset: new THREE.Vector3(mesh.position.x - hit.point.x, mesh.position.y - hit.point.y, 0), moved: false };
    controls.enabled = false;
    renderer.domElement.setPointerCapture(event.pointerId);
    onpick(drag.index);
  }

  function onpointermove(event) {
    if (!drag || !pressed) return;
    if (!drag.moved && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) <= CLICK_SLOP_PX) return;
    drag.moved = true;
    rayAt(event);
    const point = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(drag.plane, point)) return;
    ondrag(drag.index, Math.round((point.x + drag.offset.x) * 10) / 10, Math.round((point.y + drag.offset.y) * 10) / 10);
  }

  function onpointerup(event) {
    if (event.button !== 0) return;
    if (drag) {
      if (drag.moved) ondragend(drag.index);
      drag = null;
      controls.enabled = true;
    } else if (pressed && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) <= CLICK_SLOP_PX) {
      onpick(null);
    }
    pressed = null;
  }

  renderer.domElement.addEventListener('pointerdown', onpointerdown);
  renderer.domElement.addEventListener('pointermove', onpointermove);
  renderer.domElement.addEventListener('pointerup', onpointerup);

  const resize = () => {
    const { clientWidth: w, clientHeight: h } = element;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(element);
  resize();

  let frame = 0;
  const draw = () => {
    frame = requestAnimationFrame(draw);
    controls.update();
    renderer.render(scene, camera);
  };
  draw();

  return {
    setBase,
    update,
    fit,
    destroy() {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      controls.dispose();
      baseMesh?.geometry.dispose();
      for (const geometry of live) geometry.dispose();
      for (const material of [baseMaterial, partMaterial, selectedMaterial, warnMaterial, ...trimmedMaterials.values()]) material.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    }
  };
}
