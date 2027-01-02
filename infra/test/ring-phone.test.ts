import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// The handler runs in Lambda, which brings the AWS SDK: here it gets stand-ins for the two clients.
const source = readFileSync(join(__dirname, "../lambda/ring-phone.cjs"), "utf8");
let state = "ALARM";
const load = () => {
  const exports: { handler?: (e: unknown) => Promise<void> } = {};
  class Command {
    constructor(readonly input: unknown) {}
  }
  const modules: Record<string, object> = {
    "@aws-sdk/client-ssm": {
      GetParameterCommand: Command,
      SSMClient: class {
        send = async () => ({ Parameter: { Value: "test-key" } });
      },
    },
    "@aws-sdk/client-cloudwatch": {
      DescribeAlarmsCommand: Command,
      CloudWatchClient: class {
        send = async () => ({ MetricAlarms: [{ StateValue: state }] });
      },
    },
  };
  new Function("require", "exports", source)((name: string) => modules[name], exports);
  return exports.handler!;
};
const pushes = vi.fn(async (_url: string, _init: { body: string }) => ({ status: 200 }));

beforeEach(() => {
  state = "ALARM";
  vi.useFakeTimers();
  pushes.mockClear();
  vi.stubGlobal("fetch", pushes);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const event = { alarmData: { alarmName: "loveiq-prod-edge-SiteDown" } };

it("rings five times while the site stays down", async () => {
  const done = load()(event);
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  await done;
  expect(pushes).toHaveBeenCalledTimes(5);
  expect(JSON.parse(pushes.mock.calls[0]![1].body)).toMatchObject({
    device_key: "test-key",
    level: "critical",
    call: "1",
  });
});

it("stops once the site answers again", async () => {
  const done = load()(event);
  await vi.advanceTimersByTimeAsync(3 * 60_000);
  state = "OK";
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  await done;
  expect(pushes).toHaveBeenCalledTimes(2);
});

it("fits into a Lambda's inline code", () => {
  expect(Buffer.byteLength(source)).toBeLessThanOrEqual(4096);
});
