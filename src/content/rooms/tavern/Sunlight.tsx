import { useContext, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { AdditiveBlending, Color, type MeshBasicMaterial } from "three";
import { paint, usePainting } from "./model";
import { OverheadPower, useCafeStyle, useRoomWeather, useWorldClock } from "@sdk";

import { bay } from "./layout";

function curtains() {
  return paint(768, 512, (c) => {
    for (let x = 0; x < 768; x++) {
      const fold = Math.cos(x * 0.22);
      c.fillStyle = `rgba(255,253,235,${0.26 + fold * 0.16})`;
      c.fillRect(x, 0, 1, 482 + fold * 4);
      c.fillRect(x, 469 + fold * 4, 1, 6);
    }
  });
}

function rays() {
  return paint(1024, 512, (c) => {
    const light = c.createLinearGradient(0, 0, 0, 512);
    light.addColorStop(0, "#fff6bfaa");
    light.addColorStop(0.65, "#ffe19742");
    light.addColorStop(1, "#ffedc000");
    c.fillStyle = light;
    c.transform(1, 0, 0.97, 1, 0, 0);
    c.filter = "blur(5px)";
    for (const [x, w] of [[35, 28], [74, 46], [132, 10], [153, 66], [255, 92], [384, 14], [410, 43]])
      c.fillRect(x, 0, w, 512);
  });
}

function reflection() {
  return paint(1024, 512, (c) => {
    const light = c.createLinearGradient(0, 0, 0, 512);
    light.addColorStop(0, "#ffdb7600");
    light.addColorStop(0.5, "#ffdf88a1");
    light.addColorStop(1, "#ffe39333");
    c.fillStyle = light;
    c.transform(1, 0, 1, 1, 0, 0);
    c.filter = "blur(4px)";
    for (let col = 0; col < 4; col++) {
      for (let row = 0; row < 3; row++)
        c.fillRect(23 + col * 118, 16 + row * 164, 106, 151);
    }
  });
}

const moonlight = new Color("#6492ff");
const sunlight = new Color("#ffffff");
const apricot = new Color("#ff9c50");

export function Sunlight() {
  const weather = useRoomWeather();
  const direct = weather !== "cloudy" && weather !== "rain";
  const morning = useCafeStyle() === "morning";
  const world = useWorldClock();
  const power = useContext(OverheadPower);
  const raysMaterial = useRef<MeshBasicMaterial>(null!);
  const panesMaterial = useRef<MeshBasicMaterial>(null!);
  useFrame(() => {
    const { daylight, golden, dawn } = world.current;
    const moon = (1 - daylight) * (1 - power.current);
    raysMaterial.current.color.copy(moonlight).lerp(sunlight, daylight).lerp(apricot, golden + dawn);
    panesMaterial.current.color.copy(raysMaterial.current.color);
    raysMaterial.current.opacity = 0.36 * daylight + 0.17 * golden + 0.15 * moon;
    panesMaterial.current.opacity = 0.59 * daylight + 0.22 * golden + 0.27 * moon;
  });
  const voile = usePainting(curtains);
  const shafts = usePainting(rays);
  const panes = usePainting(reflection);
  return (
    <group>
      {morning && (
        <mesh position={[bay.x, 3.15, -6.58]}>
          <planeGeometry args={[bay.width - 0.14, 4.02]} />
          <meshBasicMaterial map={voile} opacity={0.38} transparent depthWrite={false} />
        </mesh>
      )}
      <mesh visible={direct} name="window-rays" position={[bay.x + 4.8, 2.61, -1.93]} rotation={[-1.08, 0, 0]}>
        <planeGeometry args={[20, 10.34]} />
        <meshBasicMaterial ref={raysMaterial} map={shafts}
          transparent depthWrite={false} blending={AdditiveBlending} />
      </mesh>
      <mesh visible={direct} position={[bay.x + 4.8, 0.03, -0.82]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[20, 10]} />
        <meshBasicMaterial ref={panesMaterial} map={panes}
          transparent depthWrite={false} blending={AdditiveBlending} />
      </mesh>
    </group>
  );
}
