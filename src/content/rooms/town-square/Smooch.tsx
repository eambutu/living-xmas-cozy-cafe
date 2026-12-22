"use client";

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Vector3, type Group, type Sprite } from "three";
import { paint, snowman, useCozySfx, usePainting, useRoomEvent, useWorld } from "@sdk";

function lettering() {
  return paint(512, 128, (ctx) => {
    ctx.textAlign = "center";
    ctx.font = "italic 900 94px Georgia, serif";
    ctx.lineJoin = "round";
    ctx.lineWidth = 19;
    ctx.strokeStyle = "#762b41";
    ctx.strokeText("SMOOCH!", 256, 97, 482);
    ctx.lineWidth = 12;
    ctx.strokeStyle = "#fff3dc";
    ctx.strokeText("SMOOCH!", 256, 97, 482);
    ctx.fillStyle = "#c33452";
    ctx.fillText("SMOOCH!", 256, 97, 482);
  });
}

function heart() {
  return paint(128, 128, (ctx) => {
    ctx.moveTo(64, 116);
    ctx.bezierCurveTo(-40, 46, 28, -24, 64, 32);
    ctx.bezierCurveTo(100, -24, 168, 46, 64, 116);
    ctx.lineWidth = 8;
    ctx.strokeStyle = "#fff3dc";
    ctx.stroke();
    ctx.fillStyle = "#f05270";
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(32, 36, 5, 9, 0.6, 0, Math.PI * 2);
    ctx.fillStyle = "#ffd5d3";
    ctx.fill();
  });
}

export function Smooch() {
  const { serverNow, selfPlayer } = useWorld();
  const { playCoinBeep } = useCozySfx();
  const reduced = useMemo(() => window.matchMedia("(prefers-reduced-motion: reduce)"), []);
  const word = usePainting(lettering);
  const pink = usePainting(heart);
  const start = useRef(-Infinity);
  const nearby = useRef(false);
  const burst = useRef<Group>(null);
  const pop = useRef<Sprite>(null);
  const hearts = useRef<Sprite[]>([]);
  const view = useMemo(() => new Vector3(), []);

  useRoomEvent("town-square", "smooch", (payload, { timestamp }) => {
    if (payload !== null || serverNow() - timestamp >= snowman.cooldownMs) return;
    start.current = timestamp;
    const [x, , z] = selfPlayer.position;
    const distance = Math.hypot(x - snowman.x, z - snowman.z);
    nearby.current = distance <= snowman.interactionRadius;
    if (distance < 5) playCoinBeep();
  });

  useFrame(({ camera }) => {
    if (!burst.current || !pop.current || start.current === -Infinity) return;
    const t = Math.max(0, (serverNow() - start.current) / snowman.cooldownMs);
    burst.current.visible = t < 1;
    if (t >= 1) {
      start.current = -Infinity;
      return;
    }
    const fade = Math.min(1, (1 - t) * 4);
    const rise = reduced.matches ? 0.5 : t;
    const size = 1.65 * Math.min(1, rise * 8) * (1 + 0.12 * Math.sin(Math.min(1, rise * 4) * Math.PI));
    pop.current.scale.set(size, size / 4, 1);
    const letteringHeight = nearby.current ? 4.5 : 3.52;
    pop.current.position.set(0, letteringHeight + rise * 0.28, 0);
    // Keep the raised word in frame when panning down or using a narrow phone.
    pop.current.getWorldPosition(view).applyMatrix4(camera.matrixWorldInverse);
    const halfWidth = -view.z / camera.projectionMatrix.elements[0];
    const margin = halfWidth - Math.abs(view.x);
    const shift = size > 0 && margin >= 0 ? Math.max(0, 0.55 - margin / size) : 0;
    pop.current.center.x = 0.5 + Math.sign(view.x) * shift;
    const top = -view.z / camera.projectionMatrix.elements[5] - size * 0.2;
    if (nearby.current && view.y > top) {
      view.y = top;
      pop.current.position.copy(burst.current.worldToLocal(view.applyMatrix4(camera.matrixWorld)));
    }
    pop.current.material.opacity = fade;
    hearts.current.forEach((sprite, i) => {
      const side = i % 2 ? 1 : -1;
      const outer = i >= 2;
      const size = (outer ? 0.23 : 0.29) * Math.min(1, rise * 6);
      sprite.scale.setScalar(size);
      const x = outer ? 0.15 + rise * 0.44 : 0.34 + rise * 0.55;
      const y = outer ? letteringHeight + 0.34 + rise * 0.52 : 1.33 + rise * 0.74;
      sprite.position.set(side * x, y, outer ? 0 : 0.22);
      sprite.material.opacity = fade;
    });
  });

  return (
    <group ref={burst} name="snowman-smooch" visible={false}>
      <sprite ref={pop} raycast={() => null}>
        <spriteMaterial map={word} rotation={0.07} depthWrite={false} toneMapped={false} />
      </sprite>
      {[-0.24, 0.24, 0.18, -0.18].map((rotation, i) => (
        <sprite key={i} ref={(sprite) => { if (sprite) hearts.current[i] = sprite; }} raycast={() => null}>
          <spriteMaterial map={pink} rotation={rotation} depthWrite={false} toneMapped={false} />
        </sprite>
      ))}
    </group>
  );
}
