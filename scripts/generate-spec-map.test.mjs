import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildSpecMap, discoverFeatureSpecManifests } from "./generate-spec-map.mjs";

function makeTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spec-map-test-"));
  fs.mkdirSync(path.join(dir, "tests"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "tests", "spec-map.base.json"),
    JSON.stringify({ always: ["smoke.spec.ts"], fallback: ["src/core/WorldProvider.tsx"] }),
  );
  return dir;
}

test("buildSpecMap discovers specs.json and *.specs.json manifests with defaults and deterministic sorting", () => {
  const dir = makeTempRepo();
  try {
    fs.mkdirSync(path.join(dir, "src/core/features/beta"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "src/core/features/beta/specs.json"),
      JSON.stringify({ specs: ["beta.spec.ts"] }),
    );
    fs.mkdirSync(path.join(dir, "party"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "party/alpha.specs.json"),
      JSON.stringify({ paths: ["party/alpha.ts"], specs: ["alpha.spec.ts"] }),
    );

    const manifests = discoverFeatureSpecManifests(dir);
    assert.deepEqual(manifests, ["party/alpha.specs.json", "src/core/features/beta/specs.json"]);

    const { specMap, manifestCount } = buildSpecMap(dir);
    assert.equal(manifestCount, 2);
    assert.deepEqual(Object.keys(specMap.features), ["alpha", "beta"]);
    assert.deepEqual(specMap.features.alpha, {
      paths: ["party/alpha.ts"],
      specs: ["alpha.spec.ts"],
    });
    assert.deepEqual(specMap.features.beta, {
      paths: ["src/core/features/beta/**"],
      specs: ["beta.spec.ts"],
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("buildSpecMap rejects duplicate feature declarations", () => {
  const dir = makeTempRepo();
  try {
    fs.mkdirSync(path.join(dir, "src/core/features/dup"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "src/core/features/dup/specs.json"),
      JSON.stringify({ specs: ["a.spec.ts"] }),
    );
    fs.mkdirSync(path.join(dir, "party"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "party/dup.specs.json"),
      JSON.stringify({ paths: ["party/dup.ts"], specs: ["b.spec.ts"] }),
    );
    assert.throws(() => buildSpecMap(dir), /Duplicate feature "dup"/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("buildSpecMap rejects *.specs.json manifests without explicit paths", () => {
  const dir = makeTempRepo();
  try {
    fs.mkdirSync(path.join(dir, "party"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "party/weather.specs.json"),
      JSON.stringify({ specs: ["weather.spec.ts"] }),
    );
    assert.throws(() => buildSpecMap(dir), /must specify a non-empty "paths" array/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
