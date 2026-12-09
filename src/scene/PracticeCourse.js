import { BoxGeometry, Color, Group, InstancedMesh, Matrix4, MeshBasicMaterial } from 'three';
import { RUNNER } from '../aircraft/RunnerController.js';
import { FLIGHT } from '../game/config.js';

const ROWS = 23;
const SPACING = 32;
const MARKING = new Color('#a8e1ee');
const THREAT = new Color('#ff5372');

/** Ground reference for the steering course. Markings have no collision or rewards. */
export class PracticeCourse {
  group = new Group();
  #geometry = new BoxGeometry(1.1, 0.2, 10);
  #material = new MeshBasicMaterial();
  #mesh = new InstancedMesh(this.#geometry, this.#material, ROWS * 3);
  #matrix = new Matrix4();
  #firstRow = -1;
  #origin = 0;
  #dangerLanes = 0;

  constructor() {
    this.group.visible = false;
    this.group.add(this.#mesh);
    this.#mesh.frustumCulled = false;
  }

  update(distance, origin = 0, dangerLanes = 0) {
    const firstRow = Math.max(0, Math.floor((distance - 100) / SPACING));
    if (firstRow === this.#firstRow && origin === this.#origin && dangerLanes === this.#dangerLanes) return;
    this.#firstRow = firstRow;
    this.#origin = origin;
    this.#dangerLanes = dangerLanes;
    for (let row = 0; row < ROWS; row += 1) {
      for (let lane = -1; lane <= 1; lane += 1) {
        const mark = (firstRow + row) * SPACING;
        const index = row * 3 + lane + 1;
        this.#matrix.makeTranslation(lane * RUNNER.laneSpacing, FLIGHT.startAltitude - 20, origin - mark);
        this.#mesh.setMatrixAt(index, this.#matrix);
        const marked = (dangerLanes & (1 << (lane + 1))) !== 0 && mark > distance - 15 && mark < distance + 192;
        this.#mesh.setColorAt(index, marked ? THREAT : MARKING);
      }
    }
    this.#mesh.instanceMatrix.needsUpdate = true;
    this.#mesh.instanceColor.needsUpdate = true;
  }

  dispose() {
    this.#mesh.dispose();
    this.#geometry.dispose();
    this.#material.dispose();
  }
}
