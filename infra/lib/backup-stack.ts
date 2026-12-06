import { CfnOutput, Duration, RemovalPolicy, Stack, StackProps, Tags } from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";
import * as s3 from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";

import { githubPrincipal, githubProvider, githubSubject } from "./ci-stack";

/** Privacy policy §9: a deleted account's data is kept for at most 30 days, backups included. */
export const BACKUP_LOCK_DAYS = 28;
// S3 rounds each lifecycle step up to midnight UTC: a delete marker by day 27, then a day as a
// noncurrent version, so a copy is gone by day 29 (its lock ends on day 28), plus S3's queue.
export const BACKUP_EXPIRY_DAYS = 26;

/**
 * The backup account: one S3 bucket for the weekly age-encrypted database dumps.
 * Object Lock in COMPLIANCE mode, so for 28 days no one (root included, and no compromised
 * prod or CI credential) can delete or overwrite a copy. Lifecycle rules then remove it, so
 * nothing outlives the privacy policy's 30 days. The only writer is db-backup.yml on main,
 * and it can only add objects.
 */
export class BackupStack extends Stack {
  readonly bucket: s3.Bucket;
  readonly writerRole: iam.Role;

  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    this.bucket = new s3.Bucket(this, "DbBackups", {
      bucketName: `loveiq-db-backups-${this.account}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: true, // required by Object Lock
      objectLockDefaultRetention: s3.ObjectLockRetention.compliance(
        Duration.days(BACKUP_LOCK_DAYS)
      ),
      lifecycleRules: [
        {
          id: "expire",
          expiration: Duration.days(BACKUP_EXPIRY_DAYS),
          noncurrentVersionExpiration: Duration.days(1),
        },
        { id: "tidy-delete-markers", expiredObjectDeleteMarker: true },
      ],
      removalPolicy: RemovalPolicy.RETAIN,
    });

    this.writerRole = new iam.Role(this, "DbBackupWriter", {
      roleName: "loveiq-db-backup-writer",
      assumedBy: githubPrincipal(
        githubProvider(this),
        githubSubject("ref:refs/heads/main", "db-backup.yml")
      ),
      description: "GitHub db-backup.yml on main: add encrypted dumps, nothing else",
    });
    this.writerRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ["s3:PutObject"],
        resources: [this.bucket.arnForObjects("db/*")],
      })
    );

    new CfnOutput(this, "BucketName", { value: this.bucket.bucketName });
    new CfnOutput(this, "WriterRoleArn", { value: this.writerRole.roleArn });
    Tags.of(this).add("stage", "backup");
  }
}
