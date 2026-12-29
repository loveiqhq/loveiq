import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";

import { buildBackup, buildStage } from "../lib/app";
import { BACKUP_EXPIRY_DAYS, BACKUP_LOCK_DAYS } from "../lib/backup-stack";
import { repositoryName, stageConfig } from "../lib/config";
import { viewerRequestSource } from "../lib/edge-function";
import { HOST_AMI, POSTHOG_EU_EGRESS } from "../lib/host-stack";
import {
  COMPANY_SITES,
  companySites,
  siteRequestSource,
  type StaticSite,
} from "../lib/sites-stack";

const CACHING_DISABLED = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad";
const ALL_VIEWER_EXCEPT_HOST = "b689b0a8-53d0-40ab-baf2-68738e2966ac";

// Same feature flags the CLI gets from cdk.json.
const newApp = () =>
  new App({ context: JSON.parse(readFileSync(`${__dirname}/../cdk.json`, "utf8")).context });

function templates(stage: "prod" | "staging", account: string) {
  const stacks = buildStage(newApp(), stageConfig(stage, account));
  const out = {} as Record<keyof typeof stacks, Template>;
  for (const [k, v] of Object.entries(stacks))
    out[k as keyof typeof stacks] = Template.fromStack(v);
  return out;
}
const prod = templates("prod", "111111111111");
const staging = templates("staging", "222222222222");
const json = (t: Template) => JSON.stringify(t.toJSON());

describe("network", () => {
  it("has no NAT gateway, and a database internet route only while it replicates from Supabase", () => {
    for (const [t, stage] of [
      [prod.network, "prod"],
      [staging.network, "staging"],
    ] as const) {
      t.resourceCountIs("AWS::EC2::NatGateway", 0);
      // dbIpv6Egress (Supabase exit, Dec 2026): outbound-only IPv6, never IPv4, and off after the cutover.
      const migrating = stageConfig(stage, "111111111111").dbIpv6Egress;
      t.resourceCountIs("AWS::EC2::EgressOnlyInternetGateway", migrating ? 1 : 0);
      const routes = Object.values(t.findResources("AWS::EC2::Route")).map((r) => r.Properties);
      expect(
        routes.filter((r) => r.DestinationCidrBlock === "0.0.0.0/0" && r.NatGatewayId)
      ).toEqual([]);
      for (const r of routes.filter((r) => r.EgressOnlyInternetGatewayId)) {
        expect(r.DestinationIpv6CidrBlock).toBe("::/0");
      }
    }
  });
});

describe("database", () => {
  it("is private, encrypted, TLS-only and recoverable", () => {
    prod.data.hasResourceProperties("AWS::RDS::DBInstance", {
      PubliclyAccessible: false,
      StorageEncrypted: true,
      DeletionProtection: true,
      BackupRetentionPeriod: 14,
      NetworkType: "DUAL",
    });
    prod.data.hasResourceProperties("AWS::RDS::DBParameterGroup", {
      Parameters: Match.objectLike({ "rds.force_ssl": "1" }),
    });
    staging.data.hasResourceProperties("AWS::RDS::DBInstance", {
      DeletionProtection: false,
      BackupRetentionPeriod: 7,
    });
  });

  it("warns of low memory under 10% free, 5% on a 1 GiB instance (staging flapped at 10%)", () => {
    const threshold = (t: typeof prod.data) =>
      Object.values(t.findResources("AWS::CloudWatch::Alarm"))
        .map((a) => a.Properties)
        .find((p) => p.MetricName === "FreeableMemory").Threshold;
    expect(threshold(prod.data)).toBeCloseTo(2048 * 0.1 * 1024 ** 2);
    expect(threshold(staging.data)).toBeCloseTo(1024 * 0.05 * 1024 ** 2);
  });

  it("opens no port to any address range", () => {
    expect(json(prod.data)).not.toMatch(/"CidrIp(v6)?":"(0\.0\.0\.0\/0|::\/0)"[^}]*"FromPort"/);
    prod.host.hasResourceProperties("AWS::EC2::SecurityGroupIngress", {
      FromPort: 5432,
      ToPort: 5432,
      SourceSecurityGroupId: Match.anyValue(),
    });
  });
});

