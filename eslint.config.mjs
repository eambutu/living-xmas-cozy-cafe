import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  {
    ignores: [
      ".next/**",
      ".wrangler/**",
      ".partykit/**",
      "node_modules/**",
      "playwright-report/**",
      "test-results/**",
      "next-env.d.ts",
      "src/generated-content.ts",
      "src/generated-content-loaders.ts",
    ],
  },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    files: ["src/core/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          group: ["**/content/**"],
          message: "Read content definitions through the registry and shared features through @sdk.",
        }, {
          group: ["**/generated-content", "@/generated-content"],
          message: "Load content through generated-content-loaders so the kill switch can skip disabled modules.",
        }],
      }],
    },
  },
  {
    files: ["party/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          group: ["**/content/**"],
          message: "The PartyServer Worker must not bundle auto-mergeable content. Keep server data in party/.",
        }],
      }],
    },
  },
  {
    // Sandbox & safety guardrails for open community content PRs
    files: ["src/content/**/*.{ts,tsx}"],
    rules: {
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      "no-script-url": "error",
      "no-restricted-globals": [
        "error",
        {
          name: "fetch",
          message:
            "Direct fetch() is blocked in src/content/. Use usePersistentState() from @sdk instead.",
        },
        {
          name: "XMLHttpRequest",
          message: "Direct network requests are blocked in src/content/.",
        },
        {
          name: "WebSocket",
          message:
            "Direct WebSockets are blocked in src/content/. Use @sdk PartyKit hooks instead.",
        },
        {
          name: "localStorage",
          message:
            "Use usePersistentState() or useRoomLiveState() from @sdk instead of localStorage.",
        },
        {
          name: "sessionStorage",
          message: "sessionStorage is blocked in src/content/.",
        },
      ],
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/core/*", "@/core", "../core/*", "../../core/*"],
              message:
                "Community modules must import from @sdk, not internal @/core modules.",
            },
          ],
        },
      ],
      "no-restricted-properties": [
        "error",
        {
          object: "document",
          property: "cookie",
          message: "Accessing document.cookie is forbidden in src/content/.",
        },
        {
          object: "window",
          property: "location",
          message: "Modifying window.location is forbidden in src/content/.",
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: "dangerouslySetInnerHTML is forbidden in src/content/.",
        },
      ],
    },
  },
];

export default eslintConfig;
