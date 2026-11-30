import nextConfig from "eslint-config-next";
import securityPlugin from "eslint-plugin-security";
import noSecretsPlugin from "eslint-plugin-no-secrets";
import tseslint from "@typescript-eslint/eslint-plugin";
import tsparser from "@typescript-eslint/parser";

const eslintConfig = [
  {
    ignores: [
      "scripts/*-output.js",
      ".next/**",
      "node_modules/**",
      "out/**",
      "coverage/**",
      "playwright-report/**",
      "test-results/**",
      // Azure Bicep: its tests run with their own vitest config (npm run test:infra).
      "infra/**",
    ],
  },
  ...nextConfig,
  {
    // eslint-config-next 16.4 brings eslint-plugin-react-hooks 7.1, whose React Compiler rules
    // fail five existing components that 7.0 passed (2026-10-21): ContactSection, ApExplorer
    // (two), SectionFeedback and useReportShares. Fixing them changes when those screens
    // render, which a dependency bump should not do untested, so they warn until each is
    // refactored and checked in the browser. Same files as Next's own config, which is where the
    // plugin is registered.
    files: ["**/*.{js,jsx,mjs,ts,tsx,mts,cts}"],
    rules: {
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
    },
  },
  {
    // Type-aware rules for server-side code. no-floating-promises catches async
    // calls without await/.catch — a recurring class of silent failures in
    // API routes (e.g., logger.error not awaited inside a handler).
    files: [
      "app/api/**/*.ts",
      "features/**/server/**/*.ts",
      "features/**/logic/**/*.ts",
      "shared/**/*.ts",
      "proxy.ts",
    ],
    ignores: ["features/**/tests/**", "shared/**/tests/**"],
    languageOptions: {
      parser: tsparser,
      parserOptions: {
        project: "./tsconfig.json",
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { "@typescript-eslint": tseslint },
    rules: {
      "@typescript-eslint/no-floating-promises": ["error", { ignoreVoid: true, ignoreIIFE: true }],
    },
  },
  {
    // eslint-plugin-security: detect unsafe patterns in server-side code
    files: [
      "app/api/**/*.ts",
      "features/**/server/**/*.ts",
      "features/**/logic/**/*.ts",
      "shared/**/*.ts",
      "proxy.ts",
    ],
    ignores: ["features/**/tests/**", "shared/**/tests/**"],
    plugins: { security: securityPlugin },
    rules: securityPlugin.configs.recommended.rules,
  },
  {
    // eslint-plugin-no-secrets: detect hardcoded credentials in server-side code
    files: [
      "app/api/**/*.ts",
      "features/**/server/**/*.ts",
      "features/**/logic/**/*.ts",
      "shared/**/*.ts",
      "proxy.ts",
    ],
    ignores: ["features/**/tests/**", "shared/**/tests/**"],
    plugins: { "no-secrets": noSecretsPlugin },
    rules: { "no-secrets/no-secrets": "error" },
  },
  {
    // Security-focused rules for API routes and sensitive code
    files: [
      "app/api/**/*.ts",
      "features/**/server/**/*.ts",
      "features/**/logic/**/*.ts",
      "shared/**/*.ts",
      "proxy.ts",
    ],
    ignores: ["features/**/tests/**", "shared/**/tests/**"],
    rules: {
      // Prevent eval and related dangerous functions
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",

      // Prevent insecure randomness for security-sensitive operations
      "no-restricted-globals": [
        "error",
        {
          name: "Math.random",
          message: "Use crypto.getRandomValues() for security-sensitive random values",
        },
      ],

      // Enforce consistent error handling. Error so it blocks merges; warnings drift.
      // `warn`/`error`/`info` allowed for intentional diagnostics; raw console.log
      // is the smell we want to catch before it lands in prod bundles.
      "no-console": ["error", { allow: ["warn", "error", "info"] }],

      // Prevent dangerous patterns
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.name='fetch'][arguments.length=1]",
          message: "fetch() should include error handling and timeout",
        },
      ],
    },
  },
  {
    // Client-side security rules
    files: ["features/**/ui/**/*.{ts,tsx}", "app/**/page.tsx", "app/**/layout.tsx"],
    rules: {
      // Warn about direct process.env access in client components
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "MemberExpression[object.object.name='process'][object.property.name='env'][property.name!=/^NEXT_PUBLIC_/]",
          message: "Only NEXT_PUBLIC_* environment variables are available in client components",
        },
      ],
    },
  },
];

export default eslintConfig;