describe("host", () => {
  it("boots the image pinned in code, never a looked-up latest one", () => {
    for (const t of [prod.host, staging.host]) {
      const [instance] = Object.values(t.findResources("AWS::EC2::Instance"));
      expect(instance.Properties.ImageId).toBe(HOST_AMI);
    }
  });

  it("takes HTTPS from CloudFront only, never SSH", () => {
    const inline = Object.values(prod.host.findResources("AWS::EC2::SecurityGroup"))
      .flatMap((g) => g.Properties.SecurityGroupIngress ?? [])
      .filter((r: { FromPort: number }) => r.FromPort !== 5433); // PostHog's relay, its own test below
    // While RDS replicates from Supabase (dbIpv6Egress), one more: the relay port, from the database only.
    expect(inline).toEqual(
      stageConfig("prod", "111111111111").dbIpv6Egress
        ? [
            expect.objectContaining({
              IpProtocol: "tcp",
              FromPort: 6432,
              ToPort: 6432,
              SourceSecurityGroupId: expect.anything(),
            }),
          ]
        : []
    );
    const rules = Object.values(prod.host.findResources("AWS::EC2::SecurityGroupIngress")).map(
      (r) => r.Properties
    );
    expect(rules).toHaveLength(2);
    expect(rules).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          IpProtocol: "tcp",
          FromPort: 443,
          ToPort: 443,
          SourcePrefixListId: expect.anything(),
        }),
        expect.objectContaining({
          IpProtocol: "tcp",
          FromPort: 5432,
          ToPort: 5432,
          SourceSecurityGroupId: expect.anything(),
        }),
      ])
    );
    // (Egress to 0.0.0.0/0 is expected: ECR, Parameter Store, ACME, CloudWatch.)
    expect(json(prod.host)).not.toMatch(/"FromPort":22\b/);
  });

  it("opens the PostHog warehouse relay to PostHog's EU addresses only, on prod only", () => {
    const relay = (t: typeof prod.host) =>
      Object.values(t.findResources("AWS::EC2::SecurityGroup"))
        .flatMap((g) => g.Properties.SecurityGroupIngress ?? [])
        .filter((r: { FromPort: number }) => r.FromPort === 5433);
    expect(relay(prod.host)).toEqual(
      POSTHOG_EU_EGRESS.map((ip) =>
        expect.objectContaining({
          IpProtocol: "tcp",
          FromPort: 5433,
          ToPort: 5433,
          CidrIp: `${ip}/32`,
        })
      )
    );
    expect(relay(staging.host)).toEqual([]);
    // The relay's own source check names the same addresses.
    const cfg = readFileSync(join(__dirname, "../host/posthog-relay/haproxy.cfg"), "utf8");
    expect(cfg).toContain(`{ src ${POSTHOG_EU_EGRESS.join(" ")} }`);
  });

  it("requires IMDSv2 that containers can't reach, and encrypts its disk", () => {
    prod.host.hasResourceProperties("AWS::EC2::Instance", {
      MetadataOptions: Match.objectLike({ HttpTokens: "required", HttpPutResponseHopLimit: 1 }),
      BlockDeviceMappings: [Match.objectLike({ Ebs: Match.objectLike({ Encrypted: true }) })],
    });
  });

  it("lets the host change only Caddy's ACME TXT record in the origin zone", () => {
    prod.host.hasResourceProperties("AWS::IAM::Policy", {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: "route53:ChangeResourceRecordSets",
            Condition: {
              "ForAllValues:StringEquals": {
                "route53:ChangeResourceRecordSetsNormalizedRecordNames": [
                  "_acme-challenge.origin.aws.loveiq.org",
                ],
                "route53:ChangeResourceRecordSetsRecordTypes": ["TXT"],
              },
            },
          }),
        ]),
      },
    });
  });

  it("pins each stage's identity tokens to its own Google provider", () => {
    for (const [host, stage] of [
      [prod.host, "prod"],
      [staging.host, "staging"],
    ] as const) {
      const grant = Object.values(host.findResources("AWS::IAM::Policy"))
        .flatMap((p) => p.Properties.PolicyDocument.Statement)
        .find((s: { Action: unknown }) => s.Action === "sts:GetWebIdentityToken");
      const audience = stageConfig(stage, "222222222222").googleWifAudience;
      expect(audience).toMatch(new RegExp(`/providers/${stage}$`));
      expect(grant.Condition["ForAllValues:StringEquals"]["sts:IdentityTokenAudience"]).toEqual([
        audience,
      ]);
      expect(grant.Condition.StringEquals["sts:SigningAlgorithm"]).toBe("RS256");
    }
  });

  it("writes app logs only into its own stage's CloudWatch group, kept 30 days", () => {
    for (const [host, stage] of [
      [prod.host, "prod"],
      [staging.host, "staging"],
    ] as const) {
      host.hasResourceProperties("AWS::Logs::LogGroup", {
        LogGroupName: `/loveiq/${stage}/app`,
        RetentionInDays: 30,
      });
      const logStatements = Object.values(host.findResources("AWS::IAM::Policy"))
        .flatMap((p) => p.Properties.PolicyDocument.Statement as { Action: string | string[] }[])
        .filter((s) => [s.Action].flat().some((a) => a.startsWith("logs:")));
      expect(logStatements.length).toBeGreaterThan(0);
      // Every log permission names this stage's own group (AppLogs), never a wildcard.
      for (const s of logStatements) expect(JSON.stringify(s)).toMatch(/AppLogs/);
      expect(JSON.stringify(logStatements)).not.toMatch(/"Resource":"\*"/);
    }
  });

  it("ships container logs to that group through the host's own role", () => {
    const vector = readFileSync(`${__dirname}/../host/vector/vector.yaml`, "utf8");
    expect(vector).toMatch(/type: aws_cloudwatch_logs/);
    expect(vector).toMatch(/group_name: \/loveiq\/\$\{STAGE\}\/app/);
    expect(vector).toMatch(/create_missing_group: false/);
    // IMDSv2 with hop limit 1 reaches only host-network containers: Vector needs the host's.
    const compose = readFileSync(`${__dirname}/../host/docker-compose.yml`, "utf8");
    expect(compose).toMatch(/\n {2}vector:\n(?: {4}.*\n|\s*\n)*? {4}network_mode: host/);
    // On the host network its API (tap streams live events) would answer every host process: off.
    expect(vector).toMatch(/\napi:\n(?: {2}#.*\n)* {2}enabled: false/);
    expect(compose).not.toMatch(/8686/);
  });

  it("ships host scripts with infrastructure deploys only, never from CI", () => {
    const doc = Object.values(prod.host.findResources("AWS::SSM::Document"))[0].Properties;
    const steps = JSON.stringify(doc.Content.mainSteps);
    expect(steps).toContain("cdk-hnb659fds-assets");
    expect(steps).not.toContain("deploy/");
    expect(json(prod.ci)).not.toContain("deploy/*");
    // The host reads that one object, not the whole assets bucket.
    const reads = Object.values(prod.host.findResources("AWS::IAM::Policy"))
      .flatMap((p) => p.Properties.PolicyDocument.Statement)
      .filter((st: { Action: unknown }) => JSON.stringify(st.Action).includes("s3:GetObject"));
    expect(JSON.stringify(reads)).not.toMatch(/assets[^"]*\/\*"/);
  });

  it("lets CI run only the deploy document, with an image from this stage's registry", () => {
    expect(json(prod.ci)).not.toContain("AWS-RunShellScript");
    const doc = Object.values(prod.host.findResources("AWS::SSM::Document"))[0].Properties;
    expect(doc.Content.parameters.ImageDigest.allowedPattern).toBe("^sha256:[0-9a-f]{64}$");
    expect(doc.Content.parameters.Commit.allowedPattern).toBe("^[0-9a-f]{40}$");
    expect(JSON.stringify(doc.Content.mainSteps)).toContain("@{{ ImageDigest }}");
  });

  it("watches disk, memory and containers, and alarms when the watch itself stops", () => {
    for (const [t, stage] of [
      [prod.host, "prod"],
      [staging.host, "staging"],
    ] as const) {
      const alarms = Object.values(t.findResources("AWS::CloudWatch::Alarm")).map(
        (a) => a.Properties
      );
      const own = alarms.filter((a) => a.Namespace === `LoveIQ/${stage}`);
      expect(own.map((a) => a.MetricName).sort()).toEqual(
        [
          "ContainerMemoryMaxPercent",
          "ContainerRestarts",
          "DiskUsedPercent",
          "DiskUsedPercent",
          "MemoryAvailableMB",
          "OomKills",
          "UnhealthyContainers",
        ].sort()
      );
      for (const a of own) expect(a.AlarmActions).toHaveLength(1);
      const stopped = own.find((a) => a.Statistic === "SampleCount");
      expect(stopped.TreatMissingData).toBe("breaching");
      expect(
        alarms.some((a) => a.Namespace === "AWS/EC2" && a.MetricName === "CPUUtilization")
      ).toBe(true);
      // The host writes metrics into its own stage's namespace and nowhere else.
      const put = Object.values(t.findResources("AWS::IAM::Policy"))
        .flatMap((p) => p.Properties.PolicyDocument.Statement)
        .find((s: { Action: string }) => s.Action === "cloudwatch:PutMetricData");
      expect(put.Condition).toEqual({
        StringEquals: { "cloudwatch:namespace": `LoveIQ/${stage}` },
      });
    }
    for (const t of [prod.data, staging.data])
      t.hasResourceProperties("AWS::CloudWatch::Alarm", {
        MetricName: "CPUUtilization",
        Threshold: 80,
      });
  });

  it("keeps no secret in Secrets Manager: the database password comes from Parameter Store", () => {
    for (const t of [prod.host, staging.host, prod.data, staging.data]) {
      t.resourceCountIs("AWS::SecretsManager::Secret", 0);
      t.resourceCountIs("AWS::SecretsManager::SecretTargetAttachment", 0);
    }
    for (const [t, stage] of [
      [prod.data, "prod"],
      [staging.data, "staging"],
    ] as const) {
      t.hasResourceProperties("AWS::RDS::DBInstance", {
        MasterUsername: "loveiq_admin",
        MasterUserPassword: `{{resolve:ssm-secure:/loveiq/${stage}/db/master-password}}`,
      });
    }
  });

  it("reads its own stage's app parameters and origin value, and nothing of the other stage", () => {
    for (const [t, stage, other, account] of [
      [prod.host, "prod", "staging", "111111111111"],
      [staging.host, "staging", "prod", "222222222222"],
    ] as const) {
      const statements = Object.values(t.findResources("AWS::IAM::Policy")).flatMap(
        (p) => p.Properties.PolicyDocument.Statement
      );
      const allow = statements.find(
        (s: { Effect: string; Action: string[] }) =>
          s.Effect === "Allow" && [s.Action].flat().includes("ssm:GetParametersByPath")
      );
      expect(JSON.stringify(allow.Resource)).toContain(`:parameter/loveiq/${stage}/app`);
      expect(JSON.stringify(allow.Resource)).toContain(
        `arn:aws:ssm:us-east-1:${account}:parameter/loveiq/${stage}/origin-verify`
      );
      expect(JSON.stringify(allow.Resource)).not.toContain(`/loveiq/${other}`);
      const deny = statements.find((s: { Sid?: string }) => s.Sid === "OnlyItsOwnParameters");
      expect(deny.Effect).toBe("Deny");
      expect([deny.Action].flat()).toEqual(
        expect.arrayContaining([
          "ssm:GetParameter",
          "ssm:GetParameters",
          "ssm:GetParametersByPath",
          "ssm:GetParameterHistory",
        ])
      );
      // Deny everything but exactly the three ARNs the allow names: no other stage, no db logins.
      expect(deny.Resource).toBeUndefined();
      expect(deny.NotResource).toEqual(allow.Resource);
      expect(JSON.stringify(deny.NotResource)).not.toContain(`/loveiq/${other}`);
      expect(JSON.stringify(deny.NotResource)).not.toContain(`/loveiq/${stage}/db`);
      // Why the deny is needed: this managed policy allows ssm:GetParameter(s) on every parameter.
      expect(json(t)).toContain("AmazonSSMManagedInstanceCore");
    }
  });

  it("deploy.sh rebuilds the app environment from the stage's parameters, and stops on none", () => {
    const src = readFileSync(`${__dirname}/../host/deploy.sh`, "utf8");
    const start = src.indexOf("APP_JSON=$(aws ssm");
    const block = src.slice(start, src.indexOf("\n", src.indexOf("|| die", start)));
    // The stub answers only the exact call deploy.sh must make, as the real CLI would print it.
    const call = (stage: string) =>
      `ssm get-parameters-by-path --path /loveiq/${stage}/app --with-decryption ` +
      "--query Parameters[].[Name, Value] --output json";
    const run = (stage: string, reply: string) =>
      execFileSync("bash", [
        "-c",
        `set -euo pipefail; die() { echo "DIE $*"; exit 3; }; STAGE=${stage}
aws() { [[ "$*" == "${call(stage)}" ]] || { echo "unexpected: aws $*"; exit 9; }; printf '%s' '${reply}'; }
${block}
printf '%s' "$APP_JSON"`,
      ]).toString();
    const reply = JSON.stringify([
      ["/loveiq/prod/app/CRON_SECRET", 'a b=c "q" ü'],
      ["/loveiq/prod/app/HOST_SITE_HOSTS", "www.loveiq.org loveiq.org"],
    ]);
    expect(JSON.parse(run("prod", reply))).toEqual({
      CRON_SECRET: 'a b=c "q" ü',
      HOST_SITE_HOSTS: "www.loveiq.org loveiq.org",
    });
    // No parameters: it stops before writing anything, with its own message.
    let refused = "";
    try {
      run("prod", "[]");
    } catch (e) {
      refused = String((e as { stdout?: Buffer }).stdout);
    }
    expect(refused).toContain("DIE no parameters under /loveiq/prod/app");
  });

  it("lets only this account's CloudFront read static files", () => {
    prod.host.hasResourceProperties("AWS::S3::BucketPolicy", {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Principal: { Service: "cloudfront.amazonaws.com" },
            Action: "s3:GetObject",
            Resource: Match.objectLike({
              "Fn::Join": Match.arrayWith([Match.arrayWith(["/_next/static/*"])]),
            }),
            Condition: Match.objectLike({ StringEquals: { "AWS:SourceAccount": "111111111111" } }),
          }),
        ]),
      },
    });
  });
});

