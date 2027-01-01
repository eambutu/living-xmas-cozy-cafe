import { useCallback } from "react";
import { BackSide } from "three";
import { cleanIdeaTitle, paint, usePainting, useWorldFeed } from "@sdk";
import { wallActivity, type ActivityStage } from "./activity";
import { contributorName, feedSource, issueIndex, linkedPrompterName, stages, type Feed, type Stage } from "./factory";
import { clipTitle } from "./SideMonitor";

export const WALL_RADIUS = 9;
const arc = 0.96;
const width = 1728;
const height = 600;

const countSlots: Record<Stage, [number, number]> = {
  Intake: [0, 0], Queued: [1, 0], Building: [2, 0], "Open PR": [3, 0], "Checks pending": [4, 0],
  Declined: [0, 1], Blocked: [1, 1], "Needs Fix": [2, 1], "Ready / In Review": [3, 1], Shipped: [4, 1],
};

export const wallObstacles = Array.from({ length: 9 }, (_, i) => {
  const x = (i - 4) * 0.94;
  return { x, z: WALL_RADIUS - Math.sqrt(WALL_RADIUS ** 2 - x ** 2) - 0.18, width: 0.95, depth: 0.98 };
});

const stageColors: Record<Stage | ActivityStage, string> = {
  Closed: "#e5cbd6", Reopened: "#85e7f8",
  "PR opened": "#c6b2ff", "Checks passed": "#d4baff", "Checks canceled": "#ffda83",
  Intake: "#85e7f8", Blocked: "#ffb398", Queued: "#ffda83", Building: "#88caff", "Open PR": "#c6b2ff",
  "Checks pending": "#a6dfff", "Needs Fix": "#ff9e98", "Ready / In Review": "#d4baff", Shipped: "#74f4ca", Declined: "#e5cbd6",
};
const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const day = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

function display(feed: Feed) {
  const { rows, lanes, dependencies } = wallActivity(feed);
  const texture = paint(width, height, c => {
    const bg = c.createLinearGradient(0, 0, width, height);
    bg.addColorStop(0, "#10395b");
    bg.addColorStop(0.55, "#07192d");
    bg.addColorStop(1, "#262457");
    c.fillStyle = bg;
    c.fillRect(0, 0, width, height);
    c.fillStyle = "#84d9fe12";
    for (let x = 0; x < width; x += 36) c.fillRect(x, 0, 2, height);
    for (let y = 0; y < height; y += 36) c.fillRect(0, y, width, 2);
    c.fillStyle = "#89ffea";
    c.font = "bold 61px sans-serif";
    c.fillText("Factory activity", 52, 76);
    c.fillStyle = feed.sampleIssues || feed.samplePulls ? "#ffce86" : "#b2e4ff";
    c.font = "bold 27px monospace";
    c.fillText("DEVIN WORLD FEED · " + feedSource(feed).toUpperCase(), 55, 119, 510);

    // The intake line continues to Queued or turns back into the return bay.
    c.lineWidth = 4;
    c.strokeStyle = stageColors.Declined;
    c.stroke(new Path2D("M832 47 V103 H807 M817 93 L807 103 L817 113"));
    c.strokeStyle = stageColors.Queued;
    c.stroke(new Path2D("M806 47 H856 M846 37 L856 47 L846 57"));
    c.textAlign = "center";
    stages.forEach(stage => {
      const [column, row] = countSlots[stage];
      const x = 610 + column * 200 + (column ? 54 : 0);
      const y = 23 + row * 56;
      const color = stageColors[stage];
      c.fillStyle = color + "1c";
      c.beginPath();
      c.roundRect(x, y, 190, 48, 10);
      c.fill();
      c.fillStyle = color;
      c.font = "bold 30px sans-serif";
      const label = stage === "Ready / In Review" ? "In Review" : stage === "Checks pending" ? "Pending" : stage;
      c.fillText(lanes[stage].length + " " + label, x + 95, y + 35, 174);
    });
    c.textAlign = "left";
    if (!rows.length) {
      c.fillStyle = "#b2e4ff";
      c.font = "bold 44px sans-serif";
      c.fillText("Waiting for the next stage change", 54, 320);
    }
    const issuesByNumber = issueIndex(feed);
    rows.forEach(({ item, stage, at }, i) => {
      const y = 146 + i * 110;
      const color = stageColors[stage];
      c.fillStyle = "#90c2ff44";
      c.fillRect(52, y, width - 104, 2);
      if (i < rows.length - 1) c.fillRect(208, y + 55, 5, 110);
      c.fillStyle = color;
      c.beginPath();
      c.arc(210, y + 55, i === 0 ? 15 : 10, 0, Math.PI * 2);
      c.fill();
      c.font = "bold 38px monospace";
      c.fillText(clock.format(at), 1534, y + 52, 132);
      c.fillStyle = "#b3d6ee";
      c.font = "30px sans-serif";
      c.fillText(day.format(at), 1535, y + 88, 132);
      c.fillStyle = color + "88";
      c.font = "bold 54px monospace";
      c.fillText("0" + (i + 1), 78, y + 74);
      c.fillStyle = color;
      c.font = "bold 37px sans-serif";
      c.fillText("→ " + stage, 250, y + 69, 344);
      c.fillStyle = "#f2faff";
      c.font = "bold 42px sans-serif";
      c.fillText(clipTitle(c, cleanIdeaTitle(item.title), 880), 625, y + 50);
      c.font = "30px monospace";
      c.fillStyle = "#aedaf3";
      const name = contributorName(item, issuesByNumber);
      const requested = "area" in item || Boolean(linkedPrompterName(item, issuesByNumber));
      const detail = "area" in item
        ? "Issue #" + item.number + " · " + item.area
          + (name ? " · Requested by: " + name : "")
          + item.dependsOn.filter(id => dependencies.get(id) !== "done").map(id => "   ← #" + id).join("")
        : "PR #" + item.number + (name ? (requested ? " · Requested by: " : " · @") + name : "");
      c.fillText(clipTitle(c, detail, 880), 625, y + 89);
    });
  });
  // View the inside of a cylinder, reading left to right.
  texture.repeat.x = -1;
  texture.offset.x = 1;
  return texture;
}

export function Wall() {
  const feed = useWorldFeed();
  const screen = usePainting(useCallback(() => display(feed), [feed]));
  return (
    <group position={[0, 2.57, WALL_RADIUS]}>
      <mesh name="world-feed-display">
        <cylinderGeometry args={[WALL_RADIUS, WALL_RADIUS, 3, 48, 1, true, Math.PI - arc / 2, arc]} />
        <meshBasicMaterial side={BackSide} map={screen} />
      </mesh>
      {[-1, 1].map(side => (
        <group key={side} position-y={side * 1.6}>
          <mesh>
            <cylinderGeometry args={[WALL_RADIUS - 0.08, WALL_RADIUS - 0.08, 0.2, 48, 1, true, Math.PI - arc / 2, arc]} />
            <meshStandardMaterial color="#45536f" side={BackSide} />
          </mesh>
          <mesh>
            <cylinderGeometry args={[WALL_RADIUS - 0.09, WALL_RADIUS - 0.09, 0.039, 48, 1, true, Math.PI - arc / 2, arc]} />
            <meshBasicMaterial color="#82f9ff" side={BackSide} />
          </mesh>
        </group>
      ))}
    </group>
  );
}
