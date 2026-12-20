import { useFrame } from "@react-three/fiber";
import { useContext, useMemo, useRef, type ReactNode, type RefObject } from "react";
import * as THREE from "three";
import { HearthContext, directionalShadows, OverheadPower, useCafeStyle, useWorldClock } from "@sdk";
import { alcove } from "./layout";

const { lerp } = THREE.MathUtils;
const moon = new THREE.Color("#859ef5");
const indigo = new THREE.Color("#7163bc");
const daylight = new THREE.Color("#fffbef");
const blueSky = new THREE.Color("#e2f5ff");
const snow = new THREE.Color("#ffe1bc");
const sunrise = new THREE.Color("#ffb2a1");
const sunset = new THREE.Color("#ff9d49");
const sun = new THREE.Color("#fff1c7");
const overheadDirection = new THREE.Vector3(-5, 10, 4);

export function TavernLighting({ children, ambientColor, power }: {
  children: ReactNode;
  ambientColor: string;
  power: RefObject<number>;
}) {
  const holiday = useCafeStyle() === "holiday";
  const world = useWorldClock();
  const tungsten = useMemo(() => new THREE.Color(ambientColor), [ambientColor]);
  const readFire = useContext(HearthContext);
  const ambient = useRef<THREE.AmbientLight>(null!);
  const sky = useRef<THREE.HemisphereLight>(null!);
  const key = useRef<THREE.DirectionalLight>(null!);
  const lounge = useRef<THREE.PointLight>(null!);
  const bar = useRef<THREE.PointLight>(null!);

  useFrame(({ clock }) => {
    const light = power.current;
    const dark = 1 - light;
    const { daylight: day, dawn, golden } = world.current;
    const lowSun = dawn + golden;
    // Keep the sky and window as an independent source when pendants are off.
    ambient.current.intensity = lerp(0.29 + 0.22 * light, 0.84 + 0.13 * light, day);
    ambient.current.color.copy(indigo).lerp(tungsten, light).lerp(daylight, day)
      .lerp(sunrise, dawn).lerp(sunset, golden * 0.57);
    sky.current.intensity = lerp(0.57 + 0.27 * light, 1.7 + 0.18 * light, day);
    sky.current.color.copy(moon).lerp(tungsten, light * 0.46).lerp(blueSky, day)
      .lerp(sunrise, dawn * 0.7).lerp(sunset, golden * 0.55);
    sky.current.groundColor.copy(indigo).lerp(tungsten, light * 0.64).lerp(snow, day);
    key.current.position.set(-7, 9 - lowSun * 5, -6).lerp(overheadDirection, (1 - day) * light);
    key.current.intensity = lerp(0.74 + 0.61 * light, 2.02, day);
    key.current.color.copy(moon).lerp(tungsten, light).lerp(sun, day)
      .lerp(sunrise, dawn).lerp(sunset, golden);

    const lamps = 1 - day * (1 - lowSun * 0.7);
    if (holiday) {
      const { level } = readFire();
      lounge.current.intensity = lerp(1.4, 4, light) + level * (4 + 4 * lamps + 9 * dark + 0.65 * Math.sin(5 * clock.elapsedTime));
    } else {
      lounge.current.intensity = lerp(4 * light, lerp(1.6, 15, light), lamps);
    }
    // Let the pastry case light the counter as the pendants cool.
    bar.current.intensity = lerp(1 + 4 * light, 4.2 + 7.8 * light, lamps);
    bar.current.position.set(3.7 + 0.86 * dark, 3.2 - 1.08 * dark, -3.5 + 0.59 * dark);
  }, -1);

  return (
    <OverheadPower.Provider value={power}>
      <ambientLight ref={ambient} name="tavern-fill" />
      <hemisphereLight ref={sky} />
      <directionalLight ref={key} {...directionalShadows}
        shadow-camera-left={-22} shadow-camera-right={22}
        shadow-camera-top={22} shadow-camera-bottom={-22} />
      <pointLight ref={lounge} name="lounge-light" position={holiday ? [alcove.x, 1.31, alcove.z + 1.95] : [alcove.x + 0.8, 3.1, alcove.z + 2.75]}
        color={holiday ? "#ff9d4e" : "#ffbb67"} distance={7} />
      <pointLight ref={bar} color="#ffc06f" distance={7} />
      {children}
    </OverheadPower.Provider>
  );
}
