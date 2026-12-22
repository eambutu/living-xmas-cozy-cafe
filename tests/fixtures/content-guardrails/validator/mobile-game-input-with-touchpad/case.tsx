import { TouchPad, useGameInput } from "@sdk";

export function TouchBackedGame() {
  const input = useGameInput({ directions: "horizontal", actionKeys: { " ": "jump" } });
  return (
    <TouchPad
      input={input}
      layout="horizontal"
      actions={[{ id: "jump", label: "Jump" }]}
    />
  );
}
