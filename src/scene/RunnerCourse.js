import {
  BoxGeometry, Color, Float32BufferAttribute, Group, IcosahedronGeometry, InstancedMesh, Matrix4,
  MeshBasicMaterial, MeshStandardMaterial,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { courseSegment, hitsCourseHazard, JET_CLEARANCE, SEGMENT_LENGTH } from '../run/courseLayout.js';

const MAX_VISIBLE_HAZARDS = 24;

function mergeParts(parts) {
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return merged;
}

function rockGeometry() {
  const box = new BoxGeometry(1, 1, 1, 7, 7, 5);
  const geometry = box.toNonIndexed();
  box.dispose();
  const points = geometry.attributes.position;
  const colours = [];
  const tone = new Color();
  for (let i = 0; i < points.count; i += 1) {
    const x = points.getX(i);
    const y = points.getY(i);
    const z = points.getZ(i);
    const ridges = Math.sin(x * 24 + y * 29 + z * 14);
    const crown = Math.max(0, (y + 0.5) ** 5);
    const taper = 1 - crown * 0.11;
    const peak = 0.065 + Math.sin(x * 15 + z * 12) * 0.13;
    points.setXYZ(i, x * taper, y + crown * peak + ridges * 0.026, z * taper + ridges * 0.055);
    const layer = Math.sin(y * 55 + x * 9 + z * 6 + ridges * 0.5);
    tone.set(layer < 0 ? '#a08b74' : '#6b7780').multiplyScalar(0.86 + ridges * 0.28);
    colours.push(tone.r, tone.g, tone.b);
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colours, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function addInstances(group, geometry, material) {
  const mesh = new InstancedMesh(geometry, material, MAX_VISIBLE_HAZARDS);
  mesh.frustumCulled = false;
  mesh.count = 0;
  group.add(mesh);
  return mesh;
}

/** Keeps only the neighbouring segments and reuses the same meshes for the whole run. */
export class RunnerCourse {
  group = new Group();
  #pickups;
  #segments = [];
  #current = -1;
  #origin = 0;
  #transform = new Matrix4();
  #meshes;
  #accent;

  constructor(pickups) {
    this.#pickups = pickups;
    this.group.name = 'runner-course';
    this.group.visible = false;
    this.#meshes = {
      cliff: addInstances(this.group, rockGeometry(), new MeshStandardMaterial({ vertexColors: true, roughness: 1 })),
      tower: addInstances(this.group, new BoxGeometry(1, 1, 1), new MeshStandardMaterial({ color: '#46515b', metalness: 0.45, roughness: 0.64 })),
      storm: addInstances(this.group, mergeParts([
        new IcosahedronGeometry(1, 1).scale(0.42, 0.41, 0.51).translate(-0.09, 0.01, 0),
        new IcosahedronGeometry(1, 1).scale(0.4, 0.43, 0.48).translate(0.09, -0.04, 0.04),
        new IcosahedronGeometry(1, 1).scale(0.32, 0.33, 0.46).translate(0, 0.15, -0.07),
      ]), new MeshStandardMaterial({ color: '#29314b', flatShading: true, roughness: 1 })),
    };
    this.#accent = {
      tower: addInstances(this.group, mergeParts([
        new BoxGeometry(1.02, 0.055, 1.02).translate(0, 0.46, 0),
        new BoxGeometry(1.02, 0.024, 1.02).translate(0, 0.25, 0),
      ]), new MeshBasicMaterial({ color: '#ff9354', toneMapped: false })),
      storm: addInstances(this.group, mergeParts([
        new BoxGeometry(0.11, 0.38, 0.015).rotateZ(-0.49).translate(0.035, 0.19, 0.57),
        new BoxGeometry(0.22, 0.066, 0.015).translate(0.022, 0, 0.57),
        new BoxGeometry(0.1, 0.38, 0.015).rotateZ(-0.48).translate(-0.01, -0.18, 0.57),
      ]), new MeshBasicMaterial({ color: '#a9d8ff', toneMapped: false })),
    };
  }

  reset() {
    this.#segments.length = 0;
    this.#current = -1;
    this.#origin = 0;
    this.update(0, 0);
  }

  update(distance, origin) {
    const current = Math.floor(distance / SEGMENT_LENGTH);
    if (current === this.#current && origin === this.#origin) return;
    this.#current = current;
    this.#origin = origin;

    const first = Math.max(0, current - 1);
    while (this.#segments.length && this.#segments[0].index < first) this.#segments.shift();
    const firstNew = (this.#segments.at(-1)?.index ?? current - 1) + 1;
    for (let index = firstNew; index <= current + 1; index += 1) {
      const segment = courseSegment(index);
      this.#pickups.placeCourseTrail(segment.coins, origin);
      this.#segments.push({ index, hazards: segment.hazards });
    }
    this.#draw();
  }

  nextGate(distance) {
    for (const segment of this.#segments) {
      const gate = segment.hazards.find((hazard) => hazard.distance + hazard.halfDepth + JET_CLEARANCE.z > distance);
      if (gate) return { kind: gate.kind, lane: gate.safeLane, distance: gate.distance - distance };
    }
    return null;
  }

  takeHit(player) {
    const travel = Math.abs(player.position.z - player.previousPosition.z);
    for (const segment of this.#segments) {
      for (const hazard of segment.hazards) {
        const reach = hazard.halfDepth + JET_CLEARANCE.z;
        if (hazard.hit || Math.abs(hazard.distance - player.distance) > reach + travel) continue;
        if (hitsCourseHazard(player.previousPosition, player.position, hazard, this.#origin)) {
          hazard.hit = true;
          return hazard.kind;
        }
      }
    }
    return null;
  }

  #draw() {
    const meshes = [...Object.values(this.#meshes), ...Object.values(this.#accent)];
    for (const mesh of meshes) mesh.count = 0;
    for (const segment of this.#segments) {
      for (const hazard of segment.hazards) {
        const { kind, minX, maxX, minY, maxY, distance, halfDepth } = hazard;
        this.#transform.makeScale(maxX - minX, maxY - minY, halfDepth * 2);
        this.#transform.setPosition((minX + maxX) / 2, (minY + maxY) / 2, this.#origin - distance);
        const main = this.#meshes[kind];
        main.setMatrixAt(main.count++, this.#transform);
        const accent = this.#accent[kind];
        if (accent) accent.setMatrixAt(accent.count++, this.#transform);
        // Rock and tower foundations reach the sea below the flight bands.
        if (kind !== 'storm') {
          this.#transform.makeScale((maxX - minX) * 1.12, minY + 12, halfDepth * 2.15);
          this.#transform.setPosition((minX + maxX) / 2, (minY + 12) / 2, this.#origin - distance);
          main.setMatrixAt(main.count++, this.#transform);
        }
      }
    }
    for (const mesh of meshes) mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    for (const mesh of [...Object.values(this.#meshes), ...Object.values(this.#accent)]) {
      mesh.dispose();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}
