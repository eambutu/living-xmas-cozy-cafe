import { paint, usePainting } from "../tavern/model";

function plates() {
  return paint(1536, 1536, c => {
    c.fillStyle = "#070f21";
    c.fillRect(0, 0, 1536, 1536);
    for (let i = 0; i < 64; i++) {
      c.save();
      c.translate(i % 8 * 192, Math.floor(i / 8) * 192);
      const brushed = c.createLinearGradient(0, 0, 192, 192);
      brushed.addColorStop(0, "#354563");
      brushed.addColorStop(0.65, i % 3 ? "#202f4a" : "#233451");
      brushed.addColorStop(1, "#1c2b48");
      c.fillStyle = brushed;
      c.strokeStyle = "#536486";
      c.beginPath();
      c.roundRect(2, 2, 188, 188, 8);
      c.fill();
      c.stroke();
      for (let y = 5; y < 188; y += 2) {
        c.fillStyle = y % 3 ? "#b4ebff06" : "#060c1a11";
        c.fillRect(5, y, 182, 1);
      }
      for (const x of [13, 179]) {
        for (const y of [13, 179]) {
          c.fillStyle = "#101d33";
          c.beginPath();
          c.arc(x, y, 3, 0, Math.PI * 2);
          c.fill();
        }
      }
      c.restore();
    }
  });
}

function traces() {
  return paint(1536, 1536, c => {
    c.translate(768, 557);
    c.lineWidth = 2.5;
    for (const side of [-1, 1]) {
      for (const direction of [-1, 1]) {
        c.save();
        c.scale(side, direction);
        for (let lane = 0; lane < 3; lane++) {
          const color = ["#49d6ef", "#897bff", "#f5a94e"][lane];
          c.strokeStyle = c.shadowColor = color;
          c.shadowBlur = 10;
          c.beginPath();
          const y = 60 + 15 * lane;
          c.moveTo(157, y);
          c.lineTo(264 - lane * 7, y);
          c.lineTo(340 - lane * 7, y + 76);
          c.lineTo(500 - lane * 15, y + 76);
          c.lineTo(575 - lane * 15, y + 151);
          c.lineTo(575 - lane * 15, y + 265);
          c.stroke();
          c.beginPath();
          c.arc(575 - lane * 15, y + 271, 6, 0, Math.PI * 2);
          c.stroke();
          c.beginPath();
          c.arc(0, 0, 164 + lane * 14, 0.04 + lane * 0.41, 0.32 + lane * 0.46);
          c.stroke();
        }
        c.strokeStyle = c.shadowColor = "#43cbe7";
        c.beginPath();
        c.moveTo(89, 154);
        c.lineTo(89, 245);
        c.lineTo(140, 296);
        c.lineTo(140, 930);
        c.stroke();
        c.strokeStyle = c.shadowColor = "#7285c7";
        for (let lane = 0; lane < 2; lane++) {
          const offset = lane * 13;
          c.beginPath();
          c.moveTo(223 + offset, 625);
          c.lineTo(223 + offset, 446 + offset);
          c.lineTo(336 + offset, 333 + offset);
          c.lineTo(462, 333 + offset);
          c.stroke();
          c.beginPath();
          c.arc(470, 333 + offset, 7, 0, Math.PI * 2);
          c.stroke();
        }
        c.restore();
      }
    }
    c.fillStyle = "#6cd8ff";
    for (let i = 0; i < 128; i++) {
      c.rotate(Math.PI / 64);
      c.fillRect(174, 0, i % 4 ? 4 : 15, 1.8);
    }
  });
}

export function Deck() {
  const metal = usePainting(plates);
  const circuit = usePainting(traces);
  return (
    <group position={[0, 0, 2]} rotation-x={-Math.PI / 2}>
      <mesh receiveShadow>
        <planeGeometry args={[16, 16]} />
        <meshStandardMaterial map={metal} roughness={0.63} metalness={0.16} />
      </mesh>
      <mesh position-z={0.006}>
        <planeGeometry args={[16, 16]} />
        <meshBasicMaterial map={circuit} transparent depthWrite={false} opacity={0.72} />
      </mesh>
    </group>
  );
}
