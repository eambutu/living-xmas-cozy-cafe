import { useContext, useRef } from "react";
import { createPortal, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { Scenery, falloff, type Model } from "@/sdk/model";
import { paint, usePainting } from "@/sdk/painting";
import { OverheadPower } from "@/sdk/style";
import { propPresses } from "../features/presence/useLookAround";
import type { ActivityPose } from "./activityPose";

const brass = "#ecb458";
const ivory = "#fff2cf";
const ink = "#383445";
const sage = "#7da79e";
const penUp = new THREE.Vector3(0, 1, 0);

function keyboard(m: Model) {
  m.add("cushion", "#c9d6da", [0, 0.027, 0], [0.83, 0.054, 0.51]);
  m.add("box", "#879aa7", [0, 0.055, -0.154], [0.24, 0.005, 0.129]);
  m.add("box", ink, [0, 0.055, 0.228], [0.62, 0.04, 0.04]);
  for (let row = 0; row < 4; row++) {
    for (let col = -5; col <= 5; col++) {
      if (!row && Math.abs(col) < 2) continue;
      m.add("box", col === 5 && row === 1 ? brass : ink, [col * 0.067, 0.058, row * 0.064 - 0.033], [0.058, 0.008, 0.044]);
    }
  }
  m.add("box", ink, [0, 0.058, -0.033], [0.19, 0.008, 0.044]);
  m.add("glow", "#ffe394", [0.34, 0.028, -0.256], [0.045, 0.009, 0.005]);
}

function laptopLid(m: Model) {
  m.add("cushion", "#779594", [0, 0, 0], [0.83, 0.514, 0.043]);
  m.add("box", ink, [0, 0, -0.022], [0.798, 0.488, 0.009]);
  // A little brass mug inlay on the reverse.
  m.add("pot", brass, [0, 0, 0.021], [0.064, 0.09, 0.009]);
  m.add("ring", brass, [0.057, 0.006, 0.022], [0.031, 0.03, 0.045]);
  m.add("glow", ivory, [-0.015, 0.078, 0.023], [0.011, 0.045, 0.005]);
}

function phoneCase(m: Model) {
  m.add("cushion", "#b64230", [0, 0, 0], [0.267, 0.482, 0.052]);
  m.add("cushion", ink, [0, 0, -0.024], [0.255, 0.466, 0.013]);
  for (const x of [-0.077, -0.015]) {
    m.add("ball", brass, [x, 0.185, 0.026], [0.031, 0.031, 0.009]);
    m.add("ball", ink, [x, 0.185, 0.031], [0.022, 0.022, 0.008]);
  }
}

function desktop() {
  return paint(384, 216, (ctx) => {
    const sky = ctx.createLinearGradient(0, 0, 0, 216);
    sky.addColorStop(0, "#73bafa");
    sky.addColorStop(1, "#ffd490");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 384, 216);
    ctx.fillStyle = "#fff5bf";
    ctx.beginPath();
    ctx.arc(311, 65, 31, 0, 2 * Math.PI);
    ctx.fill();
    ctx.fillStyle = "#4a81a3";
    ctx.beginPath();
    ctx.moveTo(178, 216);
    for (const [x, y] of [[260, 126], [289, 145], [347, 104], [384, 142], [384, 216]]) ctx.lineTo(x, y);
    ctx.fill();
    ctx.fillStyle = "#fff5db";
    ctx.fillRect(31, 24, 206, 160);
    ctx.fillStyle = "#324067";
    ctx.fillRect(31, 24, 206, 26);
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = ["#fc927b", "#ffcf71", "#9bddcb"][i];
      ctx.fillRect(44 + 16 * i, 33, 9, 9);
    }
    [96, 144, 122, 136, 73].forEach((width, i) => {
      ctx.fillStyle = i ? "#6696a3" : "#d66b58";
      ctx.fillRect(54, 67 + i * 21, width, 9);
    });
  });
}

function feed() {
  const texture = paint(128, 256, (ctx) => {
    ctx.fillStyle = "#ffffe2";
    ctx.fillRect(0, 0, 128, 256);
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = ["#9ccfed", "#ffb370", "#95d9b8"][i];
      ctx.fillRect(10, 85 * i + 6, 108, 47);
      ctx.fillStyle = "#5f6f97";
      ctx.fillRect(10, 85 * i + 58, 83, 7);
      ctx.fillRect(10, 85 * i + 69, 52, 6);
    }
  });
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

function Screen({ pose, shadows = true }: { pose: ActivityPose; shadows?: boolean }) {
  const phone = pose.activity === "phone";
  const image = usePainting(phone ? feed : desktop);
  const halo = usePainting(falloff);
  const light = useRef<THREE.SpriteMaterial>(null);
  const power = useContext(OverheadPower);
  useFrame(() => {
    if (phone) image.offset.y = -pose.scroll;
    if (light.current) light.current.opacity = 0.27 + 0.29 * (1 - power.current);
  });
  return (
    <>
      <Scenery build={phone ? phoneCase : laptopLid} shadows={shadows} />
      <mesh position-z={phone ? -0.032 : -0.028} rotation-y={Math.PI} name="screen">
        <planeGeometry args={phone ? [0.229, 0.416] : [0.757, 0.441]} />
        <meshBasicMaterial map={image} />
      </mesh>
      <sprite position-z={-0.12} scale={phone ? [0.84, 0.94, 1] : [1.46, 1.14, 1]} raycast={() => null}>
        <spriteMaterial ref={light} map={halo} color="#a7e6ff" blending={THREE.AdditiveBlending} transparent depthWrite={false} />
      </sprite>
    </>
  );
}

