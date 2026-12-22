import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Color, type ShaderMaterial } from "three";
import { useWorldClock } from "./worldClock";
import { useRoomWeather } from "./RoomWeather";

const night = new Color("#101943");
const blue = new Color("#3297e4");
const violet = new Color("#795b99");
const rose = new Color("#ffb2a4");
const amber = new Color("#ed734d");
const peach = new Color("#ffcc83");
const mist = new Color("#d4efff");
const navy = new Color("#454c8b");
const overcast = new Color("#8899a8");

// One sky plane for both windows. Draw the halo and a sparse grid of
// independently twinkling stars in the same pass as the horizon gradient.
const fragmentShader = `
  varying vec2 vUv;
  uniform vec3 sky, horizon;
  uniform float aspect, sunHeight, starLight, elapsed;
  void main() {
    vec2 p = vec2((vUv.x - 0.5) * aspect, vUv.y);
    vec3 color = mix(horizon, sky, smoothstep(0.35, 0.65, p.y));
    vec2 cell = p * 25.0;
    vec2 id = floor(cell);
    vec2 seed = fract(sin(vec2(dot(id, vec2(12.98, 78.23)), dot(id, vec2(47.1, 11.9)))) * 43758.54);
    float radius = length(fract(cell) - (0.15 + 0.7 * seed));
    float star = (1.0 - smoothstep(0.01, 0.09, radius)) * step(0.65, seed.x);
    color += star * starLight * (0.67 + 0.33 * sin(1.6 * elapsed + seed.y * 35.0));
    float d = distance(p, vec2(-0.20, sunHeight));
    vec3 light = mix(vec3(1.0, 0.85, 0.48), vec3(0.72, 0.85, 1.0), starLight);
    color += light * exp(-d * 22.0) * (1.0 - 0.7 * starLight);
    color = mix(color, light + 0.22, 1.0 - smoothstep(0.022, 0.024, d));
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;

export function WinterSky({ width, height }: { width: number; height: number }) {
  const world = useWorldClock();
  const weather = useRoomWeather();
  const material = useRef<ShaderMaterial>(null!);
  const initial = useMemo(() => ({
    sky: { value: new Color() },
    horizon: { value: new Color() },
    aspect: { value: width / height },
    sunHeight: { value: 0 },
    starLight: { value: 0 },
    elapsed: { value: 0 },
  }), [width, height]);
  useFrame(({ clock }) => {
    const { uniforms } = material.current;
    const { daylight, dawn, golden, stars } = world.current;
    uniforms.sky.value.copy(night).lerp(blue, daylight).lerp(violet, dawn).lerp(amber, golden);
    uniforms.horizon.value.copy(navy).lerp(mist, daylight).lerp(rose, dawn).lerp(peach, golden);
    uniforms.sunHeight.value = 0.63 - 0.09 * (dawn + golden);
    uniforms.starLight.value = stars;
    if (weather === "cloudy" || weather === "rain") {
      uniforms.sky.value.lerp(overcast, 0.35 + 0.5 * daylight);
      uniforms.horizon.value.lerp(overcast, 0.6);
      uniforms.sunHeight.value = -1;
      uniforms.starLight.value = 0;
    }
    uniforms.elapsed.value = clock.elapsedTime;
  });
  return (
    <mesh name="winter-sky">
      <planeGeometry args={[width, height]} />
      <shaderMaterial
        ref={material}
        uniforms={initial}
        vertexShader={`
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `}
        fragmentShader={fragmentShader}
      />
    </mesh>
  );
}
