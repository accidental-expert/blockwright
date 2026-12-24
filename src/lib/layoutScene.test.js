import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { fitCamera } from './layoutScene.js';

// Every corner of the box on screen, as [x, y] from -1 to 1.
function corners(size, aspect) {
  const camera = new THREE.PerspectiveCamera(40, aspect, 1, 100000);
  camera.up.set(0, 0, 1);
  const box = new THREE.Box3(new THREE.Vector3(70, -size[1], 0), new THREE.Vector3(70 + size[0], 0, size[2]));
  camera.lookAt(fitCamera(camera, box));
  camera.updateMatrixWorld();
  return [0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
    const at = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(camera);
    return [at.x, at.y];
  });
}

describe('fitCamera', () => {
  it('shows the whole layout, nearly filling the view, whatever the shape of either', () => {
    for (const size of [[420, 420, 200], [3500, 350, 60], [350, 3500, 60], [35, 35, 50], [700, 700, 1500]]) {
      for (const aspect of [0.3, 0.7, 1, 2.5]) {
        const reach = Math.max(...corners(size, aspect).flat().map(Math.abs));
        expect(reach).toBeLessThan(1);
        expect(reach).toBeGreaterThan(0.85);
      }
    }
  });
});