describe("edge", () => {
  const distributions = (t: Template) =>
    Object.values(t.findResources("AWS::CloudFront::Distribution")).map(
      (d) => d.Properties.DistributionConfig
    );
  const site = (t: Template) =>
    distributions(t).find((d) => d.Aliases.includes(d.Aliases[0]) && d.Origins.length > 1);

  it("sends the origin secret as a reference, never a value, with a 120 s timeout", () => {
    const origin = site(prod.edge).Origins.find(
      (o: { DomainName: string }) => o.DomainName === "origin.aws.loveiq.org"
    );
    expect(origin.CustomOriginConfig).toMatchObject({
      OriginProtocolPolicy: "https-only",
      OriginReadTimeout: 120,
    });
    expect(origin.OriginCustomHeaders).toEqual([
      {
        HeaderName: "X-Origin-Verify",
        HeaderValue: "{{resolve:ssm:/loveiq/prod/origin-verify}}",
      },
    ]);
  });

  it("reaches the app through Origin Shield in the host's region, and S3 and the PostHog relay directly", () => {
    for (const [t, appOrigin] of [
      [prod.edge, "origin.aws.loveiq.org"],
      [staging.edge, "origin.aws-staging.loveiq.org"],
    ] as const) {
      const origins = site(t).Origins as { DomainName: unknown; OriginShield?: unknown }[];
      expect(origins.find((o) => o.DomainName === appOrigin)?.OriginShield).toEqual({
        Enabled: true,
        OriginShieldRegion: "eu-central-1",
      });
      for (const o of origins.filter((o) => o.DomainName !== appOrigin))
        expect(o.OriginShield).toBeUndefined();
    }
  });

  it("never caches dynamic responses and forwards everything but Host", () => {
    const d = site(prod.edge);
    expect(d.DefaultCacheBehavior).toMatchObject({
      CachePolicyId: CACHING_DISABLED,
      OriginRequestPolicyId: ALL_VIEWER_EXCEPT_HOST,
      ViewerProtocolPolicy: "redirect-to-https",
    });
    expect(d.ViewerCertificate.MinimumProtocolVersion).toBe("TLSv1.2_2021");
  });

  it("runs the host check on every behavior", () => {
    const d = site(prod.edge);
    for (const b of [d.DefaultCacheBehavior, ...d.CacheBehaviors]) {
      expect(b.FunctionAssociations).toHaveLength(1);
    }
    expect(d.CacheBehaviors.map((b: { PathPattern: string }) => b.PathPattern)).toEqual([
      "/_next/static/*",
      "/images/*",
      "/videos/*",
      "/_next/image*",
      "/relay/static/*",
      "/relay/array/*",
      "/relay/*",
    ]);
  });

  it("caches only static media and optimized images from the app, never a page or an API", () => {
    const d = site(prod.edge);
    const cached = d.CacheBehaviors.filter(
      (b: { CachePolicyId: unknown }) => b.CachePolicyId !== CACHING_DISABLED
    );
    expect(cached.map((b: { PathPattern: string }) => b.PathPattern)).toEqual([
      "/_next/static/*",
      "/images/*",
      "/videos/*",
      "/_next/image*",
    ]);
    expect(d.DefaultCacheBehavior.CachePolicyId).toBe(CACHING_DISABLED);
    for (const b of cached) {
      expect(b.PathPattern).not.toMatch(/^\/(report|survey|api|admin|mira|checkout|s\/)/);
      expect(b.AllowedMethods).toEqual(["GET", "HEAD"]);
    }
    // The app's media still gets every viewer header: Caddy refuses a request without
    // CloudFront-Viewer-Address.
    for (const p of ["/images/*", "/videos/*", "/_next/image*"]) {
      const b = cached.find((x: { PathPattern: string }) => x.PathPattern === p);
      expect(b.OriginRequestPolicyId).toBe(ALL_VIEWER_EXCEPT_HOST);
    }
    // Optimized images vary by format: query and Accept are in the key, cookies never.
    prod.edge.hasResourceProperties("AWS::CloudFront::CachePolicy", {
      CachePolicyConfig: Match.objectLike({
        ParametersInCacheKeyAndForwardedToOrigin: Match.objectLike({
          QueryStringsConfig: { QueryStringBehavior: "all" },
          HeadersConfig: { HeaderBehavior: "whitelist", Headers: ["Accept"] },
          CookiesConfig: { CookieBehavior: "none" },
        }),
      }),
    });
  });

  it("caches no app path that proxy.ts touches (it sets the __Host-csrf cookie)", () => {
    // A cached response with a Set-Cookie would hand one visitor's CSRF cookie to everyone.
    const proxy = readFileSync(`${__dirname}/../../proxy.ts`, "utf8");
    const source = proxy.match(/source:\s*"([^"]+)"/)?.[1] ?? "";
    for (const skipped of ["_next/static", "_next/image", "images/", "videos/"]) {
      expect(source).toContain(skipped);
    }
  });

  it("sends PostHog no cookies and no Authorization header", () => {
    const d = site(prod.edge);
    const relay = d.CacheBehaviors.filter((b: { PathPattern: string }) =>
      b.PathPattern.startsWith("/relay/")
    );
    expect(relay).toHaveLength(3);
    for (const b of relay) expect(b.OriginRequestPolicyId).not.toBe(ALL_VIEWER_EXCEPT_HOST);
    prod.edge.hasResourceProperties("AWS::CloudFront::OriginRequestPolicy", {
      OriginRequestPolicyConfig: Match.objectLike({
        CookiesConfig: { CookieBehavior: "none" },
        HeadersConfig: {
          HeaderBehavior: "whitelist",
          Headers: Match.not(Match.arrayWith(["Authorization"])),
        },
      }),
    });
  });

  it("serves static files from S3 alone (Vercel is retired: no fallback origin)", () => {
    const d = site(prod.edge);
    expect(d.OriginGroups).toBeUndefined();
    expect(JSON.stringify(d.Origins)).not.toMatch(/vercel\.app/);
  });

  it("redirects every alias domain from a second distribution (prod only)", () => {
    const redirect = distributions(prod.edge).find((d) => d.Aliases.includes("loveiq.de"));
    expect(redirect.Aliases).toHaveLength(9);
    expect(redirect.Aliases).toContain("loveiq.org");
    expect(distributions(staging.edge)).toHaveLength(1);
  });

  it("blocks with WAF on prod, counting only the rules our own traffic meets; none on staging", () => {
    const [acl] = Object.values(prod.edge.findResources("AWS::WAFv2::WebACL")).map(
      (r) => r.Properties
    );
    expect(acl.Scope).toBe("CLOUDFRONT");
    const rule = (name: string) => acl.Rules.find((r: { Name: string }) => r.Name === name);
    const overrides = (name: string): { Name: string; ActionToUse: unknown }[] =>
      rule(name).Statement.ManagedRuleGroupStatement.RuleActionOverrides ?? [];
    const groups = [
      "AWSManagedRulesAmazonIpReputationList",
      "AWSManagedRulesKnownBadInputsRuleSet",
      "AWSManagedRulesCommonRuleSet",
    ];
    for (const group of groups) {
      expect(rule(group).OverrideAction).toEqual({ None: {} });
      for (const o of overrides(group)) expect(o.ActionToUse).toEqual({ Count: {} });
    }
    const countOnly = (name: string) => overrides(name).map((o) => o.Name);
    expect(countOnly("AWSManagedRulesAmazonIpReputationList")).toEqual([]);
    expect(countOnly("AWSManagedRulesKnownBadInputsRuleSet")).toEqual([
      "ReactJSRCE_BODY",
      "Log4JRCE_BODY",
      "JavaDeserializationRCE_BODY",
    ]);
    const common = countOnly("AWSManagedRulesCommonRuleSet");
    expect(common).toEqual(
      expect.arrayContaining(["SizeRestrictions_BODY", "GenericLFI_BODY", "NoUserAgent_HEADER"])
    );
    for (const blocks of [
      "UserAgent_BadBots_HEADER",
      "RestrictedExtensions_URIPATH",
      "GenericLFI_URIPATH",
    ])
      expect(common).not.toContain(blocks);
    expect(rule("RatePerIp").Action).toEqual({ Count: {} });
    // Jarvis's OAuth sign-in names a localhost callback in its query: only that page gets past the
    // EC2-metadata query rule, which counts in the group and blocks by its label everywhere else.
    expect(common).toContain("EC2MetaDataSSRF_QUERYARGUMENTS");
    const ssrf = rule("SsrfQueryExceptSignIn");
    expect(ssrf.Priority).toBeGreaterThan(rule("AWSManagedRulesCommonRuleSet").Priority);
    expect(ssrf.Action).toEqual({ Block: {} });
    expect(ssrf.Statement).toEqual({
      AndStatement: {
        Statements: [
          {
            LabelMatchStatement: {
              Scope: "LABEL",
              Key: "awswaf:managed:aws:core-rule-set:EC2MetaDataSSRF_QueryArguments",
            },
          },
          {
            NotStatement: {
              Statement: {
                ByteMatchStatement: {
                  FieldToMatch: { UriPath: {} },
                  PositionalConstraint: "EXACTLY",
                  SearchString: "/auth/v1/oauth/authorize",
                  TextTransformations: [{ Priority: 0, Type: "NONE" }],
                },
              },
            },
          },
        ],
      },
    });
    staging.edge.resourceCountIs("AWS::WAFv2::WebACL", 0);
    expect(site(prod.edge).WebACLId).toBeDefined();
  });

  it("logs only what the WAF blocks, and the React rule's matches, to Frankfurt for 30 days", () => {
    const bucket = "aws-waf-logs-loveiq-prod-111111111111";
    prod.edge.hasResourceProperties("AWS::WAFv2::LoggingConfiguration", {
      LogDestinationConfigs: [`arn:aws:s3:::${bucket}`],
      RedactedFields: Match.arrayWith([
        { UriPath: {} },
        { QueryString: {} },
        { SingleHeader: { Name: "cookie" } },
        { SingleHeader: { Name: "authorization" } },
        { SingleHeader: { Name: "x-csrf-token" } },
        { SingleHeader: { Name: "referer" } },
      ]),
      LoggingFilter: {
        DefaultBehavior: "DROP",
        Filters: [
          {
            Behavior: "KEEP",
            Requirement: "MEETS_ANY",
            Conditions: [
              { ActionCondition: { Action: "BLOCK" } },
              {
                LabelNameCondition: {
                  LabelName: "awswaf:managed:aws:known-bad-inputs:ReactJSRCE_Body",
                },
              },
            ],
          },
        ],
      },
    });
    prod.alerts.hasResourceProperties("AWS::S3::Bucket", {
      BucketName: bucket,
      LifecycleConfiguration: {
        Rules: [Match.objectLike({ ExpirationInDays: 30, Status: "Enabled" })],
      },
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
    prod.alerts.hasResourceProperties("AWS::S3::BucketPolicy", {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: "s3:PutObject",
            Principal: { Service: "delivery.logs.amazonaws.com" },
          }),
        ]),
      },
    });
    staging.edge.resourceCountIs("AWS::WAFv2::LoggingConfiguration", 0);
    staging.alerts.resourceCountIs("AWS::S3::Bucket", 0);
  });
});

