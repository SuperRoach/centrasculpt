import { Euler, MathUtils, Matrix4, type PerspectiveCamera, Quaternion, Vector3 } from "three";
import { type CameraTracking, cameraTransform } from "./camera-perspective";
import { followPatch } from "./camera-presentation";

const toCamera = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
const zAxis = new Vector3(0, 0, 1);
export function sensorOrientation(alpha: number, beta: number, gamma: number, screenAngle: number) {
  return new Quaternion()
    .setFromEuler(
      new Euler(
        MathUtils.degToRad(beta),
        MathUtils.degToRad(alpha),
        -MathUtils.degToRad(gamma),
        "YXZ",
      ),
    )
    .multiply(toCamera)
    .multiply(new Quaternion().setFromAxisAngle(zAxis, -MathUtils.degToRad(screenAngle)));
}

// Each observed frame replaces the sensor baseline. Never integrate drift
// through tracking loss, or use orientation alone to infer a translation.
export class CameraPoseDriver {
  private sensor?: Quaternion;
  private sensorTime = -Infinity;
  private baseline?: Quaternion;
  private visual = new Quaternion();
  private request = 0;
  private timer?: number;
  gyro: "Off" | "Waiting" | "On" | "Retry" = "Off";
  constructor(
    private camera: PerspectiveCamera,
    private changed: () => void,
  ) {}
  private orientation = (event: DeviceOrientationEvent) => {
    const { alpha, beta, gamma } = event;
    if (
      alpha == null ||
      beta == null ||
      gamma == null ||
      ![alpha, beta, gamma].every(Number.isFinite)
    )
      return;
    this.sensor = sensorOrientation(alpha, beta, gamma, window.screen.orientation?.angle ?? 0);
    this.sensorTime = performance.now();
    if (this.gyro === "Waiting") {
      clearTimeout(this.timer);
      this.gyro = "On";
      this.changed();
    }
  };
  async toggleGyro() {
    if (this.gyro === "Waiting" || this.gyro === "On") return this.stopGyro();
    const id = ++this.request;
    this.gyro = "Waiting";
    try {
      const sensor = window.DeviceOrientationEvent as typeof DeviceOrientationEvent & {
        requestPermission?: () => Promise<string>;
      };
      if (!sensor || (sensor.requestPermission && (await sensor.requestPermission()) !== "granted"))
        throw Error();
      if (this.request !== id) return;
      window.addEventListener("deviceorientation", this.orientation);
      this.timer = window.setTimeout(() => this.stopGyro(true), 3000);
    } catch {
      if (this.request === id) this.stopGyro(true);
    }
  }
  stopGyro(failed = false) {
    this.request++;
    clearTimeout(this.timer);
    window.removeEventListener("deviceorientation", this.orientation);
    this.gyro = failed ? "Retry" : "Off";
    this.sensor = this.baseline = undefined;
    this.camera.quaternion.copy(this.visual);
    this.changed();
  }
  reset() {
    this.baseline = undefined;
    this.sensor = undefined;
    this.visual.identity();
    this.camera.quaternion.identity();
    this.camera.position.set(0, 0, 0);
    followPatch(this.camera, null, 0, 0);
  }
  observe(pose: CameraTracking, width: number, height: number, blend: number, now: number) {
    const camera = this.camera;
    const transform = cameraTransform(pose.homography, width, height, camera.fov);
    if (transform) {
      const position = new Vector3(),
        rotation = new Quaternion();
      new Matrix4().fromArray(transform).decompose(position, rotation, new Vector3());
      camera.position.lerp(position, blend);
      camera.quaternion.copy(this.visual.slerp(rotation, blend));
      camera.zoom = 1;
      camera.updateProjectionMatrix();
    } else {
      this.reset();
      followPatch(camera, pose, width, height);
      this.visual.copy(camera.quaternion);
    }
    this.baseline = now - this.sensorTime < 150 ? this.sensor : undefined;
  }
  predict(now: number, age: number) {
    this.camera.quaternion.copy(this.visual);
    if (!this.sensor || !this.baseline || age > 130 || now - this.sensorTime > 130) return;
    const delta = this.baseline.clone().invert().multiply(this.sensor);
    if (delta.angleTo(new Quaternion()) < Math.PI / 16) this.camera.quaternion.multiply(delta);
  }
}
