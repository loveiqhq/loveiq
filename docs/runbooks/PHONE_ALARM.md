# The phone alarm

Two things ring the on-call iPhone, day or night, through silent mode. Everything else stays in Slack and
email. It costs nothing: no new AWS alarm, no paid service, no account.

| Rings when                                                            | Sent by                                                     | How often                                                      |
| --------------------------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------- |
| `https://www.loveiq.org/api/health` has failed from outside for 3 min | Edge alarm `SiteDown`, Lambda `infra/lambda/ring-phone.cjs` | 5 times, 2 minutes apart, until the site answers               |
| two buyers could not pay within 30 minutes                            | the app, `shared/observability/ring-phone.ts`               | 5 times, 2 minutes apart; again at the next failure after that |

Both send a push to [Bark](https://github.com/Finb/Bark) (open source). Each one sounds for 30 seconds. Bark
has no "I'm up" button. Its public server sees the text, so a message says what is broken and never who it
happened to.

## Set up the phone

1. Install **Bark** from the App Store, open it and allow notifications **and** critical alerts.
2. Copy the key: in the app's test address `https://api.day.app/<key>/…` it's the part after `day.app/`.
   Whoever has the key can ring the phone, so it never goes into this repository.
3. Store it as `/loveiq/prod/app/BARK_KEY` (SecureString, `eu-central-1`). The Lambda reads it at once,
   the app at its next deploy. Staging has no key and never rings.
4. In the iPhone's Watch app turn Bark's notifications **off**: with the watch on, the alarm goes to the
   wrist and the phone stays silent.

As a second way that needs neither AWS nor our code: the **UptimeRobot** app, signed in to the account that
watches `/api/health`, with Critical alerts on. It checks every 5 minutes and sounds once.

## Test it

Once after the set-up and then once a month, in the evening: phone on silent, Sleep Focus on, watch on.

```sh
aws lambda invoke --region us-east-1 --function-name loveiq-prod-ring-phone \
  --cli-binary-format raw-in-base64-out --payload '{"alarmData":{"alarmName":"test"}}' /dev/null
```

It rings once and stops two minutes later, because there is no alarm called "test".

## Stop it, or change the phone

Delete the parameter to stop it, or store the new phone's key there; then deploy the app.