describe("alerts", () => {
  const alarms = (t: Template) =>
    Object.values(t.findResources("AWS::CloudWatch::Alarm")).map((a) => a.Properties);

  it("still lets this account's alarms publish once the topic has a policy", () => {
    for (const t of [prod.alerts, staging.alerts])
      t.hasResourceProperties("AWS::SNS::TopicPolicy", {
        PolicyDocument: {
          Statement: Match.arrayWith([
            Match.objectLike({
              Action: "sns:Publish",
              Principal: { Service: "cloudwatch.amazonaws.com" },
            }),
          ]),
        },
      });
  });

  it("alarms on SES bounce and complaint rates before AWS pauses sending (prod owns the account)", () => {
    const ses = alarms(prod.alerts).filter((a) => a.Namespace === "AWS/SES");
    expect(ses.map((a) => [a.MetricName, a.Threshold, a.TreatMissingData]).sort()).toEqual([
      ["Reputation.BounceRate", 0.04, "notBreaching"],
      ["Reputation.ComplaintRate", 0.0008, "notBreaching"],
    ]);
    expect(ses.every((a) => a.ComparisonOperator === "GreaterThanOrEqualToThreshold")).toBe(true);
    expect(alarms(staging.alerts)).toEqual([]);
  });

  it("sends GuardDuty findings of medium severity and up to the alerts topic, on prod only", () => {
    prod.alerts.hasResourceProperties("AWS::Events::Rule", {
      EventPattern: {
        source: ["aws.guardduty"],
        "detail-type": ["GuardDuty Finding"],
        detail: { severity: [{ numeric: [">=", 4] }] },
      },
      Targets: [
        Match.objectLike({
          Arn: Match.anyValue(),
          RoleArn: Match.anyValue(),
          InputTransformer: Match.anyValue(),
        }),
      ],
    });
    // Its own role, not a topic grant to EventBridge at large (any account's rules could post).
    expect(JSON.stringify(prod.alerts.findResources("AWS::SNS::TopicPolicy"))).not.toContain(
      "events.amazonaws.com"
    );
    staging.alerts.resourceCountIs("AWS::Events::Rule", 0);
  });
});

