import { AmbientLight, Color, DirectionalLight, PerspectiveCamera, Scene, Vector2, Vector4 } from 'three';

/** A still of the playable model, using the existing WebGL context. */
export class AircraftPreview {
  #scene = new Scene();
  #camera = new PerspectiveCamera(34, 1, 0.1, 120);
  #size = new Vector2();
  #viewport = new Vector4();

  constructor() {
    this.#scene.background = new Color('#172530');
    const key = new DirectionalLight('#e2f3ff', 3);
    key.position.set(4, 9, -6);
    const rim = new DirectionalLight('#d8fd71', 1.25);
    rim.position.set(-6, 2, 5);
    this.#scene.add(new AmbientLight('#b9d7f1', 1.4), key, rim);
  }

  draw(renderer, player, canvas, environment) {
    const size = renderer.getSize(this.#size);
    const width = Math.floor(Math.min(size.x, size.y * 1.7, 600));
    const height = Math.floor(width / 1.7);
    if (height < 1) return;

    const context = canvas.getContext('2d');
    const scale = renderer.getPixelRatio();
    const model = player.object3D;
    const parent = model.parent;
    this.#scene.environment = environment;
    this.#scene.add(model);
    model.position.set(0, 0, 0);
    model.quaternion.identity();

    const length = player.aircraft.shape.length;
    this.#camera.aspect = width / height;
    this.#camera.position.set(length * 0.95, length * 0.62, length * -0.94);
    this.#camera.lookAt(0, 0, 0);
    this.#camera.updateProjectionMatrix();
    renderer.getViewport(this.#viewport);
    try {
      renderer.setViewport(0, 0, width, height);
      renderer.render(this.#scene, this.#camera);
      canvas.width = Math.floor(width * scale);
      canvas.height = Math.floor(height * scale);
      context.drawImage(
        renderer.domElement, 0, renderer.domElement.height - canvas.height,
        canvas.width, canvas.height, 0, 0, canvas.width, canvas.height,
      );
    } finally {
      renderer.setViewport(this.#viewport);
      this.#scene.remove(model);
      parent?.add(model);
      model.position.copy(player.renderPosition);
      model.quaternion.copy(player.renderQuaternion);
    }
  }
}
