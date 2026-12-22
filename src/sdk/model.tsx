import { useContext, useEffect, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { Vec3 } from "./types";
import { paint } from "./painting";
import { OverheadPower, useCafeStyle, type CafeStyle } from "./style";
import { useWorldClock } from "./worldClock";

const shapes = {
  box: () => new THREE.BoxGeometry(),
  cushion: () => new RoundedBoxGeometry(1, 1, 1, 1, 0.19),
  ball: () => new THREE.SphereGeometry(1, 8, 6),
  drum: () => new THREE.CylinderGeometry(1, 1, 1, 12),
  pot: () => new THREE.CylinderGeometry(1, 0.74, 1, 12),
  mug: () => new THREE.LatheGeometry(
    [[0, -0.18], [0.13, -0.18], [0.155, -0.155], [0.19, -0.045], [0.195, 0.15],
      [0.19, 0.161], [0.176, 0.161], [0.17, 0.15], [0.16, -0.035], [0.125, -0.14], [0, -0.14]]
      .map(([x, y]) => new THREE.Vector2(x, y)),
    14,
  ),
  drift: () => new THREE.SphereGeometry(1, 7, 5),
  bough: () => {
    const segments = 10;
    const geometry = new THREE.ConeGeometry(1, 1, segments, 1, true);
    const rim = geometry.attributes.position;
    for (let i = segments + 1; i < rim.count; i += 2) rim.setY(i, -0.39);
    geometry.computeVertexNormals();
    return geometry;
  },
  cone: () => new THREE.CylinderGeometry(0.08, 1, 1, 12),
  ring: () => new THREE.TorusGeometry(1, 0.12, 5, 16),
  bulb: () => new THREE.SphereGeometry(1, 6, 4),
  flame: () => {
    const geometry = new THREE.SphereGeometry(1, 7, 6);
    const p = geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      const taper = 0.8 - y * 0.69;
      p.setX(i, p.getX(i) * taper + 0.29 * Math.sin(y * 4));
      p.setZ(i, p.getZ(i) * taper);
    }
    return geometry;
  },
  glow: () => new THREE.BoxGeometry(),
  haze: () => new THREE.PlaneGeometry(),
  steam: () => new THREE.PlaneGeometry(),
  shade: () => new THREE.PlaneGeometry(),
};
export type Shape = keyof typeof shapes;
type Part = { matrix: THREE.Matrix4; color: THREE.Color };

const sharedGeometries = new Map<Shape, THREE.BufferGeometry>();

/** Reuse immutable unit BufferGeometries across all Scenery instances. */
export function getSharedShapeGeometry(shape: Shape): THREE.BufferGeometry {
  let geometry = sharedGeometries.get(shape);
  if (!geometry) {
    geometry = shapes[shape]();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    sharedGeometries.set(shape, geometry);
  }
  return geometry;
}

function attachSharedShapeAttributes(geometry: THREE.BufferGeometry, shape: Shape) {
  const source = getSharedShapeGeometry(shape);
  geometry.index = source.index;
  for (const [name, attr] of Object.entries(source.attributes)) {
    geometry.setAttribute(name, attr);
  }
  if (source.boundingBox) geometry.boundingBox = source.boundingBox.clone();
  if (source.boundingSphere) geometry.boundingSphere = source.boundingSphere.clone();
}

/**
 * Create a lightweight BufferGeometry wrapper with its own geometry.id so each
 * InstancedMesh keeps a stable WebGL VAO while sharing the cached GPU
 * BufferAttribute buffers (position/normal/uv/index) from getSharedShapeGeometry.
 */
export function createSharedShapeGeometry(shape: Shape): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  attachSharedShapeAttributes(geometry, shape);
  return geometry;
}

export function disposeSharedShapeGeometry(geometry: THREE.BufferGeometry) {
  // Detach shared attributes before dispose so Three.js releases this batch's
  // VAO without deleting the cached vertex/index GPU buffers.
  geometry.index = null;
  geometry.attributes = {};
  geometry.dispose();
}