function pages(m: Model, journal: boolean) {
  const cover = journal ? sage : "#a02829";
  for (const side of [-1, 1]) {
    m.add("cushion", cover, [0.182 * side, 0.021, 0], [0.379, 0.042, 0.492]);
    m.add("box", "#edc181", [0.172 * side, 0.063, 0], [0.335, 0.059, 0.451]);
    m.add("box", ivory, [0.174 * side, 0.094, 0], [0.333, 0.012, 0.45]);
    for (let row = 0; row < 7; row++) {
      const width = row % 3 === 0 && !journal ? 0.18 : 0.244;
      m.add("box", journal ? "#c69872" : "#8a6146", [0.17 * side, 0.102, 0.15 - row * 0.049], [width, 0.003, journal ? 0.005 : 0.012]);
    }
    m.add("box", brass, [0.32 * side, 0.02, -0.247], [0.064, 0.039, 0.008]);
  }
  m.add("box", "#cc453a", [-0.057, 0.106, -0.054], [0.029, 0.007, 0.467]);
  m.add("cushion", cover, [0, 0.041, 0], [0.074, 0.075, 0.493]);
}

function hardcover(m: Model) { pages(m, false); }
function notebook(m: Model) { pages(m, true); }

function fountainPen(m: Model) {
  m.add("cone", brass, [0, 0.046, 0], [0.023, 0.092, 0.023], [Math.PI, 0, 0]);
  m.add("drum", brass, [0, 0.295, 0], [0.027, 0.406, 0.027]);
  for (const y of [0.093, 0.313, 0.479]) m.add("drum", "#255349", [0, y, 0], [0.03, 0.027, 0.03]);
  m.add("box", brass, [0, 0.391, 0.027], [0.016, 0.117, 0.012]);
}

function frameLaptop(prop: THREE.Group, camera: THREE.Camera, open: number, width: number, height: number) {
  // Short phones collapse the seated controls into the space above chat.
  const clearance = width >= 640 ? 160 : height < 352 ? 170 : 300;
  const keyboardY = THREE.MathUtils.clamp(height - clearance, 100, height * 0.72);
  const drop = 2 * keyboardY / height - 1;
  const projection = camera.projectionMatrix.elements;
  const depth = 0.2;
  // Fit the open lid (0.62 units above the base) below the room bar.
  const lidLimit = 0.62 * height / (2 * (keyboardY - 60));
  const scale = depth / Math.max(0.7 * projection[0], Math.max(0.94, lidLimit) * projection[5]);
  prop.position.set(0, -drop * depth / projection[5], -depth)
    .applyQuaternion(camera.quaternion).add(camera.position);
  prop.quaternion.copy(camera.quaternion);
  prop.rotateY(Math.PI);
  prop.rotateX(-0.27);
  prop.scale.setScalar(open * scale);
}

function stopAtLaptop(event: { stopPropagation(): void }) {
  event.stopPropagation();
}

export function ActivityProps({ pose, firstPersonLaptop }: { pose: ActivityPose; firstPersonLaptop?: boolean }) {
  const scene = useThree((state) => state.scene);
  const prop = useRef<THREE.Group>(null);
  const detail = useRef<THREE.Group>(null);
  const { activity } = pose;
  useFrame(({ camera, size }) => {
    if (!prop.current || !detail.current) return;
    if (firstPersonLaptop) {
      frameLaptop(prop.current, camera, pose.open, size.width, size.height);
    } else {
      pose.placeProp(prop.current);
      prop.current.scale.setScalar(pose.open);
    }
    prop.current.visible = pose.open > 0;
    if (activity === "laptop") {
      detail.current.rotation.x = THREE.MathUtils.lerp(-1.5, 0.24, pose.lid);
    } else if (activity === "phone") {
      detail.current.rotation.x = 0.41 + pose.sway;
    } else if (activity === "book") {
      prop.current.rotation.set(-0.91 + pose.sway, 0, pose.sway);
      detail.current.visible = pose.turn > 0 && pose.turn < 1;
      detail.current.rotation.z = Math.PI * pose.turn;
    } else {
      detail.current.position.copy(pose.nib);
      detail.current.quaternion.setFromUnitVectors(penUp, pose.penAxis);
    }
  });
  const model = (
    <group
      ref={prop} name={"activity:" + activity} visible={false}
      onPointerDown={firstPersonLaptop ? (event) => {
        propPresses.add(event.nativeEvent);
        event.stopPropagation();
      } : undefined}
      onPointerOver={firstPersonLaptop ? stopAtLaptop : undefined}
      onClick={firstPersonLaptop ? stopAtLaptop : undefined}
    >
      {activity === "laptop" && (
        <group scale={pose.onLap && !firstPersonLaptop ? 0.8 : 1}>
          <Scenery build={keyboard} shadows={!firstPersonLaptop} />
          <group ref={detail} name="laptop-lid" position={[0, 0.064, 0.228]}>
            <group position-y={0.255}><Screen pose={pose} shadows={!firstPersonLaptop} /></group>
          </group>
        </group>
      )}
      {activity === "phone" && <group ref={detail}><Screen pose={pose} /></group>}
      {activity === "book" && (
        <>
          <Scenery build={hardcover} />
          <group ref={detail} position-y={0.107}>
            <mesh position-x={0.163}>
              <boxGeometry args={[0.328, 0.005, 0.443]} />
              <meshLambertMaterial color={ivory} />
            </mesh>
          </group>
        </>
      )}
      {activity === "journal" && (
        <>
          <Scenery build={notebook} />
          <group ref={detail}><Scenery build={fountainPen} /></group>
        </>
      )}
    </group>
  );
  // The local avatar and all its descendants are hidden in first person.
  return firstPersonLaptop ? createPortal(model, scene) : model;
}
