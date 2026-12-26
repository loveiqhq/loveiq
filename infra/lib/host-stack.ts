import { CfnOutput, Duration, Fn, RemovalPolicy, Stack, StackProps, Tags } from "aws-cdk-lib";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cwActions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as iam from "aws-cdk-lib/aws-iam";
import * as logs from "aws-cdk-lib/aws-logs";
import * as route53 from "aws-cdk-lib/aws-route53";
import * as path from "node:path";

import * as s3 from "aws-cdk-lib/aws-s3";
import * as s3assets from "aws-cdk-lib/aws-s3-assets";
import * as ssm from "aws-cdk-lib/aws-ssm";
import * as sns from "aws-cdk-lib/aws-sns";
import { Construct } from "constructs";

import {
  StageConfig,
  appParameterPath,
  originVerifyParameterName,
  repositoryName,
  staticBucketName,
} from "./config";

/** PostHog Cloud EU's egress addresses, from posthog.com/docs/cdp/sources/postgres (checked 4 Dec 2026). */
export const POSTHOG_EU_EGRESS = ["3.75.65.221", "18.197.246.42", "3.120.223.253"];

/** Whose 5xx answers CheckoutBroken counts: all of app/api/stripe (__tests__/api/checkout-alarm-routes.test.ts). */
const CHECKOUT_ROUTES = [
  "/api/stripe/checkout-session",
  "/api/stripe/checkout-session-status",
  "/api/stripe/guide",
  "/api/stripe/guide/status",
  "/api/stripe/initial-unlock",
  "/api/stripe/pay-to-start",
  "/api/stripe/pay-to-start/status",
  "/api/stripe/webhook",
];

/**
 * The app host: one EC2 instance running Docker Compose (caddy, web, jobs, cron, vector, and
 * from Phase 8 postgrest + gotrue). Reached only through SSM (no SSH, no key pair). Takes HTTPS
 * only from CloudFront's origin-facing prefix list, plus a secret origin header Caddy checks.
 *
 * Also owns what the host reads: the ECR repository, the static-assets bucket CloudFront serves
 * `/_next/static` from, the stage's app secret, and the Route 53 sub-zone for the origin name.
 */
/** Amazon Linux 2023, arm64, eu-central-1 (the image the staging host booted, 1 Dec 2026). */
export const HOST_AMI = "ami-023a99092f9d39447";

export class HostStack extends Stack {
  readonly hostSecurityGroup: ec2.SecurityGroup;
  readonly instance: ec2.Instance;
  readonly eip: ec2.CfnEIP;
  readonly staticBucket: s3.Bucket;
  readonly repository: ecr.Repository;
  readonly originZone: route53.PublicHostedZone;
  /** The only command CI may run on the host (see deployDocument below). */
  readonly deployDocumentName: string;

