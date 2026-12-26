import { App } from "aws-cdk-lib";

import { AlertsStack } from "./alerts-stack";
import { BackupStack } from "./backup-stack";
import { CiStack } from "./ci-stack";
import type { StageConfig } from "./config";
import { DataStack } from "./data-stack";
import { EdgeStack } from "./edge-stack";
import { HostStack } from "./host-stack";
import { NetworkStack } from "./network-stack";
import { SitesStack } from "./sites-stack";

/**
 * All stacks of one stage. Names never clash with the other stage's, so both can share an account
 * (test/stacks.test.ts checks). Deploy order follows the dependencies.
 */
export function buildStage(app: App, cfg: StageConfig) {
  const prod = cfg.stage === "prod";
  const common = { env: { account: cfg.account, region: cfg.region }, terminationProtection: prod };
  const name = (part: string) => `LoveIQ-${cfg.stage}-${part}`;

  const alerts = new AlertsStack(app, name("Alerts"), cfg, common);
  const network = new NetworkStack(app, name("Network"), cfg, common);
  const data = new DataStack(
    app,
    name("Data"),
    cfg,
    network.vpc,
    alerts.topic,
    alerts.wakeTopic,
    common
  );
  const host = new HostStack(
    app,
    name("Host"),
    cfg,
    network.vpc,
    data.dbSecurityGroup,
    alerts.topic,
    alerts.wakeTopic,
    common
  );
  const edge = new EdgeStack(app, name("Edge"), cfg, {
    env: { account: cfg.account, region: "us-east-1" },
    terminationProtection: prod,
  });
  // Order only (no cross-region references): the static bucket's CloudFront policy must exist
  // first. The origin-verify parameter it resolves is made by hand, before the first deploy.
  edge.addStackDependency(host);
  // The firewall's log bucket (Alerts, Frankfurt) must exist before Edge points its logs at it.
  edge.addStackDependency(alerts);
  const ci = new CiStack(
    app,
    name("Ci"),
    cfg,
    {
      repository: host.repository,
      staticBucket: host.staticBucket,
      instance: host.instance,
      deployDocumentName: host.deployDocumentName,
      dbEndpoint: data.db.dbInstanceEndpointAddress,
    },
    common
  );
  // The company's static sites (appliedpsychometrics.org, novutalent.com): prod's account only.
  if (!prod) return { alerts, network, data, host, edge, ci };
  const sites = new SitesStack(app, name("Sites"), {
    env: { account: cfg.account, region: "us-east-1" },
    terminationProtection: true,
  });
  return { alerts, network, data, host, edge, ci, sites };
}

/** The backup account: one locked bucket. */
export function buildBackup(app: App, account: string) {
  if (!/^\d{12}$/.test(account)) throw new Error("backup: account id must be 12 digits");
  return new BackupStack(app, "LoveIQ-backup", {
    env: { account, region: "eu-central-1" },
    terminationProtection: true,
  });
}
