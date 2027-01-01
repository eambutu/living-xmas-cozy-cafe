"use client";

import { addAfterEffect, invalidate } from "@react-three/fiber";
import { fitsScreenshotPixels, maxScreenshotBytes, screenshotFormat } from "./intake";

const endpoint = "/api/github/intake/upload";

export async function canAttachScreenshot() {
  try {
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(5000) });
    return response.ok && (await response.json()).enabled === true;
  } catch {
    return false;
  }
}

export async function uploadIntakeScreenshot(blob: Blob): Promise<string> {
  const response = await fetch(endpoint, { method: "POST", body: blob, signal: AbortSignal.timeout(12_000) });
  const result = await response.json();
  if (!response.ok || !result.url) throw new Error("Screenshot upload failed.");
  return result.url;
}

// Draw only the pixels, never metadata from the source file.
function encode(source: ImageBitmap | HTMLCanvasElement) {
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 1600 / Math.max(source.width, source.height));
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob | null>(resolve => {
    canvas.toBlob(blob => resolve(blob && blob.size <= maxScreenshotBytes ? blob : null), "image/webp", 0.86);
  });
}

export async function prepareIntakeScreenshot(file: File): Promise<Blob | null> {
  if (file.size > 16 * 1024 * 1024) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const format = screenshotFormat(bytes);
  if (!format || format !== file.type || !fitsScreenshotPixels(bytes, format)) return null;
  const bitmap = await createImageBitmap(file);
  try {
    return encode(bitmap);
  } finally {
    bitmap.close();
  }
}

export function captureCafeSnapshot(): Promise<Blob | null> {
  const initialCanvas = document.querySelector<HTMLCanvasElement>('[data-testid="world-canvas"] canvas');
  if (!initialCanvas?.width || !initialCanvas.height) return Promise.resolve(null);
  return new Promise(resolve => {
    let settled = false;
    let rafId = 0;
    const finish = (result: Blob | null | Promise<Blob | null>) => {
      if (settled) return;
      settled = true;
      unsubscribe();
      clearTimeout(timeout);
      if (rafId) cancelAnimationFrame(rafId);
      initialCanvas.removeEventListener("webglcontextlost", onContextLost);
      resolve(result);
    };
    const onContextLost = () => finish(null);
    // Copy synchronously after R3F renders, before WebGL discards the drawing buffer.
    const unsubscribe = addAfterEffect(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="world-canvas"] canvas');
      try {
        finish(canvas?.width && canvas.height ? encode(canvas) : null);
      } catch {
        finish(null);
      }
    });
    initialCanvas.addEventListener("webglcontextlost", onContextLost, { once: true });
    invalidate();
    // Fail fast if animation frames tick without R3F rendering, while tolerating slow WebGL frames.
    rafId = requestAnimationFrame(() => {
      if (settled) return;
      rafId = requestAnimationFrame(() => finish(null));
    });
    const timeout = setTimeout(() => finish(null), 10_000);
  });
}
