import { BoxGeometry, ConeGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial } from 'three';
import { mergeStaticParts } from '../assets/mergeStaticParts.js';

export const ATTACK_DRONE = Object.freeze({ id: 'drone', name: 'Attack drone' });

/** Compact, twin-pod silhouette, shared by all runner drone slots. */
export function buildRunnerDrone() {
  const body = new MeshStandardMaterial({ color: '#474056', roughness: 0.55, metalness: 0.36 });
  const red = new MeshStandardMaterial({ color: '#db536d', emissive: '#9c2641', emissiveIntensity: 0.82 });
  const parts = new Group();
  parts.add(new Mesh(new ConeGeometry(2, 7, 4).rotateX(-Math.PI / 2), body));
  parts.add(new Mesh(new BoxGeometry(11, 0.6, 1.6), body));
  for (const x of [-4.2, 4.2]) {
    parts.add(new Mesh(new CylinderGeometry(1.4, 1.8, 4.6, 6).rotateX(-Math.PI / 2).translate(x, 0, 0), body));
    parts.add(new Mesh(new CylinderGeometry(1.4, 1.5, 0.36, 6).rotateX(-Math.PI / 2).translate(x, 0, -2.34), red));
  }
  return { model: mergeStaticParts(parts), materials: [body, red] };
}
