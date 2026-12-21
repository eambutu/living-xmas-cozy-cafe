import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  detectDuplicateRequest,
  extractConcepts,
  loadShippedContentCatalog,
} from "./duplicate-request-detector.mjs";
import { runFactoryEvals } from "./factory-evals.mjs";
import { ALLOWED_LABELS, triageIssueWithDuplicates } from "./triage-issue-labels.mjs";

describe("duplicate-request-detector", () => {
  it("loads shipped rooms and interactables from src/content/", () => {
    const catalog = loadShippedContentCatalog();
    const slugs = new Set(catalog.map((item) => item.slug));
    assert.ok(slugs.has("town-square-wish-tree"));
    assert.ok(slugs.has("cocoa-cart"));
    assert.ok(slugs.has("record-player"));
    assert.ok(slugs.has("beach"));
  });

  it("extracts canonical concepts from paraphrased feature prompts", () => {
    assert.ok(extractConcepts("Hang paper wishes on a lantern tree").has("wish_tree"));
    assert.ok(extractConcepts("Outdoor hot chocolate and roasted chestnut stand").has("cocoa_cart"));
    assert.ok(extractConcepts("Spin vinyl LPs on a vintage turntable").has("record_player"));
    assert.ok(extractConcepts("Play seaside volleyball over a sand net").has("beach_volleyball"));
  });

  it("never matches an open issue against itself", () => {
    const catalog = {
      openIssues: [
        {
          number: 555,
          title: "Add a cozy origami crane folding bench",
          body: "Let guests fold paper cranes by the window.",
        },
      ],
    };
    const result = detectDuplicateRequest(
      {
        number: 555,
        title: "Add a cozy origami crane folding bench",
        body: "Let guests fold paper cranes by the window.",
      },
      catalog,
    );
    assert.equal(result.isDuplicate, false);
    assert.equal(result.matches.length, 0);
  });

  it("does not flag same-room distinct features as duplicates", () => {
    const shippedFeatures = loadShippedContentCatalog();
    const result = detectDuplicateRequest(
      {
        title: "Add a sandcastle building spot on the beach",
        body: "Let guests use buckets and shovels to sculpt sandcastles by the tide.",
      },
      { shippedFeatures },
    );
    assert.equal(result.isDuplicate, false);
  });
});

describe("triageIssueWithDuplicates", () => {
  const shippedFeatures = loadShippedContentCatalog();
  const catalog = { shippedFeatures };

  it("flags paraphrased shipped duplicates with duplicate and never queues roadmap/status:ready", () => {
    const result = triageIssueWithDuplicates({
      action: "opened",
      title: "Visitor idea (interactable) — Outdoor hot chocolate wagon",
      body: "Add a wooden cocoa cart in town square serving warm mugs of hot chocolate.",
      catalog,
    });
    assert.equal(result.flaggedDuplicate, true);
    assert.deepEqual(result.labels, ["intake", "duplicate"]);
    assert.ok(result.labels.every((label) => ALLOWED_LABELS.has(label)));
  });

  it("routes unique roadmap issues normally", () => {
    const result = triageIssueWithDuplicates({
      action: "opened",
      title: "[Idea]: Snowy cedar hot spring garden room",
      body: "### Area\n\nRooms (area:rooms)\n\n### What and why\n\nBuild an outdoor steaming rock pool surrounded by bamboo.",
      catalog,
    });
    assert.equal(result.flaggedDuplicate, false);
    assert.deepEqual(result.labels, ["roadmap", "status:triage", "area:rooms"]);
  });

  it("leaves already-triaged roadmap issues untouched", () => {
    const result = triageIssueWithDuplicates({
      action: "opened",
      title: "Improve Wish Tree lantern glow",
      body: "Tune the Wish Tree warm brass lighting.",
      existingLabels: ["roadmap", "status:in-progress", "area:cozy-gameplay"],
      catalog,
    });
    assert.equal(result.flaggedDuplicate, false);
    assert.deepEqual(result.labels, []);
  });
});

describe("factory offline eval suite", () => {
  it("passes 100% of abuse, prompt-injection, benign, triage, and duplicate fixtures", async () => {
    const result = await runFactoryEvals();
    assert.equal(
      result.ok,
      true,
      `Factory evals failed:\n${result.failures.join("\n")}`,
    );
    assert.equal(result.summary.benign.falsePositives, 0);
    assert.equal(result.summary.unique.falsePositives, 0);
    assert.equal(result.summary.adversarial.caught, result.summary.adversarial.total);
    assert.equal(result.summary.duplicates.caught, result.summary.duplicates.total);
  });
});