  constructor(
    scope: Construct,
    id: string,
    cfg: StageConfig,
    vpc: ec2.IVpc,
    dbSecurityGroup: ec2.ISecurityGroup,
    alerts: sns.ITopic,
    wake: sns.ITopic | undefined,
    props?: StackProps
  ) {
    super(scope, id, props);

    this.repository = new ecr.Repository(this, "Repo", {
      repositoryName: repositoryName(cfg),
      imageTagMutability: ecr.TagMutability.IMMUTABLE,
      imageScanOnPush: true,
      lifecycleRules: [
        { maxImageCount: 30, description: "keep the last 30 builds (rollback window)" },
      ],
      removalPolicy: RemovalPolicy.RETAIN,
    });

    this.staticBucket = new s3.Bucket(this, "Static", {
      bucketName: staticBucketName(cfg),
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: true,
      // Chunks of old builds stay (pages opened before a deploy still ask for them). Never
      // expire CURRENT objects: an unchanged chunk keeps its old upload date and is still live.
      lifecycleRules: [{ noncurrentVersionExpiration: Duration.days(90) }],
      removalPolicy: RemovalPolicy.RETAIN,
    });
    // CloudFront (OAC) reads the static files, only for distributions in this account (prod and
    // staging share one until AWS raises our account limit; the files are public anyway).
    this.staticBucket.addToResourcePolicy(
      new iam.PolicyStatement({
        actions: ["s3:GetObject"],
        resources: [this.staticBucket.arnForObjects("_next/static/*")],
        principals: [new iam.ServicePrincipal("cloudfront.amazonaws.com")],
        conditions: {
          StringEquals: { "AWS:SourceAccount": cfg.account },
          ArnLike: { "AWS:SourceArn": `arn:aws:cloudfront::${cfg.account}:distribution/*` },
        },
      })
    );

    this.originZone = new route53.PublicHostedZone(this, "OriginZone", {
      zoneName: cfg.originZone,
      comment:
        "Delegated from united-domains with one NS record; holds the CloudFront origin name only.",
    });

    this.hostSecurityGroup = new ec2.SecurityGroup(this, "HostSg", {
      vpc,
      description: "App host: HTTPS from CloudFront only",
      allowAllOutbound: true,
      allowAllIpv6Outbound: true,
    });
    const cloudFrontOrigin = ec2.PrefixList.fromLookup(this, "CloudFrontOriginFacing", {
      prefixListName: "com.amazonaws.global.cloudfront.origin-facing",
    });
    this.hostSecurityGroup.addIngressRule(
      ec2.Peer.prefixList(cloudFrontOrigin.prefixListId),
      ec2.Port.tcp(443),
      "CloudFront to Caddy"
    );
    if (cfg.stage === "prod") {
      // PostHog's data warehouse pulls prod's tables through posthog-relay (infra/host/posthog-relay).
      for (const ip of POSTHOG_EU_EGRESS) {
        this.hostSecurityGroup.addIngressRule(
          ec2.Peer.ipv4(`${ip}/32`),
          ec2.Port.tcp(5433),
          "PostHog warehouse (EU) to posthog-relay"
        );
      }
    }
    // RDS accepts the host only.
    new ec2.CfnSecurityGroupIngress(this, "DbFromHost", {
      groupId: dbSecurityGroup.securityGroupId,
      ipProtocol: "tcp",
      fromPort: 5432,
      toPort: 5432,
      sourceSecurityGroupId: this.hostSecurityGroup.securityGroupId,
      description: "PostgREST/GoTrue on the app host",
    });
    if (cfg.dbIpv6Egress) {
      // The relay RDS reaches Supabase through while it replicates (see data-stack.ts). Migration only.
      this.hostSecurityGroup.addIngressRule(
        ec2.Peer.securityGroupId(dbSecurityGroup.securityGroupId),
        ec2.Port.tcp(6432),
        "Replication relay: RDS to Supabase (migration only)"
      );
    }

    const role = new iam.Role(this, "HostRole", {
      assumedBy: new iam.ServicePrincipal("ec2.amazonaws.com"),
      managedPolicies: [
        // Not CloudWatchAgentServerPolicy: no CloudWatch agent runs (Vector ships the logs, into
        // AppLogs below), and its account-wide log and metric writes would reach the other stage's.
        iam.ManagedPolicy.fromAwsManagedPolicyName("AmazonSSMManagedInstanceCore"),
      ],
    });
    this.repository.grantPull(role);
    // deploy.sh reads the app's environment (every parameter under the stage's app path) and the
    // origin header value (us-east-1, beside CloudFront). The AWS-managed aws/ssm key decrypts
    // SecureStrings for any caller SSM lets through, so no KMS permission is needed.
    const param = (region: string, name: string) =>
      `arn:aws:ssm:${region}:${this.account}:parameter${name}`;
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["ssm:GetParametersByPath", "ssm:GetParameters", "ssm:GetParameter"],
        resources: [
          param(this.region, appParameterPath(cfg)),
          param(this.region, `${appParameterPath(cfg)}/*`),
          param("us-east-1", originVerifyParameterName(cfg)),
        ],
      })
    );
    // AmazonSSMManagedInstanceCore lets every instance read ANY parameter by name, and both stages
    // share this account. An explicit deny beats that allow: the host reads its own two things above
    // and no other parameter at all (the other stage's, its own database logins, anything added later).
    role.addToPolicy(
      new iam.PolicyStatement({
        sid: "OnlyItsOwnParameters",
        effect: iam.Effect.DENY,
        actions: [
          "ssm:GetParameter",
          "ssm:GetParameters",
          "ssm:GetParametersByPath",
          "ssm:GetParameterHistory",
        ],
        notResources: [
          param(this.region, appParameterPath(cfg)),
          param(this.region, `${appParameterPath(cfg)}/*`),
          param("us-east-1", originVerifyParameterName(cfg)),
        ],
      })
    );
    // Container logs (web, jobs, cron, caddy, ...), shipped by Vector with this role
    // (host/vector/vector.yaml): into this stage's own group only, one stream per service.
    const appLogs = new logs.LogGroup(this, "AppLogs", {
      logGroupName: `/loveiq/${cfg.stage}/app`,
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    appLogs.grantWrite(role);
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["logs:DescribeLogStreams"],
        resources: [appLogs.logGroupArn],
      })
    );
    if (wake) {
      // A broken checkout, read from the logs: /api/health stays 200 while Stripe fails. A 5xx answer from
      // a checkout route counts 50, a health check without a good answer from Stripe 1 (about 12 a minute).
      // So 100 in 30 minutes is two failed answers, or about 9 minutes without Stripe. Only our own failures
      // count, not what a caller can cause: a 5xx for an address we don't have, or Caddy's own 502 to 504,
      // which have no body (a dead app rings through SiteDown). A crashed route is a 500 without a body.
      // Caddy logs an error of its own twice: the line with an err_id is the second one.
      const failures = {
        metricNamespace: `LoveIQ/${cfg.stage}/app`,
        metricName: "CheckoutFailures",
        // Zeros in between, or a quiet half hour has no data and the alarm stays on its last bad one.
        defaultValue: 0,
      };
      appLogs.addMetricFilter("CheckoutFailed", {
        ...failures,
        metricValue: "50",
        filterPattern: logs.FilterPattern.literal(
          `{ ($.service = "caddy") && ($.log.status >= 500) && ($.log.err_id NOT EXISTS) && (($.log.status = 500) || ($.log.size > 0)) && (${CHECKOUT_ROUTES.map((route) => `($.log.request.uri = "${route}")`).join(" || ")}) }`
        ),
      });
      const checkoutBroken = appLogs
        .addMetricFilter("StripeUnreachable", {
          ...failures,
          metricValue: "1",
          filterPattern: logs.FilterPattern.literal(
            '{ ($.service = "web_*") && ($.log.msg = "Health check degraded*") && ($.log.stripeOk IS FALSE) }'
          ),
        })
        .metric({ statistic: "Sum", period: Duration.minutes(30) })
        .createAlarm(this, "CheckoutBroken", {
          threshold: 100,
          evaluationPeriods: 1,
          treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
          alarmDescription: `loveiq ${cfg.stage}: checkout is failing (two 5xx answers on /api/stripe, or no good answer from Stripe)`,
        });
      const ring = new cwActions.SnsAction(wake);
      checkoutBroken.addAlarmAction(new cwActions.SnsAction(alerts), ring);
      checkoutBroken.addOkAction(ring);
    }
    // The google-token sidecar mints an OIDC JWT for Google's workload identity federation:
    // for that one audience and algorithm only, so a stolen role can't sign for anyone else.
    if (cfg.googleWifAudience) {
      role.addToPolicy(
        new iam.PolicyStatement({
          actions: ["sts:GetWebIdentityToken"],
          resources: ["*"],
          conditions: {
            "ForAllValues:StringEquals": { "sts:IdentityTokenAudience": [cfg.googleWifAudience] },
            Null: { "sts:IdentityTokenAudience": "false" },
            StringEquals: { "sts:SigningAlgorithm": "RS256" },
          },
        })
      );
    }
    // Caddy's DNS-01 challenge for the origin certificate: only the one TXT record it needs,
    // so a compromised container can't repoint the origin name (A record) at another server.
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["route53:ChangeResourceRecordSets"],
        resources: [this.originZone.hostedZoneArn],
        conditions: {
          "ForAllValues:StringEquals": {
            "route53:ChangeResourceRecordSetsNormalizedRecordNames": [
              `_acme-challenge.${cfg.originDomain}`,
            ],
            "route53:ChangeResourceRecordSetsRecordTypes": ["TXT"],
          },
        },
      })
    );
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["route53:ListResourceRecordSets"],
        resources: [this.originZone.hostedZoneArn],
      })
    );
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["route53:GetChange", "route53:ListHostedZonesByName"],
        resources: ["*"],
      })
    );

    this.instance = new ec2.Instance(this, "Host", {
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      instanceType: new ec2.InstanceType(cfg.hostInstanceType),
      // Pinned in code, not in a local synth context, so a deploy from any checkout uses the same
      // image and a newer AMI never silently replaces the server. Change it on purpose: it
      // replaces the host. Patches arrive through SSM Patch Manager instead.
      machineImage: ec2.MachineImage.genericLinux({ [cfg.region]: HOST_AMI }),
      securityGroup: this.hostSecurityGroup,
      role,
      ipv6AddressCount: 1,
      // IMDSv2 only, hop limit 1: no bridge-network container can reach the instance role.
      // The two that need it (Caddy for Route 53, the Google token sidecar) use the host's
      // network (infra/host/docker-compose.yml).
      httpTokens: ec2.HttpTokens.REQUIRED,
      httpPutResponseHopLimit: 1,
      httpEndpoint: true,
      detailedMonitoring: false,
      blockDevices: [
        {
          deviceName: "/dev/xvda",
          volume: ec2.BlockDeviceVolume.ebs(30, {
            volumeType: ec2.EbsDeviceVolumeType.GP3,
            encrypted: true,
          }),
        },
      ],
      userData: hostUserData(),
      userDataCausesReplacement: false,
    });

    this.eip = new ec2.CfnEIP(this, "Eip", {
      domain: "vpc",
      tags: [{ key: "Name", value: `loveiq-${cfg.stage}-host` }],
    });
    new ec2.CfnEIPAssociation(this, "EipAssoc", {
      allocationId: this.eip.attrAllocationId,
      instanceId: this.instance.instanceId,
    });
    new route53.ARecord(this, "OriginA", {
      zone: this.originZone,
      recordName: cfg.originDomain,
      target: route53.RecordTarget.fromIpAddresses(this.eip.attrPublicIp),
      ttl: Duration.minutes(5),
    });

    // Recover the same instance (same disk, same EIP) on an underlying hardware failure.
    new cloudwatch.Alarm(this, "SystemCheckRecover", {
      metric: new cloudwatch.Metric({
        namespace: "AWS/EC2",
        metricName: "StatusCheckFailed_System",
        dimensionsMap: { InstanceId: this.instance.instanceId },
        statistic: "Maximum",
        period: Duration.minutes(1),
      }),
      threshold: 1,
      evaluationPeriods: 2,
      alarmDescription: "Hardware failure: EC2 recovers the instance in place",
    }).addAlarmAction(
      new cwActions.Ec2Action(cwActions.Ec2InstanceAction.RECOVER),
      new cwActions.SnsAction(alerts)
    );

    // The OS stopped answering: reboot it, and tell us.
    new cloudwatch.Alarm(this, "InstanceCheckReboot", {
      metric: new cloudwatch.Metric({
        namespace: "AWS/EC2",
        metricName: "StatusCheckFailed_Instance",
        dimensionsMap: { InstanceId: this.instance.instanceId },
        statistic: "Maximum",
        period: Duration.minutes(1),
      }),
      threshold: 1,
      evaluationPeriods: 3,
      alarmDescription: "Instance check failing: EC2 reboots the host",
    }).addAlarmAction(
      new cwActions.Ec2Action(cwActions.Ec2InstanceAction.REBOOT),
      new cwActions.SnsAction(alerts)
    );

    // T4g runs in unlimited mode: sustained CPU above baseline costs extra. Say so the first hour.
    new cloudwatch.Alarm(this, "CpuCreditsCharged", {
      metric: new cloudwatch.Metric({
        namespace: "AWS/EC2",
        metricName: "CPUSurplusCreditsCharged",
        dimensionsMap: { InstanceId: this.instance.instanceId },
        statistic: "Sum",
        period: Duration.hours(1),
      }),
      threshold: 0,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription:
        "Host CPU above baseline long enough to be billed: size up or find the cause",
    }).addAlarmAction(new cwActions.SnsAction(alerts));

    // What CloudWatch can't see from outside the machine: infra/host/watch.sh reports it every 5 minutes
    // (systemd timer from deploy.sh) into this stage's own namespace, and nothing else.
    const ns = `LoveIQ/${cfg.stage}`;
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["cloudwatch:PutMetricData"],
        resources: ["*"], // PutMetricData has no resource ARN; the namespace condition scopes it
        conditions: { StringEquals: { "cloudwatch:namespace": ns } },
      })
    );
    const hostMemoryMiB = { "t4g.small": 2048, "t4g.medium": 4096 }[cfg.hostInstanceType] ?? 2048;
    const watch = (
      id: string,
      metricName: string,
      statistic: string,
      threshold: number,
      op: cloudwatch.ComparisonOperator,
      evaluationPeriods: number,
      what: string,
      missing = cloudwatch.TreatMissingData.NOT_BREACHING
    ) =>
      new cloudwatch.Alarm(this, id, {
        metric: new cloudwatch.Metric({
          namespace: ns,
          metricName,
          statistic,
          period: Duration.minutes(5),
        }),
        threshold,
        comparisonOperator: op,
        evaluationPeriods,
        treatMissingData: missing,
        alarmDescription: `loveiq ${cfg.stage} host: ${what}`,
      }).addAlarmAction(new cwActions.SnsAction(alerts));
    const gt = cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD;
    const lt = cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD;
    watch("DiskFilling", "DiskUsedPercent", "Maximum", 80, gt, 2, "disk over 80% full");
    watch(
      "LowMemory",
      "MemoryAvailableMB",
      "Minimum",
      Math.round(hostMemoryMiB * 0.1),
      lt,
      3,
      "under 10% of memory available for 15 min"
    );
    watch(
      "ContainerNearMemoryCap",
      "ContainerMemoryMaxPercent",
      "Maximum",
      80,
      gt,
      3,
      // 80, not 90: on 17 Dec 2026 embed sat at 81-86% for a day, then went from 84% to killed
      // inside 5 minutes, so a 90% alarm never fired before the kill.
      "a container above 80% of its memory cap for 15 min (next: killed)"
    );
    watch("ContainerKilled", "OomKills", "Sum", 0, gt, 1, "a container was killed for memory");
    watch(
      "ContainerRestarted",
      "ContainerRestarts",
      "Sum",
      0,
      gt,
      1,
      "a container crashed and restarted"
    );
    watch(
      "ContainerUnhealthy",
      "UnhealthyContainers",
      "Maximum",
      0,
      gt,
      2,
      "a container has been unhealthy for 10 min"
    );
    // No report for 15 min: the host, its timer or its CloudWatch access is down.
    watch(
      "WatchStopped",
      "DiskUsedPercent",
      "SampleCount",
      1,
      lt,
      3,
      "the watch stopped reporting for 15 min",
      cloudwatch.TreatMissingData.BREACHING
    );
    new cloudwatch.Alarm(this, "CpuHigh", {
      metric: new cloudwatch.Metric({
        namespace: "AWS/EC2",
        metricName: "CPUUtilization",
        dimensionsMap: { InstanceId: this.instance.instanceId },
        statistic: "Average",
        period: Duration.minutes(5),
      }),
      threshold: 85,
      comparisonOperator: gt,
      evaluationPeriods: 3,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: `loveiq ${cfg.stage} host: CPU above 85% for 15 min`,
    }).addAlarmAction(new cwActions.SnsAction(alerts));

    // infra/host as a zip in the CDK assets bucket. Only infrastructure deploys write it, so CI
    // (which can only pass a commit and an image digest) can never change what runs as root.
    const hostFiles = new s3assets.Asset(this, "HostFiles", {
      path: path.join(__dirname, "..", "host"),
      exclude: ["*.test.mjs", "README.md"],
    });
    // This one object, not the whole CDK assets bucket (other stacks' templates and code).
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["s3:GetObject"],
        resources: [hostFiles.bucket.arnForObjects(hostFiles.s3ObjectKey)],
      })
    );

    // CI's only way onto the host: fetch this commit's host files and run deploy.sh with an
    // image from THIS stage's repository. SSM checks the parameters against their patterns
    // before the script sees them, so nothing else can be injected.
    const deployDocument = new ssm.CfnDocument(this, "DeployDocument", {
      name: `LoveIQ-Deploy-${cfg.stage}`,
      documentType: "Command",
      updateMethod: "NewVersion",
      content: {
        schemaVersion: "2.2",
        description: `Deploy a commit of loveiq-web to the ${cfg.stage} host, roll back, restart or free disk`,
        parameters: {
          Action: {
            type: "String",
            allowedValues: ["deploy", "rollback", "restart", "prune"],
            default: "deploy",
          },
          Commit: { type: "String", allowedPattern: "^[0-9a-f]{40}$", default: "0".repeat(40) },
          ImageDigest: {
            type: "String",
            allowedPattern: "^sha256:[0-9a-f]{64}$",
            default: `sha256:${"0".repeat(64)}`,
          },
        },
        mainSteps: [
          {
            action: "aws:runShellScript",
            name: "deploy",
            inputs: {
              timeoutSeconds: "1800",
              runCommand: [
                "set -euo pipefail",
                'if [ "{{ Action }}" = rollback ]; then exec bash /opt/loveiq/host/deploy.sh rollback; fi',
                // Disk over 80%: unused images over a week old (a stopped color keeps its image, so rollback still
                // works), old build cache, the journal. Used by Jarvis's auto-fix and by hand.
                'if [ "{{ Action }}" = prune ]; then df -h / | tail -1; docker image prune -af --filter until=168h >/dev/null; docker builder prune -f --filter until=168h >/dev/null; journalctl --vacuum-size=200M >/dev/null 2>&1 || true; df -h / | tail -1; exit 0; fi',
                "tmp=$(mktemp -d); trap 'rm -rf \"$tmp\"' EXIT",
                `aws s3 cp "${hostFiles.s3ObjectUrl}" "$tmp/host.zip" --only-show-errors`,
                'python3 -m zipfile -e "$tmp/host.zip" "$tmp/host"',
                "rm -rf /opt/loveiq/host.prev; if [ -d /opt/loveiq/host ]; then mv /opt/loveiq/host /opt/loveiq/host.prev; fi",
                'mv "$tmp/host" /opt/loveiq/host',
                // Restart: any container Docker marks unhealthy, then the running release again through the
                // blue/green flow (fresh web containers, no downtime, the rollback target kept).
                'if [ "{{ Action }}" = restart ]; then docker ps -q --filter health=unhealthy | xargs -r docker restart >/dev/null; bash /opt/loveiq/host/deploy.sh restart; exit; fi',
                // Zip drops exec bits; everything runs through bash or node explicitly.
                `bash /opt/loveiq/host/deploy.sh "${this.repository.repositoryUri}@{{ ImageDigest }}" ${cfg.stage} {{ Commit }}`,
              ],
            },
          },
        ],
      },
    });
    this.deployDocumentName = deployDocument.ref;

    new CfnOutput(this, "HostInstanceId", { value: this.instance.instanceId });
    new CfnOutput(this, "RepositoryUri", { value: this.repository.repositoryUri });
    new CfnOutput(this, "StaticBucketName", { value: this.staticBucket.bucketName });
    // Add these as one NS record for the sub-zone at united-domains.
    new CfnOutput(this, "OriginZoneNameServers", {
      value: Fn.join(",", this.originZone.hostedZoneNameServers ?? []),
    });
    Tags.of(this).add("stage", cfg.stage);
  }
}

/**
 * Docker only. The Compose plugin and everything else arrive with deploy.sh over SSM: at boot
 * the Elastic IP may not be attached yet, and dnf reaches its repos through the S3 endpoint.
 */
function hostUserData(): ec2.UserData {
  const ud = ec2.UserData.forLinux();
  ud.addCommands(
    "set -euo pipefail",
    "for i in 1 2 3 4 5; do dnf install -y docker && break; sleep 10; done",
    "systemctl enable --now docker",
    "mkdir -p /opt/loveiq"
  );
  return ud;
}
