import type { Condition } from "../../../../party/weather";

// Open-Meteo WMO codes. Keep storms quiet and reject unknown readings.
export function weatherCondition(code: unknown): Condition | undefined {
  if (typeof code !== "number") return;
  if (code === 0 || code === 1) return "clear";
  if ([2, 3, 45, 48].includes(code)) return "cloudy";
  if ([71, 73, 75, 77, 85, 86].includes(code)) return "snow";
  if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 97, 99].includes(code)) return "rain";
}

function approximateLocation() {
  return new Promise<URLSearchParams>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        // Only a quarter-degree grid cell ever leaves the position callback.
        const round = (value: number) => String(Math.round(value * 4) / 4);
        resolve(new URLSearchParams({
          latitude: round(coords.latitude),
          longitude: round(coords.longitude),
          current: "weather_code",
        }));
      },
      () => reject(new Error("Location unavailable")),
      { enableHighAccuracy: false, timeout: 60_000, maximumAge: 0 },
    );
  });
}

export async function localWeather(signal: AbortSignal, onLocated: () => void) {
  const query = await approximateLocation().catch(() => null);
  if (!query) return "no-location";
  signal.throwIfAborted();
  onLocated();
  const response = await fetch(`https://api.open-meteo.com/v1/forecast?${query}`, {
    signal, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", redirect: "error",
  });
  if (!response.ok) return;
  const data = await response.json();
  return weatherCondition(data?.current?.weather_code);
}