describe("uptime from outside", () => {
  it("checks www's health endpoint over HTTPS from three regions, on prod only", () => {
    prod.edge.hasResourceProperties("AWS::Route53::HealthCheck", {
      HealthCheckConfig: {
        Type: "HTTPS",
        FullyQualifiedDomainName: "www.loveiq.org",
        ResourcePath: "/api/health",
        EnableSNI: true,
        Regions: Match.arrayWith(["eu-west-1"]),
      },
    });
    const regions = Object.values(prod.edge.findResources("AWS::Route53::HealthCheck"))[0]
      .Properties.HealthCheckConfig.Regions;
    expect(regions).toHaveLength(3);
    staging.edge.resourceCountIs("AWS::Route53::HealthCheck", 0);
  });

  it("alarms when the check fails for 3 minutes, and when it goes silent", () => {
    prod.edge.hasResourceProperties("AWS::CloudWatch::Alarm", {
      Namespace: "AWS/Route53",
      MetricName: "HealthCheckStatus",
      ComparisonOperator: "LessThanThreshold",
      Threshold: 1,
      EvaluationPeriods: 3,
      TreatMissingData: "breaching",
    });
  });
});

describe("ci", () => {
  it("binds each role to one workflow file on main in the stage's environment", () => {
    prod.ci.hasResourceProperties("AWS::IAM::Role", {
      RoleName: "loveiq-prod-deploy",
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Condition: {
              StringEquals: {
                "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
                "token.actions.githubusercontent.com:sub":
                  "repo:loveiqhq/loveiq:environment:aws-production:job_workflow_ref:loveiqhq/loveiq/.github/workflows/deploy.yml@refs/heads/main",
              },
            },
          }),
        ],
      },
    });
    expect(json(prod.ci)).not.toMatch(/StringLike|repo:loveiqhq\/loveiq:\*/);
  });

  it("gives GitHub no way into the CDK bootstrap roles (they reach the whole account)", () => {
    for (const t of [prod.ci, staging.ci]) {
      expect(json(t)).not.toContain("cdk-hnb659fds");
    }
    // The deploy role, plus (prod only) the backup workflow's database-tunnel role.
    staging.ci.resourceCountIs("AWS::IAM::Role", 1);
    const prodRoles = Object.values(prod.ci.findResources("AWS::IAM::Role")).map(
      (r) => r.Properties.RoleName
    );
    expect(prodRoles.sort()).toEqual(["loveiq-prod-db-backup", "loveiq-prod-deploy"]);
  });

  it("makes the account's GitHub provider in staging only, and keeps it if that stack goes", () => {
    staging.ci.hasResource("AWS::IAM::OIDCProvider", {
      DeletionPolicy: "Retain",
      UpdateReplacePolicy: "Retain",
    });
    prod.ci.resourceCountIs("AWS::IAM::OIDCProvider", 0);
    expect(json(prod.ci)).toContain(
      '"Federated":"arn:aws:iam::111111111111:oidc-provider/token.actions.githubusercontent.com"'
    );
  });
});

// Prod shares the staging account until AWS raises our account limit (3 Dec 2026).
describe("prod and staging in one account", () => {
  const shared = "222222222222";
  const all: Template[] = [templates("prod", shared), templates("staging", shared)].flatMap((s) =>
    Object.values(s)
  );
  type Resource = { Type: string; Properties?: Record<string, unknown> };
  // Names that live inside their resource, not in the account: an alarm's metric, the database
  // inside its instance, a role's inline policy.
  const inner = new Set(["MetricName", "DBName", "PolicyName"]);

  it("never gives two resources the same name", () => {
    const names = all.flatMap((t) =>
      Object.values(t.toJSON().Resources as Record<string, Resource>).flatMap(
        ({ Type, Properties = {} }) =>
          Object.entries(Properties)
            .filter(([k, v]) => typeof v === "string" && (k.endsWith("Name") || k === "Url"))
            .filter(([k]) => !inner.has(k))
            .map(([k, v]) => `${Type} ${k} ${v}`)
      )
    );
    expect(names.length).toBeGreaterThan(10);
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
  });

  it("never claims a domain twice (CloudFront aliases are unique across all of AWS)", () => {
    const aliases = all.flatMap((t) =>
      Object.values(t.findResources("AWS::CloudFront::Distribution")).flatMap(
        (d) => d.Properties.DistributionConfig.Aliases as string[]
      )
    );
    expect(aliases.length).toBeGreaterThan(10);
    expect(aliases.filter((a, i) => aliases.indexOf(a) !== i)).toEqual([]);
  });

  it("never puts a secret value in a template, and keeps CloudWatch agent writes out", () => {
    // Parameters are made by hand or script: a template would carry the value. Each host's deny of
    // the other stage's parameters is asserted in "host" above.
    for (const t of all) {
      t.resourceCountIs("AWS::SSM::Parameter", 0);
      expect(json(t)).not.toContain("CloudWatchAgentServerPolicy");
    }
  });

  it("deploy.sh sets a file's owner and mode before it replaces the old one", () => {
    // supercronic watches its crontab: a file moved in root-only for an instant logged "fatal:
    // permission denied" at every deploy (5 Dec 2026), and a cron job reading cron-auth then fails.
    const src = readFileSync(`${__dirname}/../host/deploy.sh`, "utf8");
    const start = src.indexOf("write_atomic() {");
    const fn = src.slice(start, src.indexOf("\n}\n", start) + 2);
    const dir = execFileSync("mktemp", ["-d"]).toString().trim();
    const out = execFileSync("bash", [
      "-c",
      `set -euo pipefail
chown() { echo "chown $*"; }; chmod() { echo "chmod $*"; command chmod "$@"; }
mv() { echo "mv $*"; command mv "$@"; }
${fn}
printf x | write_atomic ${dir}/crontab 65534:65534 0400
stat -f %Lp ${dir}/crontab 2>/dev/null || stat -c %a ${dir}/crontab`,
    ])
      .toString()
      .trim()
      .split("\n");
    const at = (p: string) => out.findIndex((l) => l.startsWith(p));
    expect(at("chown 65534:65534 " + dir + "/crontab.")).toBeGreaterThanOrEqual(0);
    expect(at("chmod 0400 " + dir + "/crontab.")).toBeGreaterThanOrEqual(0);
    expect(at("chown")).toBeLessThan(at("mv"));
    expect(at("chmod")).toBeLessThan(at("mv"));
    expect(out.at(-1)).toBe("400");
    // Both cron files go through it with the owner and mode, never a chown after the move.
    expect(src).toMatch(/write_atomic "\$RUN\/crontab\.d\/crontab" 65534:65534 0400/);
    expect(src).toMatch(/write_atomic "\$RUN\/cron-secrets\/cron-auth" 65534:65534 0400/);
    expect(src).not.toMatch(
      /^chown 65534:65534 "\$RUN\/(crontab\.d\/crontab|cron-secrets\/cron-auth)"/m
    );
  });

  it("the deploy command also restarts the running release and frees disk (Jarvis's auto-fix)", () => {
    const doc = Object.values(prod.host.findResources("AWS::SSM::Document")).find(
      (d) => d.Properties.Name === "LoveIQ-Deploy-prod"
    )!;
    expect(doc.Properties.Content.parameters.Action.allowedValues).toEqual([
      "deploy",
      "rollback",
      "restart",
      "prune",
    ]);
    const run = JSON.stringify(doc.Properties.Content.mainSteps[0].inputs.runCommand);
    expect(run).toContain("deploy.sh restart");
    expect(run).toContain("docker ps -q --filter health=unhealthy | xargs -r docker restart");
    expect(run).toContain("docker image prune -af --filter until=168h");
  });

  it("deploy.sh restart redeploys the running release and keeps the rollback target", () => {
    const src = readFileSync(`${__dirname}/../host/deploy.sh`, "utf8");
    const inputs = src.slice(
      src.indexOf('if [[ "${1:-}" == rollback ]]'),
      src.indexOf("case $STAGE in")
    );
    const record = src.split("\n").find((l) => l.includes('write_atomic "$STATE/previous"'));
    const dir = mkdtempSync(join(tmpdir(), "deploy-"));
    writeFileSync(join(dir, "current"), "img@sha256:aa prod abc1234\n");
    writeFileSync(join(dir, "previous"), "img@sha256:bb prod def5678\n");
    const run = (action: string) =>
      execFileSync("bash", [
        "-c",
        `set -euo pipefail; STATE=${dir}; log() { :; }; die() { exit 1; }; write_atomic() { cat > "$1"; }
set -- ${action}
${inputs}
echo "$IMAGE|$STAGE|$EXPECTED_SHA|\${RESTART:-}"
${record}`,
      ])
        .toString()
        .trim();
    expect(run("restart")).toBe("img@sha256:aa|prod|abc1234|1");
    expect(readFileSync(join(dir, "previous"), "utf8")).toBe("img@sha256:bb prod def5678\n");
    expect(run("rollback")).toBe("img@sha256:bb|prod|def5678|");
    expect(readFileSync(join(dir, "previous"), "utf8")).toBe("img@sha256:aa prod abc1234\n");
  });

  it("deploy.sh takes images only from the stage's own registry", () => {
    const src = readFileSync(`${__dirname}/../host/deploy.sh`, "utf8");
    const repoLine = src.split("\n").find((l) => l.includes("REPO=loveiq-"));
    const start = src.indexOf("[[ $IMAGE =~");
    const check = src.slice(start, src.indexOf("\n", src.indexOf("|| die", start)));
    const accepts = (stage: string, repo: string) => {
      const image = `${shared}.dkr.ecr.eu-central-1.amazonaws.com/${repo}@sha256:${"a".repeat(64)}`;
      const script = `die() { exit 1; }; ACCOUNT=${shared}; REGION=eu-central-1; IMAGE=${image}; STAGE=${stage}; ${repoLine}
${check}`;
      try {
        execFileSync("bash", ["-c", script]);
        return true;
      } catch {
        return false;
      }
    };
    const prodRepo = repositoryName(stageConfig("prod", shared));
    const stagingRepo = repositoryName(stageConfig("staging", shared));
    expect(prodRepo).not.toBe(stagingRepo);
    expect(accepts("prod", prodRepo)).toBe(true);
    expect(accepts("staging", stagingRepo)).toBe(true);
    expect(accepts("prod", stagingRepo)).toBe(false);
    expect(accepts("staging", prodRepo)).toBe(false);
  });
});

