import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const CONTENT_BLOCKED_GLOBALS = [
  ["fetch", "Direct fetch() is blocked in src/content/. Use usePersistentState() from @sdk instead."],
  ["XMLHttpRequest", "Direct network requests are blocked in src/content/."],
  ["WebSocket", "Direct WebSockets are blocked in src/content/. Use @sdk PartyKit hooks instead."],
  ["EventSource", "Direct network requests are blocked in src/content/."],
  ["RTCPeerConnection", "Direct network requests are blocked in src/content/."],
  ["BroadcastChannel", "Cross-context messaging is blocked in src/content/."],
  ["postMessage", "Cross-context messaging is blocked in src/content/."],
  ["Image", "Use procedural geometry; image requests are blocked in src/content/."],
  ["Worker", "Workers are blocked in src/content/."],
  ["SharedWorker", "Workers are blocked in src/content/."],
  ["importScripts", "Loading scripts is blocked in src/content/."],
  ["localStorage", "Use usePersistentState() or useRoomLiveState() from @sdk instead of localStorage."],
  ["sessionStorage", "sessionStorage is blocked in src/content/."],
  ["indexedDB", "Browser storage is blocked in src/content/."],
  ["caches", "Browser storage is blocked in src/content/."],
  ["cookieStore", "Cookies are blocked in src/content/."],
  ["location", "Navigation is blocked in src/content/."],
  ["history", "Navigation is blocked in src/content/."],
  ["navigation", "Navigation is blocked in src/content/."],
  ["open", "Opening windows is blocked in src/content/."],
  ["globalThis", "Global object access is blocked in src/content/."],
  ["self", "Global object access is blocked in src/content/."],
  ["global", "Global object access is blocked in src/content/."],
  ["frames", "Global object access is blocked in src/content/."],
  ["parent", "Global object access is blocked in src/content/."],
  ["top", "Global object access is blocked in src/content/."],
  ["opener", "Global object access is blocked in src/content/."],
  ["Function", "The Function constructor is blocked in src/content/."],
  ["process", "Server environment access is blocked in src/content/."],
  ["require", "CommonJS require is blocked in src/content/. Use static imports."],
  ["module", "CommonJS globals are blocked in src/content/."],
  ["exports", "CommonJS globals are blocked in src/content/."],
  ["__dirname", "Node globals are blocked in src/content/."],
  ["__filename", "Node globals are blocked in src/content/."],
  ["Buffer", "Node globals are blocked in src/content/."],
  ["Deno", "Runtime globals are blocked in src/content/."],
  ["Bun", "Runtime globals are blocked in src/content/."],
];

// Raw GitHub writers that act as the signed-in visitor; content must use the core confirmation flow.
const CONTENT_BLOCKED_SDK_WRITERS = ["postGitHubComment", "submitIdea"];

// Browser objects content may touch, limited to the members existing modules need.
const WINDOW_MEMBERS =
  "addEventListener|removeEventListener|setTimeout|clearTimeout|setInterval|clearInterval|requestAnimationFrame|cancelAnimationFrame|devicePixelRatio|matchMedia|innerWidth|innerHeight";
const DOCUMENT_MEMBERS =
  "createElement|documentElement|fonts|hidden|visibilityState|activeElement|addEventListener|removeEventListener";
const NAVIGATOR_MEMBERS = "clipboard";
const CLIPBOARD_MEMBERS = "writeText";

const RESTRICTED_PROPERTIES =
  "innerHTML|outerHTML|insertAdjacentHTML|srcdoc|cookie|defaultView|ownerDocument|contentWindow|contentDocument|sendBeacon|constructor|__proto__|__defineGetter__|__defineSetter__";
const RESTRICTED_PROPERTY_MESSAGE =
  "Raw HTML, cookies, window handles and constructor access are forbidden in src/content/.";

function allowMembersOnly(object, members) {
  const message = `Only ${object}.{${members.split("|").join(", ")}} is allowed in src/content/.`;
  return [
    {
      selector: `Identifier[name='${object}']:not(MemberExpression[computed=false] > Identifier.object):not(MemberExpression[computed=false] > Identifier.property):not(Property > Identifier.key)`,
      message,
    },
    {
      selector: `MemberExpression[object.type='Identifier'][object.name='${object}']:not([computed=false][property.name=/^(${members})$/])`,
      message,
    },
  ];
}

