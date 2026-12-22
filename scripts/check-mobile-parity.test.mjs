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
  assert.match(errors[0], /enables four-way directional keys, but <TouchPad> does not provide layout="four-way"/);
});

test("rejects four-way useGameInput() paired with horizontal-only <TouchPad>", () => {
  const errors = checkContentModuleMobileParity(
    parseModules({
      "src/content/interactables/mini/index.tsx": `
        import { TouchPad, useGameInput } from "@sdk";
        export function Overlay() {
          const input = useGameInput({ directions: "four-way", actionKeys: {} });
          return <TouchPad input={input} layout="horizontal" />;
        }
      `,
    }),
  );
  assert.equal(errors.length, 1);
  assert.match(errors[0], /enables four-way directional keys, but <TouchPad> does not provide layout="four-way"/);
});

test("rejects useGameInput() action IDs missing from <TouchPad actions>", () => {
  const errors = checkContentModuleMobileParity(
    parseModules({
      "src/content/interactables/mini/index.tsx": `
        import { TouchPad, useGameInput } from "@sdk";
        export function Overlay() {
          const input = useGameInput({ directions: "none", actionKeys: { " ": "jump", k: "spike" } });
          return <TouchPad input={input} layout="none" actions={[{ id: "jump", label: "Jump" }]} />;
        }
      `,
    }),
  );
  assert.equal(errors.length, 1);
  assert.match(errors[0], /binds action\(s\) \[spike\] missing from <TouchPad/);
});

test("accepts useGameInput(namedOptions) with directional-only <TouchPad>", () => {
  const errors = checkContentModuleMobileParity(
    parseModules({
      "src/content/interactables/mini/index.tsx": `
        import { TouchPad, useGameInput } from "@sdk";
        const opts = { directions: "horizontal" as const, actionKeys: {} };
        export function Overlay() {
          const input = useGameInput(opts);
          return <TouchPad input={input} layout="horizontal" />;
        }
      `,
    }),
  );
  assert.deepEqual(errors, []);
});

