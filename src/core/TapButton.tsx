import { TAP_COOLDOWN_MS } from "../../party/protocol";

export function TapButton({ guest, tap }: {
  guest: { id: string; sentTapAt?: number };
  tap: (id: string) => void;
}) {
  const waiting = Date.now() < (guest.sentTapAt ?? 0) + TAP_COOLDOWN_MS;
  return (
    <button type="button" disabled={waiting}
      onClick={() => tap(guest.id)}
      className="pointer-events-auto cursor-pointer rounded-full border border-[#eed095] bg-[#285345] px-3 py-1.5 text-xs font-bold whitespace-nowrap text-[#fff5df] shadow-md hover:bg-[#396b59] disabled:cursor-default disabled:bg-[#756047]">
      {waiting ? "*taps shoulder*" : "Tap on shoulder"}
    </button>
  );
}