describe("backup account", () => {
  const backup = Template.fromStack(buildBackup(newApp(), "333333333333"));

  it("locks copies and deletes them within the privacy policy's 30 days", () => {
    // Each lifecycle step rounds up to midnight UTC (delete marker, then a noncurrent day), S3
    // removes from a queue (a day), and a locked copy waits for its lock.
    expect(Math.max(BACKUP_LOCK_DAYS, BACKUP_EXPIRY_DAYS + 3) + 1).toBeLessThanOrEqual(30);
    backup.hasResourceProperties("AWS::S3::Bucket", {
      ObjectLockEnabled: true,
      ObjectLockConfiguration: {
        ObjectLockEnabled: "Enabled",
        Rule: { DefaultRetention: { Mode: "COMPLIANCE", Days: BACKUP_LOCK_DAYS } },
      },
      PublicAccessBlockConfiguration: Match.objectLike({
        BlockPublicAcls: true,
        RestrictPublicBuckets: true,
      }),
    });
  });

  it("gives db-backup.yml on main PutObject and nothing else", () => {
    const policies = Object.values(backup.findResources("AWS::IAM::Policy"));
    const actions = policies.flatMap((p) =>
      p.Properties.PolicyDocument.Statement.map((s: { Action: string }) => s.Action)
    );
    expect(actions).toEqual(["s3:PutObject"]);
    expect(json(backup)).toContain(
      "repo:loveiqhq/loveiq:ref:refs/heads/main:job_workflow_ref:loveiqhq/loveiq/.github/workflows/db-backup.yml@refs/heads/main"
    );
  });
});

describe("database backup tunnel", () => {
  it("lets only db-backup.yml on main port-forward to prod's database endpoint, and nothing else", () => {
    prod.ci.hasResourceProperties("AWS::SSM::Document", {
      Name: "LoveIQ-DbTunnel-prod",
      DocumentType: "Session",
      Content: Match.objectLike({
        sessionType: "Port",
        properties: Match.objectLike({ portNumber: "5432", type: "LocalPortForwarding" }),
      }),
    });
    const roles = Object.values(prod.ci.findResources("AWS::IAM::Role")).filter(
      (r) => r.Properties.RoleName === "loveiq-prod-db-backup"
    );
    expect(roles).toHaveLength(1);
    expect(JSON.stringify(roles[0].Properties.AssumeRolePolicyDocument)).toContain(
      "job_workflow_ref:loveiqhq/loveiq/.github/workflows/db-backup.yml@refs/heads/main"
    );
    const statements = Object.values(prod.ci.findResources("AWS::IAM::Policy"))
      .filter((p) => JSON.stringify(p.Properties.Roles).includes("DbBackupRole"))
      .flatMap((p) => p.Properties.PolicyDocument.Statement);
    expect(
      statements
        .map((s) => s.Action)
        .flat()
        .sort()
    ).toEqual(
      [
        "ssm:ResumeSession",
        "ssm:StartSession",
        "ssm:TerminateSession",
        "ssmmessages:OpenDataChannel",
      ].sort()
    );
    const open = statements.find((s) => s.Action === "ssmmessages:OpenDataChannel");
    expect(open.Condition).toEqual({
      StringEquals: { "ssm:resourceTag/aws:ssmmessages:session-id": `\${aws:userid}` },
    });
    const start = statements.find((s) => s.Action === "ssm:StartSession");
    expect(JSON.stringify(start.Resource)).toContain("document/LoveIQ-DbTunnel-prod");
    expect(JSON.stringify(start.Resource)).not.toContain("AWS-StartPortForwarding");
    staging.ci.resourceCountIs("AWS::SSM::Document", 0);
  });
});

