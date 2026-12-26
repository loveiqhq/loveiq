import { Duration, RemovalPolicy, SecretValue, Stack, StackProps, Tags } from "aws-cdk-lib";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cwActions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as rds from "aws-cdk-lib/aws-rds";
import * as sns from "aws-cdk-lib/aws-sns";
import { Construct } from "constructs";

import { type StageConfig, dbParameterPath } from "./config";

/**
 * RDS PostgreSQL 17, single-AZ, private, encrypted, PITR. Replaces Supabase's database.
 * Only the host's security group may connect (PostgREST, GoTrue, admin port-forwards via SSM).
 * Extensions used today (pg_cron, pg_stat_statements, pg_trgm, pgcrypto, uuid-ossp, vector)
 * all exist on RDS; supabase_vault is unused and not carried over.
 */
export class DataStack extends Stack {
  readonly db: rds.DatabaseInstance;
  readonly dbSecurityGroup: ec2.SecurityGroup;

  constructor(
    scope: Construct,
    id: string,
    cfg: StageConfig,
    vpc: ec2.IVpc,
    alerts: sns.ITopic,
    wake: sns.ITopic | undefined,
    props?: StackProps
  ) {
    super(scope, id, props);
    const prod = cfg.stage === "prod";

    this.dbSecurityGroup = new ec2.SecurityGroup(this, "DbSg", {
      vpc,
      description: "RDS: reachable only from the app host",
      allowAllOutbound: false,
      allowAllIpv6Outbound: cfg.dbIpv6Egress, // only while replicating from Supabase
    });
    if (cfg.dbIpv6Egress) {
      // RDS does not open outbound IPv6 connections through the egress-only gateway (tested 4 Dec 2026:
      // CREATE SUBSCRIPTION timed out while the host reached the same address), so logical replication
      // from Supabase's IPv6-only host goes through a TCP relay on the app host (infra/db/README.md).
      this.dbSecurityGroup.addEgressRule(
        // CDK's default VPC range (network-stack.ts sets none). A literal, not vpc.vpcCidrBlock: that
        // cross-stack import made CloudFormation want to replace this security group.
        ec2.Peer.ipv4("10.0.0.0/16"),
        ec2.Port.tcp(6432),
        "Logical replication from Supabase via the host relay (migration only)"
      );
    }

    const engine = rds.DatabaseInstanceEngine.postgres({
      version: rds.PostgresEngineVersion.VER_17_9,
    });
    const parameters = new rds.ParameterGroup(this, "Params", {
      engine,
      parameters: {
        shared_preload_libraries: "pg_stat_statements,pg_cron",
        "cron.database_name": "postgres",
        "rds.force_ssl": "1",
        // Same statement ceiling Supabase gave the API roles is set per role after the move.
        log_min_duration_statement: "2000",
        timezone: "UTC",
        // Logical replication FROM Supabase needs nothing here (RDS is the subscriber).
      },
    });

    this.db = new rds.DatabaseInstance(this, "Db", {
      engine,
      parameterGroup: parameters,
      instanceType: new ec2.InstanceType(cfg.dbInstanceClass),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [this.dbSecurityGroup],
      networkType: rds.NetworkType.DUAL,
      publiclyAccessible: false,
      multiAz: false,
      allocatedStorage: cfg.dbAllocatedStorageGb,
      maxAllocatedStorage: cfg.dbMaxAllocatedStorageGb,
      storageType: rds.StorageType.GP3,
      storageEncrypted: true,
      // The master password is a SecureString in Parameter Store (config.ts). CloudFormation
      // resolves it at deploy; the template holds only the reference. A new value reaches RDS only
      // when this property changes, e.g. with a version suffix (`ssmSecure(name, "2")`).
      credentials: rds.Credentials.fromPassword(
        "loveiq_admin",
        SecretValue.ssmSecure(`${dbParameterPath(cfg)}/master-password`)
      ),
      databaseName: "postgres",
      backupRetention: Duration.days(cfg.dbBackupRetentionDays),
      preferredBackupWindow: "02:00-02:30",
      preferredMaintenanceWindow: "sun:02:45-sun:03:15",
      autoMinorVersionUpgrade: true,
      enablePerformanceInsights: true, // 7 days are free
      deletionProtection: prod,
      removalPolicy: RemovalPolicy.SNAPSHOT,
      copyTagsToSnapshot: true,
      monitoringInterval: Duration.seconds(0), // enhanced monitoring costs extra; Performance Insights covers it
    });
    const memoryMiB =
      { "t4g.micro": 1024, "t4g.small": 2048, "t4g.medium": 4096 }[cfg.dbInstanceClass] ?? 2048;
    const alarm = (
      id: string,
      metric: cloudwatch.IMetric,
      threshold: number,
      op: cloudwatch.ComparisonOperator,
      what: string
    ) =>
      new cloudwatch.Alarm(this, id, {
        metric,
        threshold,
        comparisonOperator: op,
        evaluationPeriods: 3,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        alarmDescription: `loveiq ${cfg.stage} database: ${what}`,
      }).addAlarmAction(new cwActions.SnsAction(alerts));
    const lt = cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD;
    const gt = cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD;
    alarm(
      "CpuCreditsCharged",
      this.db.metric("CPUSurplusCreditsCharged", { statistic: "Sum", period: Duration.hours(1) }),
      0,
      gt,
      "CPU above baseline long enough to be billed"
    );
    alarm(
      "LowStorage",
      this.db.metricFreeStorageSpace({ period: Duration.minutes(5) }),
      4 * 1024 ** 3,
      lt,
      "under 4 GiB of storage left (autoscaling should have grown it)"
    );
    // A 1 GiB instance (staging's t4g.micro) keeps ~100 MiB free in normal use: at 10% it flapped 40 times on
    // 4-5 Dec 2026 with swap steady. 5% (51 MiB) still catches a real squeeze there; bigger instances keep 10%.
    const lowMemoryShare = memoryMiB <= 1024 ? 0.05 : 0.1;
    alarm(
      "LowMemory",
      this.db.metricFreeableMemory({ period: Duration.minutes(5) }),
      memoryMiB * lowMemoryShare * 1024 ** 2,
      lt,
      `under ${lowMemoryShare * 100}% of memory free`
    );
    if (wake) {
      // The same line, held for 30 minutes. LowMemory can't ring: it fires after 15, and both dips in
      // December 2026 passed by themselves after about 20. It mails first, so this one only rings.
      const lasting = new cloudwatch.Alarm(this, "LowMemoryLasting", {
        metric: this.db.metricFreeableMemory({ period: Duration.minutes(5) }),
        threshold: memoryMiB * lowMemoryShare * 1024 ** 2,
        comparisonOperator: lt,
        evaluationPeriods: 6,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        alarmDescription: `loveiq ${cfg.stage} database: under ${lowMemoryShare * 100}% of memory free for 30 min`,
      });
      const ring = new cwActions.SnsAction(wake);
      lasting.addAlarmAction(ring);
      lasting.addOkAction(ring);
    }
    alarm(
      "CpuHigh",
      this.db.metricCPUUtilization({ period: Duration.minutes(5) }),
      80,
      gt,
      "CPU above 80% for 15 min"
    );
    alarm(
      "ManyConnections",
      this.db.metricDatabaseConnections({ period: Duration.minutes(5) }),
      100,
      gt,
      "over 100 connections (leak, or PostgREST pool misconfigured)"
    );
    Tags.of(this).add("stage", cfg.stage);
  }
}
