import type { Health } from "./health";

const mint = "#79ffe5";
const gold = "#ffda83";
const blue = "#9dddf7";
const paper = "#ecfaff";

export function clipTitle(c: CanvasRenderingContext2D, title: string, width: number) {
  if (c.measureText(title).width <= width) return title;
  while (title.length && c.measureText(title + "…").width > width) title = title.slice(0, -1);
  return title + "…";
}

function bars(c: CanvasRenderingContext2D, h: Health, small: boolean) {
  const y = small ? 190 : 410;
  h.buckets.forEach((count, i) => {
    const x = small ? 1478 + i * 31 : 72 + i * 74;
    const height = Math.max(3, count / h.peak * (small ? 40 : 95));
    c.fillStyle = count ? i === 5 ? gold : mint : "#6881aa";
    c.fillRect(x, y - height, small ? 22 : 53, height);
    if (!small) {
      c.fillStyle = paper;
      c.fillText(String(count), x, y - height - 8);
    }
  });
}

export function ribbon(c: CanvasRenderingContext2D, h: Health) {
  c.fillStyle = "#061428c0";
  c.fillRect(52, 140, 1624, 60);
  c.fillStyle = h.status === "Needs Attention" ? "#ffae9a" : h.status === "Healthy" ? mint : gold;
  c.font = "bold 36px sans-serif";
  c.fillText("● " + h.status, 68, 183, 344);
  c.fillStyle = paper;
  const ageSuffix = h.reportAge ? " · " + h.reportAge : "";
  c.fillText(h.rate + " merges/hr" + (h.rate !== "—" ? ageSuffix : ""), 455, 183, 345);
  c.fillText("CI pass " + h.ci, 862, 183, 255);
  c.fillText("Queue " + h.queue + (h.queue !== "—" ? ageSuffix : ""), 1180, 183, 265);
  if (h.hasMergeData) bars(c, h, true);
}

export function dashboard(c: CanvasRenderingContext2D, h: Health) {
  c.fillStyle = "#102443";
  c.fillRect(52, 220, 470, 242);
  c.fillRect(544, 220, 516, 355);
  c.fillRect(1082, 220, 594, 355);
  c.fillStyle = blue;
  c.font = "bold 32px sans-serif";
  c.fillText("Throughput · 20 min", 72, 262);
  c.fillText(h.pipelineTitle, 564, 262);
  c.fillText("Factory optimizations", 1102, 262);
  c.font = "bold 28px monospace";
  if (!h.hasMergeData) {
    c.fillText("No merge history", 72, 360);
  } else {
    bars(c, h, false);
    c.fillStyle = blue;
    c.font = "26px sans-serif";
    c.fillText((h.hasMergeTimes ? "Merged PRs" : "Merged PR updates") + " · last 2h", 72, 446);
  }
  [h.reportAge && h.red !== "—" ? "Main red · " + h.reportAge : "Main red", "Factory share"].forEach((label, i) => {
    const x = 52 + i * 242;
    c.fillStyle = "#244261";
    c.fillRect(x, 476, 228, 99);
    c.fillStyle = blue;
    c.font = "bold 27px sans-serif";
    c.fillText(label, x + 15, 510, 198);
    c.fillStyle = paper;
    c.font = "bold 43px monospace";
    c.fillText(i ? h.share : h.red, x + 15, 558, 200);
  });
  c.font = "bold 26px sans-serif";
  if (!h.total) c.fillText("Waiting for live tasks", 564, 322);
  else h.pipeline.forEach(({ stage, count }, i) => {
    const y = 305 + i * 29;
    c.fillStyle = paper;
    c.fillText(stage, 564, y, 211);
    c.fillStyle = "#38486d";
    c.fillRect(792, y - 16, 190, 14);
    c.fillStyle = stage === "Needs Fix" || stage === "Blocked" ? "#ffae9a" : mint;
    c.fillRect(792, y - 16, 190 * count / h.busiest, 14);
    c.fillText(String(count), 999, y);
  });
  c.fillStyle = paper;
  if (!h.optimizations.length) c.fillText(h.emptyWork, 1102, 322);
  h.optimizations.slice(0, 3).forEach((item, i) => {
    const y = 311 + i * 94;
    c.fillStyle = gold;
    c.font = "bold 26px monospace";
    c.fillText(("area" in item ? "ISSUE" : "PR") + " #" + item.number, 1102, y);
    c.fillStyle = paper;
    c.font = "bold 33px sans-serif";
    c.fillText(clipTitle(c, item.title, 555), 1102, y + 38);
  });
}
