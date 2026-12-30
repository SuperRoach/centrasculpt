import {
  type Matrix4,
  Mesh,
  type MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  type Raycaster,
  Vector3,
} from "three";
import type { XRControllerState } from "./xr-input";
import { MENU_SIZE, type MenuButton, WHEEL } from "./xr-menu-model";
import { resolveSupportGuideProfile } from "./xr-support-guide-profiles";

export const XR_PALETTE_METRES_PER_UNIT = 0.00018;
const panelUnit = 0.72 / MENU_SIZE;
const captionHeight = 148;
const captionUnit = 0.00032;
const rowTop = WHEEL.y + WHEEL.outer + 9;
const extent = WHEEL.outer + 6;

// Split the existing texture into independent surfaces. Retain its original UVs
// so drawing, hover animation, model.hit() and the canvas preview agree.
function crop(x: number, y: number, width: number, height: number, unit: number) {
  const geometry = new PlaneGeometry(width * unit, height * unit);
  const uv = geometry.getAttribute("uv");
  for (let i = 0; i < uv.count; i++)
    uv.setXY(
      i,
      (x + width * uv.getX(i)) / MENU_SIZE,
      1 - (y + height * (1 - uv.getY(i))) / MENU_SIZE,
    );
  return geometry;
}

type Surface = Mesh<PlaneGeometry, MeshBasicMaterial>;

export class XRPaletteLayout {
  readonly ring: Surface;
  readonly caption: Surface;
  private readonly panel: PlaneGeometry;
  private readonly strip = crop(0, rowTop, MENU_SIZE, MENU_SIZE - rowTop, panelUnit).translate(
    0,
    (-rowTop * panelUnit) / 2,
    0,
  );
  private readonly rotation = new Quaternion();
  private readonly axis = new Vector3();

  constructor(private readonly mesh: Surface) {
    this.panel = mesh.geometry;
    this.ring = new Mesh(
      crop(WHEEL.x - extent, WHEEL.y - extent, extent * 2, extent * 2, XR_PALETTE_METRES_PER_UNIT),
      mesh.material,
    );
    this.ring.name = "Support hand tool palette";
    this.ring.renderOrder = mesh.renderOrder + 0.25;
    this.caption = new Mesh(crop(0, 0, MENU_SIZE, captionHeight, panelUnit), mesh.material);
    this.caption.name = "Palette selection label";
    this.caption.renderOrder = mesh.renderOrder + 0.5;
    this.caption.raycast = () => {};
    mesh.add(this.ring, this.caption);
    this.reset();
  }

  reset() {
    this.mesh.geometry = this.panel;
    this.ring.visible = this.caption.visible = false;
  }

  place(support: XRControllerState, pose: Matrix4 | undefined) {
    this.mesh.geometry = this.strip;
    this.ring.visible = false;
    if (
      !support.connected ||
      support.role !== "support" ||
      !support.tracked ||
      !support.gripTracked ||
      !pose ||
      !pose.elements.every(Number.isFinite) ||
      Math.abs(pose.determinant()) <= 1e-10
    )
      return;

    const profile = resolveSupportGuideProfile(support.source);
    const hand = profile.hands[support.handedness === "right" ? "right" : "left"];
    // The grip is in world space. Undo the fixed row's transform, retaining
    // the UI scale on the ring but never scaling its offset from the grip.
    this.mesh.worldToLocal(this.ring.position.fromArray(hand.offset).applyMatrix4(pose));
    this.mesh
      .getWorldQuaternion(this.ring.quaternion)
      .invert()
      .multiply(this.rotation.setFromRotationMatrix(pose))
      .multiply(
        this.rotation.setFromAxisAngle(
          this.axis.fromArray(hand.rotationAxis),
          hand.rotationRadians,
        ),
      );
    this.ring.scale.setScalar(profile.scale);
    this.ring.visible = true;
    this.ring.updateWorldMatrix(false, false);
  }

  label(target: MenuButton | undefined, head: Quaternion, practice: boolean) {
    if (this.mesh.geometry !== this.strip) return;
    const { caption, ring } = this;
    const onRing = practice || target?.sector !== undefined;
    caption.visible = !onRing || ring.visible;
    if (onRing) {
      // Billboard above the projected ring, independent of roll and wrist tilt.
      caption.scale.setScalar(captionUnit / panelUnit);
      caption.position.copy(ring.position);
      caption.quaternion.copy(this.mesh.quaternion).invert().multiply(head);
      const top = WHEEL.outer * XR_PALETTE_METRES_PER_UNIT * ring.scale.x;
      caption.translateY(top + (captionHeight * captionUnit) / 2 + 0.004);
    } else {
      caption.scale.setScalar(1);
      caption.quaternion.identity();
      caption.position.set(0, (MENU_SIZE / 2 - rowTop + captionHeight / 2) * panelUnit, 0);
    }
  }

  hit(ray: Raycaster) {
    if (this.ring.visible) {
      const ringHit = ray.intersectObject(this.ring, false)[0];
      if (ringHit?.uv) {
        const r = Math.hypot(
          ringHit.uv.x * MENU_SIZE - WHEEL.x,
          (1 - ringHit.uv.y) * MENU_SIZE - WHEEL.y,
        );
        // A visible wedge wins over a shortcut behind it. Its transparent
        // corners and centre never capture the pointer.
        if (r >= WHEEL.inner && r <= WHEEL.outer) return ringHit;
      }
    }
    return ray.intersectObject(this.mesh, false)[0];
  }

  dispose() {
    this.reset();
    this.strip.dispose();
    this.ring.geometry.dispose();
    this.caption.geometry.dispose();
  }
}
