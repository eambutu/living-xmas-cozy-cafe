import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

export const alt =
  "Cozy Tavern — Honey Bear peeks over the counter as Calico waves and Shiba smiles over hot cocoa.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OpenGraphImage() {
  // The scene is a pre-render of the tavern's 3D models and Fraunces sign.
  const scene = await readFile(join(process.cwd(), "src/app/cocoa-and-a-heart.jpg"), "base64");
  return new ImageResponse(
    <img src={`data:image/jpeg;base64,${scene}`} alt={alt} {...size} />,
    size,
  );
}
