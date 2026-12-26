import { Duration, RemovalPolicy, Stack, StackProps, Tags } from "aws-cdk-lib";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cwActions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as events from "aws-cdk-lib/aws-events";
import * as targets from "aws-cdk-lib/aws-events-targets";
import * as iam from "aws-cdk-lib/aws-iam";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as sns from "aws-cdk-lib/aws-sns";
import { Construct } from "constructs";

import { type StageConfig, wafLogBucket } from "./config";

/**
 * The stage's alarm topic in eu-central-1 (CloudFront's alarm has its own in us-east-1, since
 * alarms act only on same-region topics). Delivery to Slack (#prod-alerts) is AWS Chatbot,
 * connected once in the console after Slack's OAuth step; see infra/README.md.
 */
export class AlertsStack extends Stack {
  readonly topic: sns.Topic;
  /** Prod only: for alarms that ring the on-call phone. Subscribed by hand (docs/runbooks/WAKE_ALARMS.md). */
  readonly wakeTopic?: sns.Topic;

  constructor(scope: Construct, id: string, cfg: StageConfig, props?: StackProps) {
    super(scope, id, props);
    this.topic = new sns.Topic(this, "Alerts", { topicName: `loveiq-${cfg.stage}-alerts` });
    // A topic policy replaces SNS's default one, so say outright that this account's alarms
    // may still publish.
    this.topic.addToResourcePolicy(
      new iam.PolicyStatement({
        actions: ["sns:Publish"],
        principals: [new iam.ServicePrincipal("cloudwatch.amazonaws.com")],
        resources: [this.topic.topicArn],
        conditions: { StringEquals: { "aws:SourceAccount": this.account } },
      })
    );
    if (cfg.stage === "prod")
      this.wakeTopic = new sns.Topic(this, "Wake", { topicName: `loveiq-${cfg.stage}-wake` });

    // The firewall's log of the requests it blocks (edge-stack.ts): visitors' addresses, so it
    // stays here in Frankfurt and goes after 30 days. AWS delivers it from us-east-1, where
    // CloudFront's firewall lives; only this account's log delivery may write.
    if (cfg.waf !== "off") {
      const wafLogs = new s3.Bucket(this, "WafLogs", {
        bucketName: wafLogBucket(cfg),
        blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
        encryption: s3.BucketEncryption.S3_MANAGED,
        enforceSSL: true,
        objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
        lifecycleRules: [{ expiration: Duration.days(30) }],
        removalPolicy: RemovalPolicy.RETAIN,
      });
      const fromOurLogDelivery = {
        StringEquals: { "aws:SourceAccount": this.account },
        ArnLike: { "aws:SourceArn": `arn:aws:logs:*:${this.account}:*` },
      };
      const logDelivery = new iam.ServicePrincipal("delivery.logs.amazonaws.com");
      wafLogs.addToResourcePolicy(
        new iam.PolicyStatement({
          principals: [logDelivery],
          actions: ["s3:PutObject"],
          resources: [wafLogs.arnForObjects(`AWSLogs/${this.account}/*`)],
          conditions: fromOurLogDelivery,
        })
      );
      wafLogs.addToResourcePolicy(
        new iam.PolicyStatement({
          principals: [logDelivery],
          actions: ["s3:GetBucketAcl"],
          resources: [wafLogs.bucketArn],
          conditions: fromOurLogDelivery,
        })
      );
    }

    // Account-wide signals: prod's stack owns them while both stages share one account.
    if (cfg.stage === "prod") {
      // SES reviews or pauses sending near 5% bounces or 0.1% complaints, which stops report and
      // receipt emails. At ~50 emails a day the rates are sparse, so no data is not a breach.
      const ses = (metricName: string, id: string, threshold: number, what: string) =>
        new cloudwatch.Metric({
          namespace: "AWS/SES",
          metricName,
          statistic: "Maximum",
          period: Duration.hours(1),
        })
          .createAlarm(this, id, {
            threshold,
            evaluationPeriods: 1,
            comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
            treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
            alarmDescription: `loveiq: SES ${what} at ${threshold * 100}% or more; AWS reviews or pauses sending soon after`,
          })
          .addAlarmAction(new cwActions.SnsAction(this.topic));
      ses("Reputation.BounceRate", "SesBounceRate", 0.04, "bounce rate");
      ses("Reputation.ComplaintRate", "SesComplaintRate", 0.0008, "complaint rate");

      // GuardDuty only finds threats; this rule is what tells someone. Medium severity (4) and up.
      const field = (path: string) => events.EventField.fromPath(path);
      new events.Rule(this, "GuardDutyFindings", {
        description: "loveiq: GuardDuty findings of medium severity or higher, to the alerts topic",
        eventPattern: {
          source: ["aws.guardduty"],
          detailType: ["GuardDuty Finding"],
          detail: { severity: [{ numeric: [">=", 4] }] },
        },
        targets: [
          // Through its own role: the default grant lets any account's EventBridge post here.
          new targets.SnsTopic(this.topic, {
            authorizeUsingRole: true,
            message: events.RuleTargetInput.fromText(
              `GuardDuty finding, severity ${field("$.detail.severity")}: ${field("$.detail.title")} ` +
                `(${field("$.detail.type")}). Region ${field("$.region")}, finding ${field("$.detail.id")}. ` +
                "Open GuardDuty > Findings in the AWS console."
            ),
          }),
        ],
      });
    }
    Tags.of(this).add("stage", cfg.stage);
  }
}