describe("company sites (moved off Vercel, 6 Dec 2026)", () => {
  // Each case was measured on the live Vercel sites before the move (scratch probe, 6 Dec 2026).
  type Out = { uri?: string; status?: number; location?: string };
  const run = (
    site: StaticSite,
    uri: string,
    host = site.domain,
    qs: Record<string, string> = {}
  ): Out => {
    const handler = new Function(`${siteRequestSource(site)}; return handler;`)() as (
      e: unknown
    ) => {
      uri?: string;
      statusCode?: number;
      headers?: Record<string, { value: string }>;
    };
    const querystring = Object.fromEntries(Object.entries(qs).map(([k, v]) => [k, { value: v }]));
    const r = handler({ request: { uri, querystring, headers: { host: { value: host } } } });
    return r.statusCode
      ? { status: r.statusCode, location: r.headers?.location?.value }
      : { uri: r.uri };
  };
  const ap = COMPANY_SITES.find((s) => s.domain === "appliedpsychometrics.org")!;
  const novu = COMPANY_SITES.find((s) => s.domain === "novutalent.com")!;

  it("serves clean URLs and 308s the .html, /index and trailing-slash forms, as Vercel did", () => {
    expect(run(ap, "/")).toEqual({ uri: "/index.html" });
    expect(run(ap, "/privacy")).toEqual({ uri: "/privacy.html" });
    expect(run(ap, "/404")).toEqual({ uri: "/404.html" });
    expect(run(ap, "/does-not-exist")).toEqual({ uri: "/does-not-exist.html" });
    expect(run(ap, "/robots.txt")).toEqual({ uri: "/robots.txt" });
    expect(run(ap, "/fonts/inter.woff2")).toEqual({ uri: "/fonts/inter.woff2" });
    expect(run(ap, "/index.html")).toEqual({ status: 308, location: "/" });
    expect(run(ap, "/index")).toEqual({ status: 308, location: "/" });
    expect(run(ap, "/privacy.html")).toEqual({ status: 308, location: "/privacy" });
    expect(run(ap, "/privacy/")).toEqual({ status: 308, location: "/privacy" });
    expect(run(ap, "/404.html")).toEqual({ status: 308, location: "/404" });
    expect(run(novu, "/imprint.html")).toEqual({ status: 308, location: "/imprint" });
  });

  it("keeps each site's vercel.json redirects, status and query string included", () => {
    expect(run(ap, "/impressum", ap.domain, { x: "1" })).toEqual({
      status: 308,
      location: "/imprint?x=1",
    });
    expect(run(ap, "/legal")).toEqual({ status: 308, location: "/imprint" });
    expect(run(ap, "/datenschutz")).toEqual({ status: 308, location: "/privacy" });
    expect(run(ap, "/privacy-policy")).toEqual({ status: 308, location: "/privacy" });
    // novutalent.com's own imprint since 13 Dec 2026 (appliedpsychometrics.org's before).
    expect(run(novu, "/imprint")).toEqual({ uri: "/imprint.html" });
    expect(run(novu, "/impressum", novu.domain, { x: "1" })).toEqual({
      status: 308,
      location: "/imprint?x=1",
    });
    expect(run(novu, "/datenschutz")).toEqual({ status: 307, location: "/privacy" });
    expect(run(novu, "/legal")).toEqual({ uri: "/legal.html" }); // no such redirect there: 404
  });

  it("never redirects to another site: leading slashes and backslashes collapse to one", () => {
    expect(run(ap, "//evil.com/")).toEqual({ status: 308, location: "/evil.com" });
    expect(run(ap, "/\\evil.com/")).toEqual({ status: 308, location: "/evil.com" });
    expect(run(ap, "///evil.com/x.html")).toEqual({ status: 308, location: "/evil.com/x" });
    expect(run(novu, "//evil.com/index")).toEqual({ uri: "/evil.com/index.html" });
  });

  it("308s www to the apex with path and query", () => {
    expect(run(ap, "/privacy", "www.appliedpsychometrics.org", { q: "1" })).toEqual({
      status: 308,
      location: "https://appliedpsychometrics.org/privacy?q=1",
    });
    expect(run(novu, "/", "www.novutalent.com")).toEqual({
      status: 308,
      location: "https://novutalent.com/",
    });
  });

  const sites = prod.sites!;
  it("gives each site its apex and www on one certificate, behind CloudFront with its headers", () => {
    for (const s of COMPANY_SITES) {
      sites.hasResourceProperties("AWS::CertificateManager::Certificate", {
        DomainName: s.domain,
        SubjectAlternativeNames: [`www.${s.domain}`],
        ValidationMethod: "DNS",
      });
      sites.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: Match.objectLike({ Aliases: [s.domain, `www.${s.domain}`] }),
      });
      sites.hasResourceProperties("AWS::CloudFront::ResponseHeadersPolicy", {
        ResponseHeadersPolicyConfig: Match.objectLike({
          SecurityHeadersConfig: Match.objectLike({
            ContentSecurityPolicy: { ContentSecurityPolicy: s.csp, Override: true },
            StrictTransportSecurity: Match.objectLike({ AccessControlMaxAgeSec: 63072000 }),
          }),
        }),
      });
    }
  });

  it("lets only each repository's main branch deploy, to its own bucket and distribution", () => {
    for (const s of COMPANY_SITES) {
      sites.hasResourceProperties("AWS::IAM::Role", {
        RoleName: `loveiq-site-deploy-${s.domain.replace(/\./g, "-")}`,
        AssumeRolePolicyDocument: Match.objectLike({
          Statement: [
            Match.objectLike({
              Condition: {
                StringEquals: {
                  "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
                  "token.actions.githubusercontent.com:sub": s.githubSubject,
                },
              },
            }),
          ],
        }),
      });
      expect(s.githubSubject).toMatch(
        /^repo:loveiqhq@250740810\/([a-z-]+)@\d+:ref:refs\/heads\/main:job_workflow_ref:loveiqhq\/\1\/\.github\/workflows\/deploy\.yml@refs\/heads\/main$/
      );
    }
    sites.resourceCountIs("AWS::IAM::OIDCProvider", 0); // the account's one, made by staging's Ci
    sites.resourcePropertiesCountIs(
      "AWS::S3::Bucket",
      { VersioningConfiguration: { Status: "Enabled" } },
      COMPANY_SITES.length
    );
  });
});