const CONTENT_RESTRICTED_SYNTAX = [
  {
    selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
    message: "dangerouslySetInnerHTML is forbidden in src/content/.",
  },
  ...allowMembersOnly("window", WINDOW_MEMBERS),
  ...allowMembersOnly("document", DOCUMENT_MEMBERS),
  ...allowMembersOnly("navigator", NAVIGATOR_MEMBERS),
  {
    selector: `MemberExpression[object.name='navigator'][property.name='clipboard']:not(MemberExpression[computed=false][property.name=/^(${CLIPBOARD_MEMBERS})$/] > MemberExpression.object)`,
    message: "Only navigator.clipboard.writeText is allowed in src/content/.",
  },
  {
    selector: "MemberExpression[object.name='document'][property.name='createElement']:not(CallExpression[arguments.length=1][arguments.0.value='canvas'] > MemberExpression.callee)",
    message: "Only document.createElement(\"canvas\") is allowed in src/content/.",
  },
  {
    selector: `MemberExpression[property.name=/^(${RESTRICTED_PROPERTIES})$/]`,
    message: RESTRICTED_PROPERTY_MESSAGE,
  },
  {
    selector: `MemberExpression[computed=true][property.type='Literal'][property.value=/^(${RESTRICTED_PROPERTIES})$/]`,
    message: RESTRICTED_PROPERTY_MESSAGE,
  },
  {
    selector: `ObjectPattern > Property[key.name=/^(${RESTRICTED_PROPERTIES})$/], ObjectPattern > Property[key.value=/^(${RESTRICTED_PROPERTIES})$/]`,
    message: RESTRICTED_PROPERTY_MESSAGE,
  },
  {
    selector: "ObjectPattern > Property[computed=true][key.type!='Literal']",
    message: "Computed destructuring keys are forbidden in src/content/.",
  },
  {
    selector: "MemberExpression[computed=true] > TemplateLiteral.property, MemberExpression[computed=true] > BinaryExpression.property[operator='+']:has(Literal[raw=/^['\"]/], TemplateLiteral)",
    message: "Property names built from strings are forbidden in src/content/. Use a plain property name.",
  },
  {
    selector: "ImportExpression",
    message: "Dynamic import() is forbidden in src/content/. Use static imports.",
  },
  {
    selector: "MetaProperty[meta.name='import']",
    message: "import.meta is forbidden in src/content/.",
  },
  {
    selector: "TSImportEqualsDeclaration[moduleReference.type='TSExternalModuleReference']",
    message: "import = require() is forbidden in src/content/. Use static imports.",
  },
  {
    selector: "TSExternalModuleReference",
    message: "require() module references are forbidden in src/content/.",
  },
];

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
      "tests/fixtures/**",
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
    files: ["src/content/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"],
    linterOptions: {
      noInlineConfig: true,
      reportUnusedDisableDirectives: "off",
    },
    rules: {
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      "no-script-url": "error",
      "no-restricted-globals": [
        "error",
        ...CONTENT_BLOCKED_GLOBALS.map(([name, message]) => ({ name, message })),
      ],
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@sdk",
              importNames: CONTENT_BLOCKED_SDK_WRITERS,
              message:
                "Content must not post to GitHub directly. Use requestGitHubComment() or requestIdeaSubmission() so the visitor confirms the exact text.",
            },
          ],
          patterns: [
            {
              group: ["@/core/*", "@/core", "**/core", "**/core/*", "**/core/**", "@/app", "@/app/**"],
              message:
                "Community modules must import from @sdk, not internal @/core modules.",
            },
            {
              group: ["@/sdk", "@/sdk/**", "**/sdk", "**/sdk/**"],
              message: "Community modules must import from @sdk, not internal SDK files.",
            },
            {
              regex: "^@sdk/(?!vinyl/player$)",
              message: "Community modules must import from @sdk, not internal SDK files.",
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
      "no-restricted-syntax": ["error", ...CONTENT_RESTRICTED_SYNTAX],
    },
  },
];

export default eslintConfig;
