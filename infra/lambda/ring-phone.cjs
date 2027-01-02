/**
 * Rings the on-call iPhone while the SiteDown alarm is on (docs/runbooks/PHONE_ALARM.md): a critical
 * push to the Bark app, five times, two minutes apart, and no more once the site answers again.
 * The app rings by itself when the checkout breaks (shared/observability/ring-phone.ts): it is up then.
 */
const { CloudWatchClient, DescribeAlarmsCommand } = require("@aws-sdk/client-cloudwatch");
const { GetParameterCommand, SSMClient } = require("@aws-sdk/client-ssm");

const RINGS = 5;
const GAP_MS = 2 * 60_000;

exports.handler = async (event) => {
  const AlarmNames = [event.alarmData.alarmName];
  const secret = { Name: process.env.KEY_PARAMETER, WithDecryption: true };
  const ssm = new SSMClient({ region: process.env.KEY_REGION });
  const key = (await ssm.send(new GetParameterCommand(secret))).Parameter.Value;
  const alarms = new CloudWatchClient({});
  for (let i = 0; i < RINGS; i++) {
    if (i) {
      await new Promise((r) => setTimeout(r, GAP_MS));
      // can't be asked: ring on, a call too many is better than one too few
      const now = await alarms.send(new DescribeAlarmsCommand({ AlarmNames })).catch(() => null);
      if (now && now.MetricAlarms[0]?.StateValue !== "ALARM") return;
    }
    await fetch("https://api.day.app/push", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        device_key: key,
        title: "LoveIQ is down",
        body: "The site has not answered for 3 minutes. If a deploy just went out, roll it back.",
        level: "critical",
        volume: 10,
        call: "1",
        group: "LoveIQ",
      }),
      signal: AbortSignal.timeout(10_000),
    }).then(
      (r) => console.log(`ring ${i + 1}: ${r.status}`),
      (err) => console.error(`ring ${i + 1} failed: ${err.message}`)
    );
  }
};