let sharedFalloffTexture: THREE.Texture | null = null;
function getSharedFalloffTexture(): THREE.Texture {
  if (!sharedFalloffTexture) {
    sharedFalloffTexture = falloff();
  }
  return sharedFalloffTexture;
}

export function falloff() {
  return paint(128, 128, (c) => {
    const light = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    light.addColorStop(0, "#fff");
    light.addColorStop(0.35, "#ffffff80");
    light.addColorStop(1, "#ffffff00");
    c.fillStyle = light;
    c.fillRect(0, 0, 128, 128);
  });
}

// Build in local furniture coordinates, then batch all copies of each shape
// together, including small details like pine needles and shelf contents.
export class Model {
  constructor(readonly style: CafeStyle) {}

  parts = new Map<Shape, Part[]>();
  private parent = new THREE.Matrix4();

  group(at: Vec3, angle: number, draw: () => void, scale = 1) {
    const previous = this.parent;
    const local = new THREE.Matrix4().makeRotationY(angle);
    local.setPosition(...at).scale(new THREE.Vector3(scale, scale, scale));
    this.parent = previous.clone().multiply(local);
    draw();
    this.parent = previous;
  }

  add(shape: Shape, color: string, at: Vec3, size: Vec3, rotation: Vec3 = [0, 0, 0]) {
    const matrix = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...rotation));
    matrix
      .setPosition(...at)
      .scale(new THREE.Vector3(...size))
      .premultiply(this.parent);
    if (!this.parts.has(shape)) this.parts.set(shape, []);
    this.parts.get(shape)!.push({ matrix, color: new THREE.Color(color) });
  }

  rod(color: string, from: Vec3, to: Vec3, radius: number) {
    const start = new THREE.Vector3(...from);
    const end = new THREE.Vector3(...to);
    const direction = end.clone().sub(start);
    const rotation = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      direction.clone().normalize(),
    );
    const { x, y, z } = new THREE.Euler().setFromQuaternion(rotation);
    this.add(
      "drum",
      color,
      start.lerp(end, 0.5).toArray(),
      [radius, direction.length(), radius],
      [x, y, z],
    );
  }

  shadow(x: number, z: number, width: number, depth: number, y = 0.012) {
    this.add("shade", "#301311", [x, y, z], [width, depth, 1], [-Math.PI / 2, 0, 0]);
  }

  lamp(at: Vec3, radius: number, glow = radius * 10) {
    this.add("bulb", "#fff7ce", at, [radius, radius, radius]);
    this.add("haze", "#ff9d36", at, [glow, glow, 1], [-0.395, 0, 0]);
  }
}

type SceneryBatch = {
  shape: Shape;
  batch: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshBasicMaterial | THREE.MeshLambertMaterial>;
  parts: Part[];
};

export function hasAnimatedScenery(
  shapesPresent: Iterable<Shape>,
  style: CafeStyle,
  overhead: boolean,
  outdoor: boolean,
) {
  if (overhead || outdoor) return true;
  for (const shape of shapesPresent) {
    if (shape === "steam" || shape === "flame" || (shape === "haze" && style === "holiday")) {
      return true;
    }
  }
  return false;
}

