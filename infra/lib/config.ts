/**
 * One place for every per-stage choice (AWS move, Nov 2026; plan: ~/.claude/plans/smooth-soaring-fountain.md).
 * Sizes follow the plan's cost model: the host and the database are the only always-on costs.
 */
export type StageName = "prod" | "staging";

export interface StageConfig {
  readonly stage: StageName;
  /** 12-digit AWS account id of the stage's account (from the environment; see bin/loveiq.ts). */
  readonly account: string;
  readonly region: "eu-central-1";
  /** EC2 host running the containers (web, jobs, caddy, postgrest, gotrue, cron, vector). */
  readonly hostInstanceType: string;
  /** RDS PostgreSQL instance class. */
  readonly dbInstanceClass: string;
  readonly dbAllocatedStorageGb: number;
  readonly dbMaxAllocatedStorageGb: number;
  /** Point-in-time recovery window. */
  readonly dbBackupRetentionDays: number;
  /** Names the site is served on; the first is canonical. One certificate (ACM: 10 names max). */
  readonly siteDomains: readonly string[];
  /** Names that only 308 to the canonical name; a second distribution and certificate. */
  readonly redirectDomains: readonly string[];
  /** Origin host name in the Route 53 sub-zone we control (Caddy's TLS name for CloudFront). */
  readonly originDomain: string;
  /** Route 53 sub-zone delegated from united-domains (one NS record there; the main zones stay put). */
  readonly originZone: string;
  /** Keep the database's IPv6 egress open: only during logical replication from Supabase. */
  readonly dbIpv6Egress: boolean;
  /** AWS WAF in front of CloudFront: off, counting only (first week), or blocking (edge-stack.ts webAcl). */
  readonly waf: "off" | "count" | "block";
  /** GitHub environment the deploy workflow runs in; the deploy roles trust only it. */
  readonly githubEnvironment: string;
  /**
   * An account has one GitHub sign-in provider. Prod shares the staging account until AWS raises
   * our account limit (3 Dec 2026), and staging's Ci stack made the provider there, so prod's
   * stack points at it instead of creating a second one (which AWS refuses).
   */
  readonly createsGithubProvider: boolean;
  /**
   * Audience of Google's workload identity provider for this stage's AWS pool
   * (//iam.googleapis.com/projects/<number>/locations/global/workloadIdentityPools/...).
   * Until set, the host may not mint identity tokens at all.
   */
  readonly googleWifAudience?: string;
}

export const GITHUB_REPO = "loveiqhq/loveiq";

/** The firewall's log bucket (alerts-stack.ts makes it; edge-stack.ts logs to it). */
export const wafLogBucket = (cfg: Pick<StageConfig, "stage" | "account">) =>
  `aws-waf-logs-loveiq-${cfg.stage}-${cfg.account}`;

const REGION = "eu-central-1" as const;

export function stageConfig(stage: StageName, account: string): StageConfig {
  if (!/^\d{12}$/.test(account)) throw new Error(`${stage}: account id must be 12 digits`);
  if (stage === "prod") {
    return {
      stage,
      account,
      region: REGION,
      hostInstanceType: "t4g.medium",
      dbInstanceClass: "t4g.small",
      dbAllocatedStorageGb: 20,
      dbMaxAllocatedStorageGb: 100,
      dbBackupRetentionDays: 14,
      siteDomains: ["www.loveiq.org", "api.loveiq.org", "assets.loveiq.org"],
      // All 308 to www with path and query, as on Vercel today (apex included).
      redirectDomains: [
        "loveiq.org",
        "loveiq.de",
        "www.loveiq.de",
        "myloveiq.org",
        "www.myloveiq.org",
        "tryloveiq.com",
        "www.tryloveiq.com",
        "loveiqreport.com",
        "www.loveiqreport.com",
      ],
      originDomain: "origin.aws.loveiq.org",
      originZone: "aws.loveiq.org",
      dbIpv6Egress: true, // Supabase exit (4 Dec 2026): on while RDS replicates from Supabase; off after cutover
      waf: "block", // counted 3-15 Dec 2026, blocks since (Eman, 15 Dec)
      githubEnvironment: "aws-production",
      createsGithubProvider: false,
      // Google project loveiq-brain, pool aws-hosts, provider prod: created right after the first Host
      // deploy, with an attribute condition that admits only this stage's host role (as staging's).
      googleWifAudience:
        "//iam.googleapis.com/projects/824530086559/locations/global/workloadIdentityPools/aws-hosts/providers/prod",
    };
  }
  return {
    stage,
    account,
    region: REGION,
    hostInstanceType: "t4g.small",
    dbInstanceClass: "t4g.micro",
    dbAllocatedStorageGb: 20,
    dbMaxAllocatedStorageGb: 50,
    dbBackupRetentionDays: 7,
    // staging.loveiq.org serves the `staging` branch (deploy.yml). Deploy this only after its DNS stops
    // being a CNAME to Vercel (an A record first): a Vercel CNAME inherits Vercel's CAA record, which
    // admits no Amazon CA, and ACM validation FAILS (1 Dec 2026). main-staging stays as an alias.
    siteDomains: ["staging.loveiq.org", "main-staging.loveiq.org", "api-staging.loveiq.org"],
    redirectDomains: [],
    // Its own sub-zone, apart from prod's: each host may write only its own zone's ACME record.
    originDomain: "origin.aws-staging.loveiq.org",
    originZone: "aws-staging.loveiq.org",
    dbIpv6Egress: true, // Supabase exit rehearsal (4 Dec 2026); off after cutover
    // Staging sits behind its password gate; prod's week in count mode finds false positives.
    waf: "off",
    githubEnvironment: "aws-staging",
    createsGithubProvider: true,
    // Google project loveiq-brain, pool aws-hosts, provider staging: its attribute condition admits
    // only this stage's host role, which may impersonate ga4-reader (1 Dec 2026).
    googleWifAudience:
      "//iam.googleapis.com/projects/824530086559/locations/global/workloadIdentityPools/aws-hosts/providers/staging",
  };
}

/** S3 bucket CloudFront serves `/_next/static` from (named, because the edge stack is in us-east-1). */
export function staticBucketName(cfg: StageConfig): string {
  return `loveiq-${cfg.stage}-static-${cfg.account}`;
}

/**
 * The stage's image registry. Staging keeps its first name: renaming would replace it. Prod gets
 * its own, because both stages share one account (3 Dec 2026). deploy.sh accepts only this name.
 */
export function repositoryName(cfg: StageConfig): string {
  return cfg.stage === "staging" ? "loveiq-web" : `loveiq-${cfg.stage}-web`;
}

/**
 * Secrets live in SSM Parameter Store (since 5 Dec 2026), created by hand or script, never by
 * CloudFormation, so no value is ever in a template:
 * - `/loveiq/<stage>/app/<KEY>`: SecureString, eu-central-1, one per key of the app environment.
 *   deploy.sh reads the whole path.
 * - `/loveiq/<stage>/origin-verify`: String, us-east-1. CloudFront resolves it at deploy (a header
 *   can't take a SecureString); deploy.sh reads it for Caddy.
 * - `/loveiq/<stage>/db/...`: SecureString, eu-central-1, the database's own logins. The host is
 *   denied these (host-stack.ts).
 */
export function appParameterPath(cfg: StageConfig): string {
  return `/loveiq/${cfg.stage}/app`;
}

export function originVerifyParameterName(cfg: StageConfig): string {
  return `/loveiq/${cfg.stage}/origin-verify`;
}

export function dbParameterPath(cfg: StageConfig): string {
  return `/loveiq/${cfg.stage}/db`;
}
