import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  checkContentModuleMobileParity,
  checkCoreMobileParity,
  checkRepoMobileParity,
  parseSource,
} from "./check-mobile-parity.mjs";

function parseModules(entries) {
  return Object.entries(entries).map(([relFile, code]) => ({
    relFile,
    sourceFile: parseSource(relFile, code),
  }));
}

test("rejects useGameInput() without <TouchPad>", () => {
  const errors = checkContentModuleMobileParity(
    parseModules({
      "src/content/interactables/mini/index.tsx": `
        import { useGameInput } from "@sdk";
        export function Overlay() {
          const input = useGameInput({ directions: "horizontal", actionKeys: { " ": "jump" } });
          return <div>{input.current.x}</div>;
        }
      `,
    }),
  );
  assert.equal(errors.length, 1);
  assert.match(errors[0], /calls useGameInput\(\) without rendering <TouchPad>/);
});

test("rejects useGameInput() with directions when <TouchPad layout='none'>", () => {
  const errors = checkContentModuleMobileParity(
    parseModules({
      "src/content/interactables/mini/index.tsx": `
        import { TouchPad, useGameInput } from "@sdk";
        export function Overlay() {
          const input = useGameInput({ directions: "four-way", actionKeys: { " ": "fire" } });
          return <TouchPad input={input} layout="none" actions={[{ id: "fire", label: "Fire" }]} />;
        }
      `,
    }),
  );
  assert.equal(errors.length, 1);
  assert.match(errors[0], /enables directional keys, but <TouchPad> sets layout="none"/);
});

test("rejects useGameInput() with actionKeys when <TouchPad> has no actions", () => {
  const errors = checkContentModuleMobileParity(
    parseModules({
      "src/content/interactables/mini/index.tsx": `
        import { TouchPad, useGameInput } from "@sdk";
        export function Overlay() {
          const input = useGameInput({ directions: "horizontal", actionKeys: { " ": "jump" } });
          return <TouchPad input={input} layout="horizontal" />;
        }
      `,
    }),
  );
  assert.equal(errors.length, 1);
  assert.match(errors[0], /enables action keys, but <TouchPad> provides no actions/);
});

test("accepts useGameInput() paired with matching <TouchPad> across module files", () => {
  const errors = checkContentModuleMobileParity(
    parseModules({
      "src/content/interactables/mini/useControls.ts": `
        import { useGameInput } from "@sdk";
        export function useControls() {
          return useGameInput({ directions: "none", actionKeys: { h: "hit" } });
        }
      `,
      "src/content/interactables/mini/index.tsx": `
        import { TouchPad } from "@sdk";
        import { useControls } from "./useControls";
        export function Overlay() {
          const input = useControls();
          return <TouchPad input={input} layout="none" actions={[{ id: "hit", label: "Hit" }]} />;
        }
      `,
    }),
  );
  assert.deepEqual(errors, []);
});

test("accepts useGameInput() with empty actionKeys and directional-only <TouchPad>", () => {
  const errors = checkContentModuleMobileParity(
    parseModules({
      "src/content/interactables/mini/index.tsx": `
        import { TouchPad, useGameInput } from "@sdk";
        export function Overlay() {
          const input = useGameInput({ directions: "horizontal", actionKeys: {} });
          return <TouchPad input={input} layout="horizontal" />;
        }
      `,
    }),
  );
  assert.deepEqual(errors, []);
});

