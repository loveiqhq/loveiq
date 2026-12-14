// Copies phonon-tts (Mira's on-device voice, features/mira/ui/voice/say.ts) into public/phonon so
// the browser loads it from our own origin at run time. Bundling it hangs Turbopack's build (its
// worker and wasm are found through `new URL(..., import.meta.url)`), so it is never imported by
// the bundler. Runs after `npm install`; public/phonon is gitignored. The threaded build is left
// out (it needs cross-origin isolation, which Mira does not enable).
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const from = join(root, "node_modules", "phonon-tts");
const to = join(root, "public", "phonon");

if (!existsSync(from)) process.exit(0); // not installed (a partial install): nothing to copy
rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
cpSync(from, to, {
  recursive: true,
  filter: (src) =>
    !/[\\/]wasm-threads([\\/]|$)/.test(src) &&
    !/\.(d\.ts|md)$/.test(src) &&
    !/LICENSE|THIRD_PARTY|package\.json$/.test(src),
});
