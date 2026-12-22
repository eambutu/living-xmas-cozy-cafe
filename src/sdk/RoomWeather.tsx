import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import type { BufferAttribute } from "three";
import { useWorldContext } from "@/core/WorldContext";
import { isRoomWeather, WEATHER_KEY } from "../../party/weather";
import { falloff } from "./model";
import { usePainting } from "./painting";
import type { Vec3 } from "./types";

export function useRoomWeather() {
  const { roomSlug, roomState } = useWorldContext();
  const value = roomState[roomSlug]?.[WEATHER_KEY];
  return isRoomWeather(value) ? value.condition : undefined;
}

type Volume = { position: Vec3; size: Vec3; count: number };

/** Center the volume outside a window or over an outdoor play area. */
export function Precipitation({ snowy, ...volume }: Volume & { snowy?: boolean }) {
  const condition = useRoomWeather() ?? (snowy ? "snow" : "clear");
  if (condition !== "rain" && condition !== "snow") return null;
  return <Particles key={condition} {...volume} rain={condition === "rain"} />;
}

function Particles({ position, size: [width, height, depth], count, rain }: Volume & { rain: boolean }) {
  const attribute = useRef<BufferAttribute>(null);
  const stride = rain ? 6 : 3;
  const positions = useMemo(() => new Float32Array(count * stride), [count, stride]);
  const scale = Math.min(1, height / 5);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    for (let i = 0; i < count; i++) {
      const k = i * stride;
      const speed = scale * (rain ? 4 + (i % 7) * 0.3 : 0.35 + (i % 7) * 0.05);
      const drift = rain ? 0 : 0.22 * scale * Math.sin(t * 0.7 + i);
      positions[k] = ((i * 0.754877 % 1) - 0.5) * (width - 0.44 * scale) + drift;
      positions[k + 1] = height / 2 - ((i * 1.937 + t * speed) % height);
      positions[k + 2] = ((i * 0.56984 % 1) - 0.5) * depth;
      if (rain) {
        positions[k + 3] = positions[k] - 0.025 * scale;
        positions[k + 4] = positions[k + 1] + 0.18 * scale;
        positions[k + 5] = positions[k + 2];
      }
    }
    if (attribute.current) attribute.current.needsUpdate = true;
  });
  const geometry = (
    <bufferGeometry>
      <bufferAttribute ref={attribute} attach="attributes-position" args={[positions, 3]} />
    </bufferGeometry>
  );
  return rain ? (
    <lineSegments name="weather-rain" position={position} frustumCulled={false}>
      {geometry}
      <lineBasicMaterial color="#badfff" transparent opacity={0.45} depthWrite={false} />
    </lineSegments>
  ) : (
    <points name="weather-snow" position={position} frustumCulled={false}>
      {geometry}
      <SnowMaterial size={0.14 * scale} />
    </points>
  );
}

function SnowMaterial({ size }: { size: number }) {
  const mist = usePainting(falloff);
  return <pointsMaterial map={mist} transparent opacity={0.9} size={size} depthWrite={false} />;
}
