#!/usr/bin/env node
/**
 * PR gate, the tester: Claude uses the pull request's app the way people do, on small screens, with the
 * keyboard, backwards, twice and with bad input, and reports what goes wrong, each with a test that shows it.
 * prove.mjs runs those tests again without any AI, and only what it sees too is reported.
 *
 * USAGE  node scripts/pr-gate/tester.mjs --repo <checkout of the head> --base <sha> --head <sha> --out <file>
 *
 * THE APP RUNS IN A BOX. Building and running it runs the pull request's code, and this job has access to
 * Claude. So both happen in a container that gets no variable of this job, and no network once the app is
 * built. It works on a copy without .git: git reads its settings there, and some of those name a program to
 * run. Claude's only way in is the one tool of try-it.mjs.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { ask, copyOf, DATA, FINDING, fitDiff, gitIn, markOff, redact, shown } from "./review.mjs";
import { APP, BROWSER } from "./walk.mjs";

/** Without a changed screen there is nothing to use. */
const SCREENS = /\.(tsx|css)$|\/ui\//;
const BOX = "pr-gate-app";

/** What people do with a screen. The tester answers each one, so that none is skipped quietly. */
const STEPS = [
  "sizes",
  "scroll",
  "results",
  "keyboard",
  "twice",
  "input",
  "motion",
  "spoken",
  "events",
];

const TRIED = {
  type: "object",
  required: ["opened", "findings"],
  properties: {
    opened: {
      type: "array",
      description:
        "every screen or state you opened, and in a few words what you did there and what you saw",
      items: {
        type: "object",
        required: ["screen", ...STEPS],
        properties: {
          screen: { type: "string" },
          ...Object.fromEntries(
            STEPS.map((step) => [step, { type: "string", description: 'or "does not apply"' }])
          ),
        },
      },
    },
    findings: {
      type: "array",
      items: {
        ...FINDING,
        required: [...FINDING.required, "project", "spec"],
        properties: {
          ...FINDING.properties,
          proof: { type: "string", description: "the steps, and what you saw" },
          project: { enum: Object.keys(BROWSER), description: "where it shows" },
          spec: {
            type: "string",
            description:
              "a whole test file that says how it should be: it fails now, because of this problem",
          },
        },
      },
    },
  },
};

const TRY = `You test one pull request of a web product (Next.js) by using it, the way visitors with different devices and habits would. Its app is running. Your hands are the tool try_it, which runs a Playwright test you write. You can read the repository too, but others review the code: spend your time in the app.

How to open a screen: the app has no database. The fixtures in e2e/fixtures and the tests in e2e/ show how to open each page with made-up data, such as mockReport, pinSurveySession or /report?preview=1. Copy from them.
How to see it: save pictures as /tmp/shots/<name>.png and print what you measure. Put several sizes and steps into one test, so that each run tells you a lot.

1. List every screen, state, button, field and message this pull request adds or changes. Open each one.
2. Do all of this with each of them, and look at a picture when it matters. Answer every point for every screen:
   - sizes: 320x568, 393x660, 568x320 and a laptop, also with the cookie banner not answered yet (without the cookie cookieyes-consent)
   - scroll: from where the page leaves a visitor first up, then down to the very end and back up, step by step. Nothing may be gone, blank or faded, cut off or covered, in either direction. The last lines stay clear of anything fixed at the bottom
   - results: after every press and every submit, see where the result appears, and whether that is on the screen. Then do it a second time
   - keyboard: Tab through all of it at 320x568 and on a laptop, arrow keys inside groups, Enter, Space, Escape. What has the focus is in view and not under a bar, it keeps what was chosen, and the focus goes somewhere sensible after something opens, closes or is sent
   - twice: a double tap, Back, Forward, reload, and leaving by a link and coming back in the same tab
   - input: empty, very long and odd input; a request that fails, and one that takes five seconds
   - motion: reduced motion, and text at twice its size
   - spoken: what a screen reader says. A name for every control, and what is locked, chosen or wrong
   - events: every press, way in, way out, error and sent form leaves an event that says what was pressed and what was showing. Set window.__loveiqEventTap = (name, details) => ... in page.addInitScript to catch them all. Where nothing arrives, look in the code that runs on that press
3. Report what a visitor would notice or what makes a number wrong, and only what you saw happen yourself. It counts if this pull request causes it, or if it sits on the very screen part that it changes. For each, write a test file that says how it should be, so it fails because of this problem and would pass once it is fixed. Run that file with try_it before you report it. No style, no wishes. An empty list is a good answer.
${DATA}`;

/** One sitting leaves things out, and says so. A second tester starts from those notes. */
const REST = `
A colleague has tested this pull request before you. Their notes are at the end of the data. Do what they left out or did only in part, on every screen, and open what they did not open. Report only problems that are not in their notes yet.`;

