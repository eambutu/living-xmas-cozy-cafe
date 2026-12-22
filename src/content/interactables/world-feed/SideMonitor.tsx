import { useCallback } from "react";
import { paint, Scenery, usePainting, type InteractableDefinition, type Model } from "@sdk";

const width = 3.08;
const depth = 0.86;

export function clipTitle(c: CanvasRenderingContext2D, title: string, width: number) {
  if (c.measureText(title).width <= width) return title;
  while (title.length && c.measureText(title + "…").width > width) title = title.slice(0, -1);
  return title + "…";
}

function angle(side: number) {
  return -side * 0.72;
}

export function monitorPlacement(side: -1 | 1): Pick<InteractableDefinition, "position" | "interactionRadius" | "colliders" | "cue"> {
  return {
    position: [side * 5.64, 0, -3.42],
    interactionRadius: 2.8,
    colliders: [{ x: 0, z: 0, width, depth, rotationY: angle(side) }],
    cue: { anchor: [-side * 0.36, 1, 0.4], radii: [1.24, 1] },
  };
}

function cableTray(m: Model, side: number, outer: boolean) {
  // Lift the bundles out of each cabinet and turn toward the nearest wall rib.
  const x = side * (outer ? 0.72 : -0.72);
  const z = outer ? 0.63 : -0.63;
  const span = outer ? 0.99 : 1.71;
  m.group([x, 4.08, z], outer ? -side * Math.PI / 2 : 0, () => {
    for (const edge of [-1, 1]) {
      m.add("box", "#566986", [edge * 0.32, 0.99, -span / 2], [0.065, 0.19, span]);
      m.add("box", "#324761", [edge * 0.32, 0.53, 0], [0.065, 1.07, 0.17]);
      m.add("box", "#936244", [edge * 0.32, 1.97, -span * 0.73], [0.045, 2.1, 0.05]);
    }
    for (let i = 0; i < 5; i++) {
      m.add("box", "#7f93ac", [0, 0.91, -span * i / 5], [0.67, 0.04, 0.08]);
      const offset = (i - 2) * 0.112;
      const cable = ["#c77f4a", "#203451", "#298da6", "#203451", "#c77f4a"][i];
      m.rod(cable, [offset, 0, 0], [offset, 0.8, 0], 0.05);
      m.rod(cable, [offset, 0.77, 0], [offset, 1.03, -0.24], 0.05);
      m.rod(cable, [offset, 1.01, -0.21], [offset, 1.01, -span], 0.05);
    }
  });
}

type MonitorProps = {
  side: -1 | 1;
  title: string;
  draw: (c: CanvasRenderingContext2D) => void;
};

export function SideMonitor({ side, title, draw }: MonitorProps) {
  const accent = side < 0 ? "#79ffe5" : "#c9b4ff";
  const rotation = angle(side);
  const build = useCallback((m: Model) => {
    cableTray(m, side, false);
    cableTray(m, side, true);
    m.group([0, 0, 0], rotation, () => {
      m.shadow(0, 0, 4.2, 2.1);
      m.add("cushion", "#344362", [0, 2.04, 0], [width, 4.08, depth]);
      m.add("box", "#08152e", [0, 2.18, 0.43], [2.93, 3.67, 0.05]);
      for (const edge of [-1, 1]) {
        m.add("box", "#849cb7", [edge * 1.49, 2.18, 0.42], [0.07, 3.67, 0.11]);
        m.add("glow", accent, [edge * 1.49, 2.18, 0.48], [0.032, 3.56, 0.02]);
        m.add("haze", accent, [edge * 1.49, 2.18, 0.49], [0.32, 4.2, 1]);
        m.add("box", "#af8053", [edge * 1.49, 0.64, 0.48], [0.12, 0.21, 0.06]);
      }
      for (let i = 0; i < 14; i++) {
        m.add("box", "#101d33", [-1.25 + i * 0.12, 0.19, 0.43], [0.06, 0.13, 0.02]);
      }
      m.add("glow", accent, [1.02, 0.19, 0.43], [0.58, 0.055, 0.03]);
      m.add("haze", accent, [0, 0.024, 1], [3.8, 3.6, 1], [-Math.PI / 2, 0, 0]);
    });
  }, [accent, rotation, side]);
  const screen = usePainting(useCallback(() => paint(600, 750, c => {
    const bg = c.createLinearGradient(0, 0, 600, 750);
    bg.addColorStop(0, side < 0 ? "#114b5d" : "#403475");
    bg.addColorStop(0.7, "#07192d");
    c.fillStyle = bg;
    c.fillRect(0, 0, 600, 750);
    c.fillStyle = accent;
    c.font = "bold 72px sans-serif";
    c.fillText(title, 32, 92, 536);
    c.fillRect(32, 125, 536, 4);
    draw(c);
  }), [accent, draw, side, title]));
  return (
    <>
      <Scenery build={build} />
      <group rotation-y={rotation}>
        <mesh position={[0, 2.18, 0.46]} name={title}>
          <planeGeometry args={[2.84, 3.55]} />
          <meshBasicMaterial map={screen} />
        </mesh>
      </group>
    </>
  );
}
