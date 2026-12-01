import { Stack, StackProps, Tags } from "aws-cdk-lib";
import * as sns from "aws-cdk-lib/aws-sns";
import { Construct } from "constructs";

import type { StageConfig } from "./config";

/**
 * The stage's alarm topic in eu-central-1 (CloudFront's alarm has its own in us-east-1, since
 * alarms act only on same-region topics). Delivery to Slack (#prod-alerts) is AWS Chatbot,
 * connected once in the console after Slack's OAuth step; see infra/README.md.
 */
export class AlertsStack extends Stack {
  readonly topic: sns.Topic;

  constructor(scope: Construct, id: string, cfg: StageConfig, props?: StackProps) {
    super(scope, id, props);
    this.topic = new sns.Topic(this, "Alerts", { topicName: `loveiq-${cfg.stage}-alerts` });
    Tags.of(this).add("stage", cfg.stage);
  }
}