test("rejects unbound second useGameInput() and arbitrary raw keydown even when module has a TouchPad", () => {
  const errors = checkContentModuleMobileParity(
    parseModules({
      "src/content/rooms/arcade-test/gameA.tsx": `
        import { TouchPad, useGameInput } from "@sdk";
        export function GameA() {
          const inputA = useGameInput({ directions: "horizontal", actionKeys: { " ": "fire" } });
          const inputB = useGameInput({ directions: "four-way", actionKeys: { " ": "jump" } });
          return (
            <div>
              <span>{inputB.current.x}</span>
              <TouchPad input={inputA} layout="horizontal" actions={[{ id: "fire", label: "Fire" }]} />
            </div>
          );
        }
      `,
      "src/content/rooms/arcade-test/secret.tsx": `
        import { useEffect } from "react";
        export function Secret({ trigger }: { trigger: () => void }) {
          useEffect(() => {
            const onKey = (e: KeyboardEvent) => { if (e.key === "z") trigger(); };
            window.addEventListener("keydown", onKey);
            return () => window.removeEventListener("keydown", onKey);
          }, [trigger]);
          return null;
        }
      `,
    }),
  );
  assert.equal(errors.length, 2);
  assert.match(errors[0], /calls useGameInput\(\) without rendering <TouchPad>/);
  assert.match(errors[1], /raw window\.addEventListener\("keydown"/);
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

test("rejects non-Escape action inside if (event.key !== 'Escape') branch", () => {
  const errors = checkContentModuleMobileParity(
    parseModules({
      "src/content/interactables/cheat/index.tsx": `
        import { useEffect } from "react";
        export function Cheat({ fire }: { fire: () => void }) {
          useEffect(() => {
            function onKey(event: KeyboardEvent) {
              if (event.key !== "Escape") {
                fire();
              }
            }
            document.addEventListener("keydown", onKey);
            return () => document.removeEventListener("keydown", onKey);
          }, [fire]);
          return null;
        }
      `,
    }),
  );
  assert.equal(errors.length, 1);
  assert.match(errors[0], /raw document\.addEventListener\("keydown"/);
});

test("rejects keyboard-only button, MenuTabs, and capture-phase JSX key handlers", () => {
  const errors = checkContentModuleMobileParity(
    parseModules({
      "src/content/interactables/synth/index.tsx": `
        export function Synth({ play }: { play: (k: string) => void }) {
          return (
            <div>
              <div tabIndex={0} onKeyDown={(e) => play(e.key)}>Press A-G</div>
              <div tabIndex={0} onKeyDownCapture={(e) => play(e.key)}>Capture</div>
              <button type="button" onKeyDown={(e) => play(e.key)}>No click</button>
              <MenuTabs onKeyDown={(e) => play(e.key)} />
            </div>
          );
        }
      `,
    }),
  );
  assert.equal(errors.length, 4);
  assert.match(errors[0], /<div>/);
  assert.match(errors[1], /<div>/);
  assert.match(errors[2], /<button>/);
  assert.match(errors[3], /<MenuTabs>/);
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
              <form onSubmit={submit}>
                <button onKeyDown={(e) => { if (e.key === "Enter") submit(); }}>Implicit Submit</button>
              </form>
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

test("accepts cross-file TouchPad even when the hook's file renders an unrelated TouchPad", () => {
  const errors = checkContentModuleMobileParity(
    parseModules({
      "src/content/interactables/multi/index.tsx": `
        import { useGameInput, TouchPad } from "@sdk";
        export function useRemoteControls() {
          const remote = useGameInput({ directions: "horizontal", actionKeys: { Space: "jump" } });
          return remote;
        }
        export function LocalGame() {
          const local = useGameInput({ directions: "four-way", actionKeys: {} });
          return <TouchPad input={local} layout="four-way" />;
        }
      `,
      "src/content/interactables/multi/RemotePad.tsx": `
        import { TouchPad } from "@sdk";
        export function RemotePad({ input }: { input: any }) {
          return <TouchPad input={input} layout="horizontal" actions={[{ id: "jump", label: "Jump" }]} />;
        }
      `,
    }),
  );
  assert.deepEqual(errors, []);
});

test("accepts Escape-only short-circuit and switch dismissal handlers while rejecting non-Escape switch cases", () => {
  const validErrors = checkContentModuleMobileParity(
    parseModules({
      "src/content/interactables/dialog/index.tsx": `
        import { useEffect } from "react";
        export function Dialog({ onClose }: { onClose: () => void }) {
          useEffect(() => {
            const onShort = (e: KeyboardEvent) => e.key === "Escape" && onClose();
            const onSwitch = (e: KeyboardEvent) => {
              switch (e.key) {
                case "Escape":
                case "Esc":
                  onClose();
                  break;
              }
            };
            window.addEventListener("keydown", onShort);
            window.addEventListener("keydown", onSwitch);
            return () => {
              window.removeEventListener("keydown", onShort);
              window.removeEventListener("keydown", onSwitch);
            };
          }, [onClose]);
          return <div onKeyDown={(e) => { e.key === "Escape" && onClose(); }} />;
        }
      `,
    }),
  );
  assert.deepEqual(validErrors, []);

  const invalidErrors = checkContentModuleMobileParity(
    parseModules({
      "src/content/interactables/dialog-bad/index.tsx": `
        import { useEffect } from "react";
        export function DialogBad({ onClose, fire }: { onClose: () => void; fire: () => void }) {
          useEffect(() => {
            const onSwitch = (e: KeyboardEvent) => {
              switch (e.key) {
                case "Escape":
                  onClose();
                  break;
                default:
                  fire();
              }
            };
            window.addEventListener("keydown", onSwitch);
            return () => window.removeEventListener("keydown", onSwitch);
          }, [onClose, fire]);
          return null;
        }
      `,
    }),
  );
  assert.equal(invalidErrors.length, 1);
});

test("resolves local constant useGameInput options and rejects empty TouchPads for dynamic options", () => {
  const constErrors = checkContentModuleMobileParity(
    parseModules({
      "src/content/interactables/const-opts/index.tsx": `
        import { useGameInput, TouchPad } from "@sdk";
        const OPTS = { directions: "four-way", actionKeys: { Space: "jump" } } as const;
        export function ConstOpts() {
          const input = useGameInput(OPTS);
          return <TouchPad input={input} layout="horizontal" />;
        }
      `,
    }),
  );
  assert.equal(constErrors.length, 2);
  assert.match(constErrors[0], /four-way directional keys/);
  assert.match(constErrors[1], /provides no actions/);

  const emptyPadErrors = checkContentModuleMobileParity(
    parseModules({
      "src/content/interactables/empty-pad/index.tsx": `
        import { useGameInput, TouchPad } from "@sdk";
        export function EmptyPad({ opts }: { opts: any }) {
          const input = useGameInput(opts);
          return <TouchPad input={input} layout="none" />;
        }
      `,
    }),
  );
  assert.equal(emptyPadErrors.length, 1);
  assert.match(emptyPadErrors[0], /renders neither directions nor action buttons/);
});

test("ignores always-disabled TouchPad directions and action buttons", () => {
  const errors = checkContentModuleMobileParity(
    parseModules({
      "src/content/interactables/disabled-pad/index.tsx": `
        import { useGameInput, TouchPad } from "@sdk";
        export function DisabledPad() {
          const input = useGameInput({
            directions: "four-way",
            actionKeys: { Space: "jump", KeyR: "restart" },
          });
          return (
            <TouchPad
              input={input}
              layout="four-way"
              directionsDisabled
              actions={[
                { id: "jump", label: "Jump", disabled: true },
                { id: "restart", label: "Restart", disabled: false },
              ]}
            />
          );
        }
      `,
    }),
  );
  assert.equal(errors.length, 2);
  assert.match(errors[0], /four-way directional keys/);
  assert.match(errors[1], /\[jump\] missing from <TouchPad/);
});

test("handles shadowed constants, spread options/props, void ternary calls, collection calls, and element addEventListener", () => {
  const validSpreadAndShadow = checkContentModuleMobileParity(
    parseModules({
      "src/content/interactables/spread-shadow/index.tsx": `
        import { useGameInput, TouchPad } from "@sdk";
        const LAYOUT = "none";
        export function Game({ sharedOpts, padProps }: { sharedOpts: any; padProps: any }) {
          const LAYOUT = "four-way";
          const input = useGameInput({ ...sharedOpts });
          return <TouchPad input={input} layout={LAYOUT} {...padProps} />;
        }
      `,
    }),
  );
  assert.deepEqual(validSpreadAndShadow, []);

  const invalidEdgeCases = checkContentModuleMobileParity(
    parseModules({
      "src/content/interactables/edge-bad/index.tsx": `
        import { useEffect, useRef } from "react";
        import { useGameInput, TouchPad } from "@sdk";
        export function EdgeBad({ onClose, fire }: { onClose: () => void; fire: () => void }) {
          const canvasRef = useRef<HTMLCanvasElement>(null);
          const input = useGameInput({ directions: "horizontal", actionKeys: {} });
          useEffect(() => {
            const seen = new Set<string>();
            const onTernary = (e: KeyboardEvent) => (e.key === "Escape" ? onClose() : void fire());
            const onSet = (e: KeyboardEvent) => { seen.add(e.key); fire(); };
            const onCanvasKey = (e: KeyboardEvent) => { if (e.key === "f") fire(); };
            window.addEventListener("keydown", onTernary);
            window.addEventListener("keydown", onSet);
            canvasRef.current?.addEventListener("keydown", onCanvasKey);
          }, [onClose, fire]);
          return <TouchPad input={input} layout="horizontal" />;
        }
      `,
    }),
  );
  assert.equal(invalidEdgeCases.length, 3);
  assert.match(invalidEdgeCases[2], /canvasRef\.current\?\.addEventListener|canvasRef\.current/);
});

test("live repository passes mobile parity checks", () => {
  const result = checkRepoMobileParity(process.cwd());
  assert.deepEqual(result.errors, []);
  assert.ok(result.contentModules > 0);
  assert.ok(result.coreFiles > 0);
});
