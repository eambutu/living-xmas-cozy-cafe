import { useEffect, useRef, useState } from "react";
import { isRoomWeather, WEATHER_KEY, weatherCooldown } from "../../../../party/weather";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { localWeather } from "./localWeather";

const unavailable = "Couldn’t check the weather. Try again later.";

export function useWeatherCommand() {
  const { activeRoom, connected, roomState, serverNow, send, subscribeMessage, subscribeRoomEnter, subscribeClose } = useRoomTransport();
  const room = activeRoom.slug;
  const pending = useRef<AbortController | null>(null);
  const [notice, setNotice] = useState("");
  const timer = useRef<number | undefined>(undefined);

  function finish(message: string) {
    pending.current?.abort();
    pending.current = null;
    window.clearTimeout(timer.current);
    setNotice(message);
    if (message) timer.current = window.setTimeout(() => setNotice(""), 7000);
  }

  useEffect(() => {
    const reset = () => finish("");
    const leave = subscribeRoomEnter(reset);
    const disconnect = subscribeClose(reset);
    const update = subscribeMessage("ns_state_updated", msg => {
      if (msg.namespace === room && msg.key === WEATHER_KEY && isRoomWeather(msg.value)) {
        // A different guest can win the race while permission is pending.
        finish(`Room weather: ${msg.value.condition}`);
      }
    });
    return () => {
      leave();
      disconnect();
      update();
      reset();
    };
  }, [room, subscribeRoomEnter, subscribeClose, subscribeMessage]);

  async function run(valid: boolean) {
    if (pending.current) return;
    if (!valid) return finish("Use /weather on its own. Don’t type your location.");
    if (!connected) return finish("Connect to the room to set its weather.");
    const wait = weatherCooldown(roomState[room]?.[WEATHER_KEY], serverNow());
    if (wait) return finish(`Try /weather again in ${Math.ceil(wait / 1000)}s.`);

    const controller = new AbortController();
    pending.current = controller;
    window.clearTimeout(timer.current);
    setNotice("Waiting for location permission for Open-Meteo…");
    // The browser's location timeout may exclude time spent in the permission prompt.
    timer.current = window.setTimeout(() => finish("Location request timed out. Try /weather again."), 60_000);
    const value = await localWeather(controller.signal, () => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => finish(unavailable), 10_000);
      setNotice("Checking local weather with Open-Meteo…");
    }).catch(() => undefined);
    if (controller.signal.aborted) return;
    if (value === "no-location") return finish("Location unavailable. Room weather hasn’t changed.");
    if (!value || !send({ type: "ns_state_set", namespace: room, key: WEATHER_KEY, value })) {
      finish(unavailable);
    }
  }

  return { run, notice };
}