function SceneryAnimator({
  batches,
  style,
  overhead,
  outdoor,
}: {
  batches: SceneryBatch[];
  style: CafeStyle;
  overhead: boolean;
  outdoor: boolean;
}) {
  const world = useWorldClock();
  const power = useContext(OverheadPower);
  const transform = useMemo(() => new THREE.Matrix4(), []);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const { daylight, golden, dawn } = world.current;
    const daylightFill = daylight * (1 - 0.7 * (golden + dawn));
    for (const { shape, batch, parts } of batches) {
      if (outdoor && shape !== "steam") {
        if (shape === "haze") batch.material.opacity = 0.62 * (1 - daylightFill);
        else if (shape === "glow") batch.material.color.setRGB(1, 0.83 + 0.17 * daylightFill, 0.7 + 0.3 * daylightFill);
        else batch.material.color.setRGB(0.31 + 0.69 * daylight, 0.5 + 0.5 * daylight, 1);
        continue;
      }
      if (overhead) {
        const watts = power.current;
        // The filament loses its blue and green first, leaving amber
        // under the ribbing before the shade settles into cool glass.
        if (shape === "bulb") {
          const glass = 0.073 + 0.317 * daylightFill;
          batch.material.color.setRGB(
            glass + (1 - glass) * watts,
            glass + (1 - glass) * watts ** 2,
            2 * glass + (1 - 2 * glass) * watts ** 3,
          );
        }
        if (shape === "haze") batch.material.opacity = (0.52 - 0.32 * daylightFill) * watts;
        continue;
      }
      if (shape !== "steam" && shape !== "flame" && !(shape === "haze" && style === "holiday")) continue;
      parts.forEach(({ matrix }, i) => {
        if (shape === "steam") {
          const rise = (t * 0.56 + i * 0.37) % 1;
          const size = Math.sin(rise * Math.PI);
          transform.makeScale(size, size, 1);
          transform.setPosition(0.28 * Math.sin(7 * rise + t), rise * 1.6, 0);
        } else if (shape === "flame") {
          const flicker = 0.16 * Math.sin(i * 4 + t * 5) + 0.07 * Math.sin(i + t * 8);
          transform.makeScale(1, 1 + flicker, 1);
          transform.setPosition(flicker, flicker, 0);
        } else {
          const size = 1 + 0.32 * Math.sin(i * 43 + t * 2.7);
          transform.makeScale(size, size, 1);
        }
        batch.setMatrixAt(i, transform.premultiply(matrix));
      });
      batch.instanceMatrix.needsUpdate = true;
    }
  });

  return null;
}

export function Scenery({ build, shadows = true, overhead = false, outdoor = false }: {
  build: (model: Model) => void;
  shadows?: boolean;
  overhead?: boolean;
  outdoor?: boolean;
}) {
  const style = useCafeStyle();
  const batches = useMemo<SceneryBatch[]>(() => {
    const model = new Model(style);
    build(model);
    let fade: THREE.Texture | null = null;
    return Array.from(model.parts, ([shape, parts]) => {
      const lit = shape === "bulb" || shape === "glow" || shape === "flame";
      const overlay = shape === "haze" || shape === "shade" || shape === "steam";
      if (overlay && !fade) fade = getSharedFalloffTexture();
      const material = overlay
        ? new THREE.MeshBasicMaterial({
            map: fade,
            transparent: true,
            depthWrite: false,
            opacity: shape === "shade" ? 0.84 : 0.52,
            blending: shape === "haze" ? THREE.AdditiveBlending : THREE.NormalBlending,
          })
        : lit
          ? new THREE.MeshBasicMaterial()
          : new THREE.MeshLambertMaterial();
      const batch = new THREE.InstancedMesh(createSharedShapeGeometry(shape), material, parts.length);
      if (overhead) batch.name = "pendant-" + shape;
      // Let pointer hits pass through shadows and light halos to the props below.
      if (overlay) batch.raycast = () => {};
      batch.castShadow = batch.receiveShadow = shadows && !overlay && !lit;
      parts.forEach(({ matrix, color }, index) => {
        batch.setMatrixAt(index, matrix);
        batch.setColorAt(index, color);
      });
      return { shape, batch, parts };
    });
  }, [build, shadows, style, overhead]);

  const animated = useMemo(
    () => hasAnimatedScenery(batches.map((b) => b.shape), style, overhead, outdoor),
    [batches, style, overhead, outdoor],
  );

  useEffect(() => {
    // Re-attach shared attributes if React Strict Mode replayed cleanup on the same memoized batches.
    batches.forEach(({ shape, batch }) => {
      if (!batch.geometry.getAttribute("position")) {
        attachSharedShapeAttributes(batch.geometry, shape);
      }
    });
    return () =>
      batches.forEach(({ batch }) => {
        disposeSharedShapeGeometry(batch.geometry);
        batch.material.dispose();
        batch.dispose();
      });
  }, [batches]);

  return (
    <>
      {animated && <SceneryAnimator batches={batches} style={style} overhead={overhead} outdoor={outdoor} />}
      {batches.map(({ batch }) => (
        <primitive key={batch.uuid} object={batch} />
      ))}
    </>
  );
}
