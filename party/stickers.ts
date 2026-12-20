export const stickerLabels = {
  cocoa: "Steaming cocoa",
  wave: "Waving bear in a Santa hat",
  snow: "Snowflake",
  latte: "Heart latte",
  thanks: "Thank you tea",
  nap: "Sleepy cat",
  party: "Party cracker",
  laugh: "Laughing gingerbread",
  mitten: "Thumbs-up mitten",
  brb: "BRB coffee",
  hug: "Bunny hugging a heart",
  toast: "Cheers with hot cider",
};

export type StickerId = keyof typeof stickerLabels;
export const stickerIds = Object.keys(stickerLabels) as StickerId[];

export function isStickerId(value: unknown): value is StickerId {
  return typeof value === "string" && Object.hasOwn(stickerLabels, value);
}
