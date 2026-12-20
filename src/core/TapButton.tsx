import { TAP_COOLDOWN_MS } from "../../party/protocol";
import type { WorldContextValue } from "./WorldProvider";

export function TapButton({ guest, directory }: {
  guest: WorldContextValue["directory"]["guests"][number];
  directory: WorldContextValue["directory"];
}) {
  const cutoff = Date.now() - TAP_COOLDOWN_MS;
  const sent = (guest.sentTapAt ?? 0) > cutoff;
  const waiting = (guest.tappedAt ?? 0) > cutoff ||
    directory.guests.some((entry) => (entry.sentTapAt ?? 0) > cutoff);
  return (
    <button type="button" disabled={waiting}
      onClick={() => directory.tap(guest.id)}
      className="pointer-events-auto cursor-pointer rounded-full border border-[#eed095] bg-[#285345] px-3 py-1.5 text-xs font-bold whitespace-nowrap text-[#fff5df] shadow-md hover:bg-[#396b59] disabled:cursor-default disabled:bg-[#756047]">
      {sent ? "*taps shoulder*" : "Tap on shoulder"}
    </button>
  );
}
