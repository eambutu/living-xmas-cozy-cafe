import { useFrame } from "@react-three/fiber";
import { useContext, useMemo, useRef, type ReactNode } from "react";
import * as THREE from "three";
import { useRoomLiveState } from "@sdk";
import { alcove } from "./layout";
import { HearthContext } from "./Hearth";
import { OverheadPower, useCafeStyle } from "./style";

export const directionalShadows = {
  "shadow-camera-left": -10,
  "shadow-camera-right": 10,
  "shadow-camera-top": 10,
  "shadow-camera-bottom": -10,
  "shadow-normalBias": 0.025,
  "shadow-bias": -0.0003,
  castShadow: true,
  "shadow-mapSize-width": 1536,
  "shadow-mapSize-height": 1536,
};

const { lerp, smoothstep, clamp } = THREE.MathUtils;
const moon = new THREE.Color("#8eafff");
const dusk = new THREE.Color("#8a80e7");
const snow = new THREE.Color("#afcaff");
const daylight = new THREE.Color("#d3ebff");
const windowDirection = new THREE.Vector3(-7, 9, -5);
const overheadDirection = new THREE.Vector3(-5, 10, 4);

export function TavernLighting({ children, ambientColor }: { children: ReactNode; ambientColor: string }) {
  const style = useCafeStyle();
  const morning = style === "morning";
  const holiday = style === "holiday";
  const colors = useMemo(() => ({
    ambient: new THREE.Color(morning ? "#fffdf3" : ambientColor),
    sky: new THREE.Color(morning ? "#f1fcff" : "#fff4e9"),
    ground: new THREE.Color(morning ? "#ffdcb3" : "#e7a882"),
    key: new THREE.Color(morning ? "#fff1cb" : holiday ? "#ffe5bf" : "#f4e1ef"),
  }), [morning, holiday, ambientColor]);
  const readFire = useContext(HearthContext);
  const [overheadLightsOn] = useRoomLiveState("tavern", "overheadLightsOn", true);
  const on = overheadLightsOn !== false;
  const travel = useRef(on ? 1 : 0);
  const power = useRef(on ? 1 : 0);
  const ambient = useRef<THREE.AmbientLight>(null!);
  const sky = useRef<THREE.HemisphereLight>(null!);
  const key = useRef<THREE.DirectionalLight>(null!);
  const lounge = useRef<THREE.PointLight>(null!);
  const bar = useRef<THREE.PointLight>(null!);

  // Sample once before the meshes. Reversing mid-fade retraces the same
  // curve, and a slow frame can't skip straight from dark to full power.
  useFrame(({ clock }, delta) => {
    const step = Math.min(delta, 0.12) / 0.62;
    travel.current = clamp(travel.current + (on ? step : -step), 0, 1);
    const light = smoothstep(travel.current, 0, 1);
    power.current = light;
    const dark = 1 - light;
    ambient.current.intensity = morning ? lerp(0.42, 0.78, light) : lerp(0.3, 0.55, light);
    ambient.current.color.copy(colors.ambient).lerp(morning ? daylight : dusk, dark);
    sky.current.intensity = morning ? lerp(1.05, 1.6, light) : lerp(0.6, 0.92, light);
    sky.current.color.copy(colors.sky).lerp(morning ? daylight : moon, dark);
    sky.current.groundColor.copy(colors.ground).lerp(morning ? snow : dusk, dark);
    key.current.position.copy(windowDirection);
    if (!morning) key.current.position.lerp(overheadDirection, light);
    key.current.intensity = morning ? lerp(1.48, 1.9, light) : lerp(0.79, 1.52, light);
    key.current.color.copy(colors.key);
    if (!morning) key.current.color.lerp(snow, dark);

    if (holiday) {
      const { level } = readFire();
      lounge.current.intensity = lerp(1.4, 4, light) + level * (8 + 9 * dark + 0.65 * Math.sin(5 * clock.elapsedTime));
    } else {
      lounge.current.intensity = morning ? 4 * light : lerp(1.6, 15, light);
    }
    // Let the pastry case light the counter as the pendants cool.
    bar.current.intensity = morning ? lerp(1, 5, light) : lerp(4.2, 12, light);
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
