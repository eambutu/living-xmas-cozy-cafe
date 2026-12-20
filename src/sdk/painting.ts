import { useEffect, useMemo } from "react";
import * as THREE from "three";

export function paint(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d")!);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function usePainting(create: () => THREE.Texture) {
  const texture = useMemo(create, [create]);
  useEffect(() => () => texture.dispose(), [texture]);
  return texture;
}