test("rejects raw window/document keydown listener without touch analog", () => {
  const errors = checkContentModuleMobileParity(
    parseModules({
      "src/content/rooms/piano/index.tsx": `
        import { useEffect } from "react";
        export function Piano({ play }: { play: () => void }) {
          useEffect(() => {
            function onKey(event: KeyboardEvent) {
              if (event.key === "f") play();
            }
            window.addEventListener("keydown", onKey);
            return () => window.removeEventListener("keydown", onKey);
          }, [play]);
          return null;
        }
      `,
    }),
  );
  assert.equal(errors.length, 1);
  assert.match(errors[0], /raw window\.addEventListener\("keydown"/);
});

test("accepts Escape-only document keydown listener", () => {
  const errors = checkContentModuleMobileParity(
    parseModules({
      "src/content/interactables/sheet/index.tsx": `
        import { useEffect } from "react";
        export function Sheet({ onClose }: { onClose: () => void }) {
          useEffect(() => {
            function onKey(event: KeyboardEvent) {
              if (event.key !== "Escape") return;
              event.stopPropagation();
              onClose();
            }
            document.addEventListener("keydown", onKey);
            return () => document.removeEventListener("keydown", onKey);
          }, [onClose]);
          return null;
        }
      `,
    }),
  );
  assert.deepEqual(errors, []);
});

test("accepts gesture-unlock keydown listener paired with pointerdown", () => {
  const errors = checkContentModuleMobileParity(
    parseModules({
      "src/content/rooms/chimes/index.tsx": `
        import { useEffect } from "react";
        export function Chimes({ unlock }: { unlock: () => void }) {
          useEffect(() => {
            window.addEventListener("keydown", unlock);
            window.addEventListener("pointerdown", unlock);
            return () => {
              window.removeEventListener("keydown", unlock);
              window.removeEventListener("pointerdown", unlock);
            };
          }, [unlock]);
          return null;
        }
      `,
    }),
  );
  assert.deepEqual(errors, []);
});

test("rejects keyboard-only JSX onKeyDown on a non-form element", () => {
  const errors = checkContentModuleMobileParity(
    parseModules({
      "src/content/interactables/synth/index.tsx": `
        export function Synth({ play }: { play: (k: string) => void }) {
          return <div tabIndex={0} onKeyDown={(e) => play(e.key)}>Press A-G</div>;
        }
      `,
    }),
  );
  assert.equal(errors.length, 1);
  assert.match(errors[0], /<div> attaches a keyboard handler without a touch\/pointer analog/);
});

test("accepts JSX onKeyDown on native form/button elements and pointer-equipped divs", () => {
  const errors = checkContentModuleMobileParity(
    parseModules({
      "src/content/interactables/form/index.tsx": `
        export function Panel({ submit, tap }: { submit: () => void; tap: () => void }) {
          return (
            <div>
              <input onKeyDown={(e) => { if (e.key === "Enter") submit(); }} />
              <textarea onKeyDown={(e) => { if (e.key === "Enter") submit(); }} />
              <button type="button" onKeyDown={(e) => { if (e.key === "Enter") submit(); }} onClick={submit}>Send</button>
              <div role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === " ") tap(); }} onPointerDown={tap}>Tap</div>
              <div role="log" tabIndex={0} onKeyDown={(e) => { if (e.key === " ") e.stopPropagation(); }}>Log</div>
            </div>
          );
        }
      `,
    }),
  );
  assert.deepEqual(errors, []);
});

test("checkCoreMobileParity rejects keyboard-only core feature and accepts touch-backed core feature", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mobile-parity-core-"));
  try {
    const coreDir = path.join(tmp, "src", "core");
    fs.mkdirSync(coreDir, { recursive: true });

    fs.writeFileSync(
      path.join(coreDir, "KeyboardOnly.tsx"),
      `
        import { useEffect } from "react";
        export function KeyboardOnly({ trigger }: { trigger: () => void }) {
          useEffect(() => {
            const onKey = (e: KeyboardEvent) => { if (e.key === "g") trigger(); };
            window.addEventListener("keydown", onKey);
            return () => window.removeEventListener("keydown", onKey);
          }, [trigger]);
          return <div>Press G</div>;
        }
      `,
    );

    fs.writeFileSync(
      path.join(coreDir, "TouchBacked.tsx"),
      `
        import { useEffect } from "react";
        export function TouchBacked({ trigger }: { trigger: () => void }) {
          useEffect(() => {
            const onKey = (e: KeyboardEvent) => { if (e.key === "g") trigger(); };
            window.addEventListener("keydown", onKey);
            return () => window.removeEventListener("keydown", onKey);
          }, [trigger]);
          return <button type="button" onClick={trigger}>Go</button>;
        }
      `,
    );

    const { errors } = checkCoreMobileParity(tmp, {});
    assert.equal(errors.length, 1);
    assert.match(errors[0], /src\/core\/KeyboardOnly\.tsx/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("live repository passes mobile parity checks", () => {
  const result = checkRepoMobileParity(process.cwd());
  assert.deepEqual(result.errors, []);
  assert.ok(result.contentModules > 0);
  assert.ok(result.coreFiles > 0);
});
