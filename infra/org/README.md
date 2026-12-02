# AWS organization setup (one time)

The management account holds billing, credits and logins; the workloads live in member accounts
(`prod`, `staging`, `backup`). Run these once billing works, signed in through IAM Identity Center
(never with root access keys). Account emails use plus addressing, so all mail reaches ec@.

## 1. In the console, as root (MFA)

1. IAM Identity Center → Enable (organization instance, eu-central-1). This also creates the
   organization.
2. Create the user `ec@loveiq.org` with MFA, and the permission set `AdministratorAccess`
   (AWS managed, 12 h sessions, the maximum). Assign it to the management account. Its role,
   `AWSReservedSSO_AdministratorAccess_*`, is the break-glass identity the guardrails exempt.
3. Billing → Billing preferences: invoices by PDF to ec@; Tax settings: the company's VAT ID.

## 2. From a terminal (`aws sso login --profile loveiq-mgmt`)

```sh
ROOT=$(aws organizations list-roots --query 'Roots[0].Id' --output text)
aws organizations enable-policy-type --root-id "$ROOT" --policy-type SERVICE_CONTROL_POLICY

for name in prod staging backup; do
  aws organizations create-account --account-name "LoveIQ $name" --email "ec+aws-$name@loveiq.org" \
    --iam-user-access-to-billing DENY
done
aws organizations list-create-account-status --states SUCCEEDED   # note the three account ids

for f in scp-region-guard; do # scp-guardrails only after LoveIQ-backup is deployed (see Order)
  id=$(aws organizations create-policy --type SERVICE_CONTROL_POLICY --name "loveiq-$f" \
    --description "see infra/org/$f.json" --content "file://$f.json" --query Policy.PolicySummary.Id --output text)
  aws organizations attach-policy --policy-id "$id" --target-id "$ROOT"
done
```

SCPs never restrict the management account; they cover every member account.

**Order:** deploy `LoveIQ-backup` (step 4) before attaching `scp-guardrails`: once it is on, nobody but a
break-glass admin, CloudFormation included, can change the backup bucket's policy, lifecycle or lock.
To change that stack later, an admin detaches the policy, deploys, and re-attaches it.

Then, in Identity Center, assign `ec@loveiq.org` + `AdministratorAccess` to the three new accounts, and
create the profiles `loveiq-prod`, `loveiq-staging`, `loveiq-backup` in `~/.aws/config`.

## 3. Cost guards (management account)

```sh
ACCT=$(aws sts get-caller-identity --query Account --output text)
aws budgets create-budget --account-id "$ACCT" \
  --budget '{"BudgetName":"loveiq-monthly","BudgetLimit":{"Amount":"150","Unit":"USD"},"TimeUnit":"MONTHLY","BudgetType":"COST"}' \
  --notifications-with-subscribers '[
    {"Notification":{"NotificationType":"ACTUAL","ComparisonOperator":"GREATER_THAN","Threshold":50,"ThresholdType":"PERCENTAGE"},"Subscribers":[{"SubscriptionType":"EMAIL","Address":"ec@loveiq.org"}]},
    {"Notification":{"NotificationType":"ACTUAL","ComparisonOperator":"GREATER_THAN","Threshold":80,"ThresholdType":"PERCENTAGE"},"Subscribers":[{"SubscriptionType":"EMAIL","Address":"ec@loveiq.org"}]},
    {"Notification":{"NotificationType":"FORECASTED","ComparisonOperator":"GREATER_THAN","Threshold":100,"ThresholdType":"PERCENTAGE"},"Subscribers":[{"SubscriptionType":"EMAIL","Address":"ec@loveiq.org"}]}]'
MON=$(aws ce create-anomaly-monitor --anomaly-monitor '{"MonitorName":"loveiq-services","MonitorType":"DIMENSIONAL","MonitorDimension":"SERVICE"}' --query MonitorArn --output text)
aws ce create-anomaly-subscription --anomaly-subscription "{\"SubscriptionName\":\"loveiq-daily\",\"MonitorArnList\":[\"$MON\"],\"Subscribers\":[{\"Type\":\"EMAIL\",\"Address\":\"ec@loveiq.org\"}],\"Frequency\":\"DAILY\",\"ThresholdExpression\":{\"Dimensions\":{\"Key\":\"ANOMALY_TOTAL_IMPACT_ABSOLUTE\",\"MatchOptions\":[\"GREATER_THAN_OR_EQUAL\"],\"Values\":[\"20\"]}}}"
```

## 4. Per workload account

```sh
for p in loveiq-prod loveiq-staging; do
  id=$(aws sts get-caller-identity --profile "$p" --query Account --output text)
  (cd .. && npx cdk bootstrap "aws://$id/eu-central-1" "aws://$id/us-east-1" --profile "$p")
  aws guardduty create-detector --enable --region eu-central-1 --profile "$p"
done
id=$(aws sts get-caller-identity --profile loveiq-backup --query Account --output text)
(cd .. && npx cdk bootstrap "aws://$id/eu-central-1" --profile loveiq-backup)
```

Then raise the CloudFront quota "Response timeout per origin" to 120 seconds (Service Quotas,
us-east-1) in `prod` and `staging`, and continue with "One-time steps outside CDK" in
`infra/README.md`.
