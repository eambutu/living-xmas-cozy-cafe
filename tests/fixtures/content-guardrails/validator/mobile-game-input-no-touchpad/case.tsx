import { useGameInput } from "@sdk";

export function KeyboardOnlyGame() {
  const input = useGameInput({ directions: "horizontal", actionKeys: { " ": "jump" } });
  return <div>{input.current.x}</div>;
}
