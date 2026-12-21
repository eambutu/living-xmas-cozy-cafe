import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Vec3 } from "@/sdk/types";

// Paint the unit surface before shaping it, so markings follow the fur.
type Paint = string | ((x: number, y: number, z: number) => string);

export function heart() {
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.45);
  shape.bezierCurveTo(-1, 0.17, -0.33, 0.69, 0, 0.29);
  shape.bezierCurveTo(0.33, 0.69, 1, 0.17, 0, -0.45);
  shape.closePath();
  return shape;
}

export function star(points: number, waist: number) {
  const shape = new THREE.Shape();
  for (let i = 0; i < points * 2; i++) {
    const angle = i * Math.PI / points;
    const radius = i % 2 ? waist : 0.5;
    if (i === 0) shape.moveTo(0, radius);
    else shape.lineTo(Math.sin(angle) * radius, Math.cos(angle) * radius);
  }
  shape.closePath();
  return shape;
}

// Batch the little stitched details into one draw per moving part.
export class Shapes {
  private pieces: THREE.BufferGeometry[] = [];

  private add(shape: THREE.BufferGeometry, paint: Paint) {
    const positions = shape.getAttribute("position");
    const colors = new Float32Array(positions.count * 3);
    const color = new THREE.Color();
    if (typeof paint === "string") color.set(paint);
    for (let i = 0; i < positions.count; i++) {
      if (typeof paint === "function") {
        color.set(paint(positions.getX(i), positions.getY(i), positions.getZ(i)));
      }
      color.toArray(colors, i * 3);
    }
    shape.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    this.pieces.push(shape);
  }

  oval(paint: Paint, at: Vec3, radii: Vec3, roll = 0, yaw = 0) {
    const detail = typeof paint === "function" ? 40 : Math.max(...radii) > 0.25 ? 24 : 12;
    const shape = new THREE.SphereGeometry(1, detail, detail * 0.75);
    this.add(shape, paint);
    shape.scale(...radii).rotateZ(roll).rotateY(yaw).translate(...at);
  }

  snout(color: string, at: Vec3, radii: Vec3) {
    const shape = new THREE.SphereGeometry(1, 24, 16);
    this.add(shape, color);
    const pos = shape.getAttribute("position");
    const round = (v: number) => Math.sign(v) * Math.pow(Math.abs(v), 0.6);
    for (let i = 0; i < pos.count; i++) {
      pos.setXYZ(i, round(pos.getX(i)), round(pos.getY(i)), pos.getZ(i));
    }
    shape.computeVertexNormals();
    shape.scale(...radii).translate(...at);
  }

  bead(color: string, at: Vec3, radius: number) {
    this.oval(color, at, [radius, radius, radius]);
  }

  patch(color: string, outline: THREE.Shape, at: Vec3, size: number, yaw: number) {
    const shape = new THREE.ShapeGeometry(outline, 8);
    this.add(shape, color);
    shape.scale(size, size, size).rotateY(yaw).translate(...at);
  }

  // Rounded triangle, broad at the root with a soft point.
  ear(paint: Paint, at: Vec3, radii: Vec3, roll: number) {
    const shape = new THREE.SphereGeometry(1, 18, 16);
    this.add(shape, paint);
    const pos = shape.getAttribute("position");
    for (let i = 0; i < pos.count; i++) {
      pos.setX(i, pos.getX(i) * (1 - 0.64 * pos.getY(i)));
    }
    shape.computeVertexNormals();
    shape.scale(...radii).rotateZ(roll).translate(...at);
  }

  ring(color: string, at: Vec3, radius: number, width: number, pitch = 0, yaw = 0) {
    const shape = new THREE.TorusGeometry(radius, width, 8, 32);
    this.add(shape, color);
    shape.rotateX(pitch).rotateY(yaw).translate(...at);
  }

  curve(color: string, width: number, points: Vec3[]) {
    const path = new THREE.CatmullRomCurve3(points.map((point) => new THREE.Vector3(...point)));
    this.add(new THREE.TubeGeometry(path, 6 * points.length, width, 8), color);
    this.bead(color, points[0], width);
    this.bead(color, points[points.length - 1], width);
  }

  build() {
    return mergeGeometries(this.pieces);
  }
}
