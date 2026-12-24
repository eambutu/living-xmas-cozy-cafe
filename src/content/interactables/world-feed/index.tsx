"use client";

import { defineInteractable } from "@sdk";
import { CommentForms } from "./CommentComposer";
import { FeedOverlay } from "./FeedOverlay";
import { Wall, wallObstacles } from "./FeedWall";
import "./board.css";

export default defineInteractable({
  slug: "world-feed",
  roomSlug: "basement",
  title: "Devin World Feed",
  promptLabel: "Open world feed",
  position: [0, 0, -5.15],
  interactionRadius: 4.4,
  cue: { anchor: [0, 1.12, 0.45], radii: [3.6, 0.8] },
  obstacles: wallObstacles,
  Component: Wall,
  Overlay: props => <CommentForms><FeedOverlay {...props} /></CommentForms>,
});