/** Builds the app in a container and leaves it running in a second one without network. */
function box(repo) {
  const app = join(mkdtempSync(join(tmpdir(), "pr-gate-")), "app");
  cpSync(repo, app, { recursive: true, filter: (path) => basename(path) !== ".git" });
  const lock = JSON.parse(readFileSync(join(app, "package-lock.json"), "utf8"));
  const { version } = lock.packages["node_modules/@playwright/test"];
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("no version of Playwright");
  const image = `mcr.microsoft.com/playwright:v${version}-noble`;
  const common = [
    ...[
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges",
      "--pids-limit",
      "4000",
      "--shm-size",
      "2g",
    ],
    ...[
      "--user",
      `${process.getuid()}:${process.getgid()}`,
      "--volume",
      `${app}:/app`,
      "--workdir",
      "/app",
    ],
    ...Object.entries({ ...APP, HOME: "/tmp" }).flatMap(([name, value]) => [
      "--env",
      `${name}=${value}`,
    ]),
    image,
  ];
  // What the pull request's code prints stays out of this job's log: GitHub takes some lines there as commands.
  const docker = (...args) => {
    const { status, stderr } = spawnSync("docker", args, { encoding: "utf8", maxBuffer: 2 ** 28 });
    const last = stderr.trim().split("\n").at(-1);
    if (status !== 0)
      throw new Error(`the app did not start: ${last.replace(/[^\x20-\x7e]+|##\[/g, " ")}`);
  };
  docker("run", "--rm", ...common, "sh", "-c", "npm ci && npm run build");
  docker("run", "--detach", "--name", BOX, "--network", "none", ...common, "npm", "start");
  const ask = 'fetch("http://localhost:3000").then(() => process.exit(0), () => process.exit(1))';
  docker(
    "exec",
    BOX,
    "sh",
    "-c",
    `for n in $(seq 60); do node -e '${ask}' && exit; sleep 1; done; exit 1`
  );
}

export function tryOut({ repo, base, head }) {
  const git = gitIn(repo);
  const range = `${base}...${head}`;
  const names = git("diff", "--name-only", "-z", range).split("\0").filter(Boolean);
  if (!names.some((name) => SCREENS.test(name)))
    return { status: "no screen changed", opened: [], findings: [], cost: 0 };
  const { diff } = fitDiff(
    git("diff", "--text", "--no-ext-diff", "--no-textconv", range, "--", ".", ":!*-lock.json")
  );
  const dir = copyOf(repo, head);
  try {
    box(repo);
    const hands = {
      command: "node",
      args: [join(dirname(fileURLToPath(import.meta.url)), "try-it.mjs"), BOX],
    };
    const tools = [
      "--mcp-config",
      JSON.stringify({ mcpServers: { app: hands } }),
      "--allowedTools",
      "mcp__app__try_it",
    ];
    const change = `EVERY CHANGED FILE:\n${names.join("\n")}\n\nTHE DIFF:\n${diff}`;
    const options = { more: tools, minutes: 30, budget: "6" };
    const first = ask(TRY, TRIED, dir, markOff(dir, change), options);
    const notes = markOff(
      dir,
      `${change}\n\nTHE COLLEAGUE'S NOTES:\n${JSON.stringify(first.answer)}`
    );
    const second = ask(TRY + REST, TRIED, dir, notes, options);
    return {
      status: "ok",
      opened: [...first.answer.opened, ...second.answer.opened],
      findings: [...first.answer.findings, ...second.answer.findings],
      cost: first.cost + second.cost,
    };
  } finally {
    spawnSync("docker", ["rm", "--force", BOX]);
    git("worktree", "remove", "--force", dir);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const options = Object.fromEntries(
    ["repo", "base", "head", "out"].map((name) => [name, { type: "string" }])
  );
  const { repo, base, head, out } = parseArgs({ options }).values;
  let result;
  try {
    if (![base, head].every((sha) => /^[0-9a-f]{40}$/.test(sha))) throw new Error("not a commit");
    result = tryOut({ repo: resolve(repo), base, head });
  } catch (error) {
    result = {
      status: "could not run",
      why: String(error.message).slice(0, 300),
      opened: [],
      findings: [],
    };
  }
  // Its notes could say how a stranger gets in, and they are public.
  const secret = result.findings.some((finding) => finding.secret);
  const notes = secret ? result.opened.map(() => "") : result.opened;
  const told = { ...result, opened: notes, findings: result.findings.map(shown) };
  writeFileSync(out, redact(JSON.stringify(told)));
  const { status, opened, findings, cost = 0, why = "" } = result;
  console.log(
    redact(
      `${status}: ${opened.length} opened, ${findings.length} finding(s), $${cost.toFixed(2)} ${why}`
    )
  );
}
