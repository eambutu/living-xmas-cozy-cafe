export function KeyboardOnlyDiv({ launch }: { launch: () => void }) {
  return (
    <div
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === " ") launch();
      }}
    >
      Press Space
    </div>
  );
}
