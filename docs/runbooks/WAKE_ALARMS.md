# Alarms that wake someone

Three production alarms ring the on-call phone, day or night. Every other alarm stays an email (the
table in [`infra/README.md`](../../infra/README.md)), and staging never rings.

| Alarm                   | Rings when                                                                                                                 | Clears                                  | First look                                                                                                                                                                            |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Edge `SiteDown`         | `https://www.loveiq.org/api/health` has failed from outside for 3 minutes                                                  | after one good minute                   | If a deploy just went out, [roll back](./DISASTER_RECOVERY.md) (§2). If the site opens for you, look at the database: `/api/health` fails without it. If not, the other alarm emails. |
| Host `CheckoutBroken`   | a checkout route answered with a 5xx twice within 30 minutes, or Stripe gave our server no good answer for about 9 minutes | up to 30 minutes after the last failure | Stripe's status page, then the failed answers (last section).                                                                                                                         |
| Data `LowMemoryLasting` | the database has had under 10% of its memory free for 30 minutes                                                           | after 5 minutes above that              | Performance Insights in the RDS console: which query uses it.                                                                                                                         |

Each one sends a message when it breaks and another when it's fine again, to a topic kept for this:
`loveiq-prod-edge-wake` in `us-east-1` for `SiteDown`, `loveiq-prod-wake` in `eu-central-1` for the
other two. An alarm can only use a topic in its own region.

Until a phone service is subscribed by hand, nothing rings. `SiteDown` and `CheckoutBroken`
send their email either way. `LowMemoryLasting` sends none: `LowMemory` has mailed 15 minutes before.

## Subscribe the phone service

By hand, never in CDK. The service's webhook address holds a key and this repository is public, so
keep the address out of commits, chats and commands (the shell remembers those).

1. Deploy the infrastructure first ([`infra/README.md`](../../infra/README.md), "Commands"): it makes
   the two topics.
2. Make a file only you can read, outside the repository:

   ```sh
   touch ~/wake.json && chmod 600 ~/wake.json
   ```

   Open it in an editor and paste this, with the service's address:

   ```json
   { "Protocol": "https", "Endpoint": "https://..." }
   ```

3. Name the two topics:

   ```sh
   account=$(aws sts get-caller-identity --region eu-central-1 --query Account --output text)
   edge="arn:aws:sns:us-east-1:${account}:loveiq-prod-edge-wake"
   main="arn:aws:sns:eu-central-1:${account}:loveiq-prod-wake"
   ```

4. Subscribe both. The file goes once both have worked:

   ```sh
   aws sns subscribe --region us-east-1 --topic-arn "$edge" --cli-input-json "file://$HOME/wake.json" &&
     aws sns subscribe --region eu-central-1 --topic-arn "$main" --cli-input-json "file://$HOME/wake.json" &&
     rm ~/wake.json
   ```

5. Check that the service has confirmed both. An answer that starts with `arn:` is confirmed,
   `PendingConfirmation` isn't yet. Keep the `--query`: without it the answer shows the address.

   ```sh
   aws sns list-subscriptions-by-topic --region us-east-1 --topic-arn "$edge" --query 'Subscriptions[].SubscriptionArn'
   aws sns list-subscriptions-by-topic --region eu-central-1 --topic-arn "$main" --query 'Subscriptions[].SubscriptionArn'
   ```

6. Run the test below. It's connected when the phone has rung for both topics.

## The monthly test

Once a month, with the phone as it is at night (silent, sleep mode on). Name the topics (step 3), then
paste this. It sends a message in the shape CloudWatch uses:

```sh
wake_test() {
  region=$(echo "$1" | cut -d: -f4)
  aws sns publish --region "$region" --topic-arn "$1" --subject "$2 TEST" --message "$(cat <<END
{
  "AlarmName": "LoveIQ-prod-TEST",
  "AlarmDescription": "TEST, nothing is broken",
  "AWSAccountId": "${account}",
  "NewStateValue": "$2",
  "NewStateReason": "TEST, nothing is broken",
  "StateChangeTime": "$(date -u +%Y-%m-%dT%H:%M:%S.000+0000)",
  "Region": "${region}",
  "AlarmArn": "arn:aws:cloudwatch:${region}:${account}:alarm:LoveIQ-prod-TEST",
  "OldStateValue": "INSUFFICIENT_DATA",
  "Trigger": { "MetricName": "TEST", "Namespace": "LoveIQ", "Dimensions": [] }
}
END
)"
}
```

One line at a time, because an `OK` sent too early cancels the call:

1. `wake_test "$edge" ALARM`: the phone rings. Accept the call.
2. `wake_test "$edge" OK`: the alert closes by itself in the service.
3. The same two with `"$main"`. Each topic has its own subscription, so each needs its own ring.

If the phone stays silent, check step 5 above, then the service's own log, then the phone's settings.
`aws sns publish` proves nothing: it answers with a `MessageId` even when nobody is subscribed.

Don't use `aws cloudwatch set-alarm-state` instead. AWS sets the real state back within seconds, and
that `OK` cancels the call too.

## Pause it, or change the address

- **Planned downtime:** pause it in the phone service. Switching off the alarm's actions in AWS would
  stop the email too. Pause it before you turn `STRIPE_CHECKOUT_ENABLED` off as well: Stripe's
  webhook then gets a 503, which counts as broken. The `pay_to_start_checkout` switch rings nothing.
- **A new address, or a leaked key:** subscribe the new address, test it, then remove the old one with
  `aws sns unsubscribe --region <region> --subscription-arn <the arn from step 5>`.
- **An infrastructure deploy leaves subscriptions alone,** unless it renames a topic. That makes a new
  topic with nobody on it, so subscribe and test again.

## The failed checkout answers

`CheckoutBroken` counts failed answers in the app's logs. To see them:

```sh
aws logs tail /loveiq/prod/app --region eu-central-1 --since 1h \
  --filter-pattern '{ ($.service = "caddy") && ($.log.request.uri = "/api/stripe/*") && ($.log.status >= 500) }'
```

- Nothing there? Then Stripe gives our server no good answer: it's down, it hangs, or it refuses our
  key. `SiteDown` stays quiet, because `/api/health` waits only 1 second for Stripe.
- Two kinds are listed but don't count: an address that isn't one of our routes, and a 502, 503 or 504
  with `"size": 0`. That one is the proxy's own answer. When the app itself is down, `SiteDown` rings.
- A checkout that breaks only in the reader's browser sends us no failed answer, so nothing rings.

For a new or changed route under `app/api/stripe`: what a caller gets wrong (a missing signature, an
unknown session) is a 4xx. A 5xx is for our own failures, because it rings. Add a new route to
`CHECKOUT_ROUTES` in `infra/lib/host-stack.ts`; a test fails until it's there.
