"use client";

import { useCallback } from "react";
import { defineInteractable, MenuSheet, useWorldFeed, type InteractableOverlayProps } from "@sdk";
import { feedSource } from "../world-feed/factory";
import { factoryHealth } from "../world-feed/health";
import { FeedRefreshControl } from "../world-feed/FeedControls";
import { HealthPanel } from "../world-feed/HealthPanel";
import { monitorPlacement, SideMonitor } from "../world-feed/SideMonitor";
import "../world-feed/board.css";

function HealthMonitor() {
  const feed = useWorldFeed();
  const draw = useCallback((c: CanvasRenderingContext2D) => {
    const h = factoryHealth(feed);
    c.fillStyle = h.status === "Needs Attention" ? "#ffae9a" : h.status === "Healthy" ? "#79ffe5" : "#ffda83";
    c.font = "bold 60px sans-serif";
    c.fillText("● " + h.status, 32, 210, 536);
    c.fillStyle = "#ecfaff";
    c.font = "36px sans-serif";
    c.fillText(h.reason, 32, 264, 536);
    const rateLabel = h.reportAge && !h.reportBuckets ? "Merges / hr · " + h.reportAge : "Merges / hr";
    [[rateLabel, h.rate], ["CI pass", h.ci], ["Queue", h.queue]].forEach(([label, value], i) => {
      const y = 348 + i * 76;
      c.fillStyle = "#9dddf7";
      c.font = "bold 45px sans-serif";
      c.fillText(label, 32, y, 290);
      c.textAlign = "right";
      c.fillStyle = "#ecfaff";
      c.font = "bold 58px monospace";
      c.fillText(value, 568, y, 235);
      c.textAlign = "left";
    });
    c.font = "bold 34px sans-serif";
    c.fillStyle = "#9dddf7";
    c.fillText(h.hasMergeData ? (h.hasMergeTimes ? "Merges" : "Merge updates") + " · 2h" : "No merge history", 32, 580);
    if (h.reportBuckets && h.reportAge) {
      c.textAlign = "right";
      c.fillText(h.reportAge, 568, 580);
    }
    if (h.hasMergeData) h.buckets.forEach((count, i) => {
      c.fillStyle = count ? i === 5 ? "#ffda83" : "#79ffe5" : "#6881aa";
      const height = Math.max(5, count / h.peak * 105);
      c.fillRect(32 + i * 92, 710 - height, 76, height);
    });
  }, [feed]);
  return <SideMonitor side={-1} title="Factory Health" draw={draw} />;
}

function HealthOverlay({ onClose }: InteractableOverlayProps) {
  const feed = useWorldFeed();
  return (
    <MenuSheet title="Factory Health" eyebrow={feedSource(feed)} onClose={onClose}>
      <div className="factory-panel-refresh"><FeedRefreshControl /></div>
      <HealthPanel feed={feed} />
    </MenuSheet>
  );
}

export default defineInteractable({
  slug: "factory-health",
  roomSlug: "basement",
  title: "Factory Health",
  promptLabel: "Check factory health",
  ...monitorPlacement(-1),
  Component: HealthMonitor,
  Overlay: HealthOverlay,
});