describe("the Libido Blueprint on appliedpsychometrics.org (the LoveIQ app, on the company's site)", () => {
  type Behavior = {
    PathPattern: string;
    TargetOriginId: string;
    CachePolicyId: unknown;
    OriginRequestPolicyId?: unknown;
    ResponseHeadersPolicyId?: unknown;
    AllowedMethods: string[];
    FunctionAssociations: { FunctionARN: { "Fn::GetAtt": [string, string] } }[];
  };
  const distribution = (t: Template, alias: string) =>
    Object.values(t.findResources("AWS::CloudFront::Distribution"))
      .map((d) => d.Properties.DistributionConfig)
      .find((d) => d.Aliases.includes(alias));
  const ap = distribution(prod.sites!, "appliedpsychometrics.org");
  const novu = distribution(prod.sites!, "novutalent.com");
  const app = distribution(prod.edge, "www.loveiq.org");
  const behaviors: Behavior[] = ap.CacheBehaviors ?? [];
  const originOf = (d: typeof ap, id: string) =>
    d.Origins.find((o: { Id: string }) => o.Id === id) as { DomainName: unknown };
  /** CloudFront's own matching: `*` any run of characters, `?` one, case-sensitive, first match wins. */
  const answers = (path: string) =>
    behaviors.find((b) =>
      new RegExp(
        `^${b.PathPattern.replace(/[.+^${}()|[\]\\]/g, "\\$&")
          .replace(/\*/g, ".*")
          .replace(/\?/g, ".")}$`
      ).test(path)
    );
  const APP = "origin.aws.loveiq.org";

  it("sends the app the test's pages and what they ask for", () => {
    for (const path of [
      "/libido-blueprint",
      "/libido-blueprint/report/some-token",
      "/libido-blueprint/checkout",
      "/libido-blueprint/mark.svg",
      "/api/libido-blueprint",
      "/api/libido-blueprint/follow-up",
      "/api/libido-blueprint/request",
      "/api/stripe/libido-blueprint",
      "/api/stripe/libido-blueprint/status",
      "/api/stripe/guide",
      "/api/mira/event",
      "/api/consent",
      "/api/funnel-event",
      "/api/csp-report",
      "/clarity-init.js",
      "/_next/image",
    ])
      expect([path, originOf(ap, answers(path)?.TargetOriginId ?? "")?.DomainName]).toEqual([
        path,
        APP,
      ]);
  });

  it("serves every font the app's pages can ask for", () => {
    const css = readFileSync(`${__dirname}/../../app/fonts.css`, "utf8");
    const fonts = [...css.matchAll(/url\("(\/fonts\/[^"]+)"\)/g)].map((m) => m[1]);
    expect(fonts.length).toBeGreaterThan(20);
    expect(fonts.filter((path) => !answers(path))).toEqual([]);
  });

  it("keeps the rest of the app, its admin and its crons, off this address, and the site's own files on it", () => {
    for (const path of [
      "/",
      "/libido-test",
      "/libido-test/methodology",
      "/privacy",
      "/fonts/Lora-Variable.woff2",
      "/fonts/Manrope-Variable.woff2",
      "/survey",
      "/report/some-token",
      "/admin",
      "/api/admin/login",
      "/api/cron/nurture-sequence",
      "/api/mcp",
      "/api/survey",
      "/api/stripe/webhook",
      "/api/health",
    ])
      expect([path, answers(path)?.PathPattern]).toEqual([path, undefined]);
    expect(novu.CacheBehaviors).toBeUndefined();
  });

  it("treats every one of those paths as www.loveiq.org does: same origin, same cache, same cookies", () => {
    const own = (d: typeof ap, b: Behavior) => {
      const { Id: _id, ...origin } = originOf(d, b.TargetOriginId) as Record<string, unknown>;
      return {
        origin: JSON.stringify(origin).replace(/"Fn::GetAtt":\["[^"]+/g, '"Fn::GetAtt":["x'),
        methods: b.AllowedMethods,
        caches: b.CachePolicyId === CACHING_DISABLED ? "never" : "yes",
        viewer: b.OriginRequestPolicyId === ALL_VIEWER_EXCEPT_HOST,
      };
    };
    const twins: [string, string | null][] = [
      ["/libido-blueprint", null],
      ["/api/libido-blueprint", null],
      ["/fonts/lora-x.woff2", null],
      ["/_next/static/chunks/a.js", "/_next/static/*"],
      ["/_next/image", "/_next/image*"],
      ["/relay/static/array.js", "/relay/static/*"],
      ["/relay/array/phc/config.js", "/relay/array/*"],
      ["/relay/i/v0/e/", "/relay/*"],
    ];
    for (const [path, pattern] of twins) {
      const mine = answers(path);
      const theirs = pattern
        ? app.CacheBehaviors.find((b: Behavior) => b.PathPattern === pattern)
        : app.DefaultCacheBehavior;
      expect(mine, path).toBeDefined();
      expect(own(ap, mine!), path).toEqual(own(app, theirs));
      // The app answers with its own headers: the site's Content-Security-Policy would break it.
      expect(mine!.ResponseHeadersPolicyId, path).toBeUndefined();
    }
  });

  it("lets a refusal of the app through: only a missing page becomes the site's 404 page", () => {
    const codes = (d: typeof ap) =>
      d.CustomErrorResponses.map((r: { ErrorCode: number }) => r.ErrorCode);
    expect(codes(ap)).toEqual([404]);
    expect(codes(novu)).toEqual([404, 403]);
  });

  it("stands behind the app's own firewall, so this address is no way around it", () => {
    expect(ap.WebACLId).toBeDefined();
    expect(JSON.stringify(ap.WebACLId)).toMatch(/Waf/);
    expect(novu.WebACLId).toBeUndefined();
  });

  it("names the viewer's host to the app, and sends www to the apex with path and query", () => {
    const ids = new Set(behaviors.map((b) => JSON.stringify(b.FunctionAssociations)));
    expect(ids.size).toBe(1);
    const id = behaviors[0].FunctionAssociations[0].FunctionARN["Fn::GetAtt"][0];
    expect(prod.sites!.toJSON().Resources[id].Properties.FunctionCode).toBe(
      viewerRequestSource({
        canonical: "appliedpsychometrics.org",
        serve: ["appliedpsychometrics.org"],
        redirect: ["www.appliedpsychometrics.org"],
      })
    );
  });

  // The feature arrives with its own pull request; from then on a new route it calls must be here.
  const feature = `${__dirname}/../../features/libido-blueprint`;
  it.skipIf(!existsSync(feature))("serves every API route the test's own code calls", () => {
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((f) =>
        f.isDirectory()
          ? files(`${dir}/${f.name}`)
          : /\.tsx?$/.test(f.name)
            ? [`${dir}/${f.name}`]
            : []
      );
    const called = [`${feature}/ui`, `${feature}/logic`]
      .flatMap(files)
      .flatMap((f) => [...readFileSync(f, "utf8").matchAll(/["'`](\/api\/[a-z0-9/-]+)/g)])
      .map((m) => m[1]);
    expect(called.length).toBeGreaterThan(3);
    expect(called.filter((path) => !answers(path))).toEqual([]);
  });
});

describe("the staging copy of appliedpsychometrics.org", () => {
  const only = (t: Template, type: string) => {
    const all = Object.values(t.findResources(type));
    expect(all).toHaveLength(1);
    return all[0].Properties;
  };
  const live = COMPANY_SITES.find((s) => s.domain === "appliedpsychometrics.org")!;
  const copy = staging.sites;
  const { DistributionConfig: config } = only(copy, "AWS::CloudFront::Distribution");
  const { DistributionConfig: liveConfig } = Object.values(
    prod.sites.findResources("AWS::CloudFront::Distribution")
  ).find((d) => d.Properties.DistributionConfig.Aliases.includes(live.domain))!.Properties;

  it("answers on its one name, from staging's app and never prod's", () => {
    expect(companySites("prod")).toBe(COMPANY_SITES);
    expect(config.Aliases).toEqual(["staging.appliedpsychometrics.org"]);
    const certificate = only(copy, "AWS::CertificateManager::Certificate");
    expect(certificate.DomainName).toBe("staging.appliedpsychometrics.org");
    expect(certificate.SubjectAlternativeNames).toBeUndefined();
    expect(json(copy)).toContain("origin.aws-staging.loveiq.org");
    expect(json(copy)).not.toContain("origin.aws.loveiq.org");
    expect(json(copy)).not.toMatch(/www\.(staging\.)?appliedpsychometrics/);
  });

  it("serves what the live site serves, plus the password page staging's app stands behind", () => {
    const paths = (c: typeof config) =>
      c.CacheBehaviors.map((b: { PathPattern: string }) => b.PathPattern);
    const added = paths(config).filter((p: string) => !paths(liveConfig).includes(p));
    expect(added).toEqual(["/login", "/api/staging-login", "/images/loveiq-mark.svg"]);
    expect(paths(liveConfig).filter((p: string) => !paths(config).includes(p))).toEqual([]);
    const headers = only(copy, "AWS::CloudFront::ResponseHeadersPolicy");
    expect(
      headers.ResponseHeadersPolicyConfig.SecurityHeadersConfig.ContentSecurityPolicy
        .ContentSecurityPolicy
    ).toBe(live.csp);
  });

  it("asks search engines to stay away, which the live sites must never do", () => {
    const noindex = { Header: "X-Robots-Tag", Value: "noindex", Override: true };
    const { ResponseHeadersPolicyConfig: headers } = only(
      copy,
      "AWS::CloudFront::ResponseHeadersPolicy"
    );
    expect(headers.CustomHeadersConfig.Items).toContainEqual(noindex);
    expect(json(prod.sites)).not.toContain("X-Robots-Tag");
  });

  it("takes its files from the website repository's staging branch alone, into its own bucket", () => {
    const role = only(copy, "AWS::IAM::Role");
    expect(role.RoleName).toBe("loveiq-site-deploy-staging-appliedpsychometrics-org");
    expect(role.AssumeRolePolicyDocument.Statement[0].Condition.StringEquals).toEqual({
      "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
      "token.actions.githubusercontent.com:sub":
        "repo:loveiqhq@250740810/appliedpsychometrics-website@1396336448:ref:refs/heads/staging:job_workflow_ref:loveiqhq/appliedpsychometrics-website/.github/workflows/deploy.yml@refs/heads/staging",
    });
    expect(only(copy, "AWS::S3::Bucket").BucketName).toBe(
      "loveiq-site-staging-appliedpsychometrics-org-222222222222"
    );
  });
});
