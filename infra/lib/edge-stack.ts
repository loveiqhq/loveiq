import { readFileSync } from "node:fs";
import * as path from "node:path";
import { CfnOutput, Duration, RemovalPolicy, Stack, StackProps, Tags } from "aws-cdk-lib";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cwActions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import * as route53 from "aws-cdk-lib/aws-route53";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as sns from "aws-cdk-lib/aws-sns";
import * as wafv2 from "aws-cdk-lib/aws-wafv2";
import { Construct } from "constructs";

import { StageConfig, originVerifyParameterName, staticBucketName, wafLogBucket } from "./config";
import { viewerRequestSource } from "./edge-function";

const POSTHOG_API = "eu.i.posthog.com";
const POSTHOG_ASSETS = "eu-assets.i.posthog.com";

/**
 * Everything CloudFront needs, in us-east-1 (ACM certificates and CLOUDFRONT-scope WAF must
 * live there). Pay-as-you-go pricing: the flat-rate plans forbid custom WAF rules, used here.
 *
 * Certificates use DNS validation without a hosted zone: the zones stay at united-domains, so
 * the first deploy waits until the validation CNAMEs (shown in the ACM console) are added there.
 */
export class EdgeStack extends Stack {
  readonly site: cloudfront.Distribution;

  constructor(scope: Construct, id: string, cfg: StageConfig, props?: StackProps) {
    super(scope, id, props);
    const [canonical] = cfg.siteDomains;

    const waf = cfg.waf === "off" ? undefined : webAcl(this, cfg);
    if (waf) {
      // What the firewall blocks, and what the React rule meets while it only counts, go to the
      // Frankfurt bucket (alerts-stack.ts) for 30 days. Blanked: cookies, sign-ins, the CSRF
      // token, and the page, its query and the referring page, which can carry a report link's
      // token (/report/rpt_...) or an unsubscribe token; the rule's label says why it was blocked.
      // Everything else is dropped.
      new wafv2.CfnLoggingConfiguration(this, "WafLogging", {
        resourceArn: waf.attrArn,
        logDestinationConfigs: [`arn:aws:s3:::${wafLogBucket(cfg)}`],
        redactedFields: [
          { uriPath: {} },
          { queryString: {} },
          ...["cookie", "authorization", "x-csrf-token", "referer"].map((name) => ({
            singleHeader: { Name: name },
          })),
        ],
        loggingFilter: {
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
    }

    // Caddy refuses requests without this header, so the host can't be reached around
    // CloudFront. The value is a String parameter in this region (a CloudFront header can't take a
    // SecureString); the template holds only a dynamic reference, never the value.
    const originVerify = `{{resolve:ssm:${originVerifyParameterName(cfg)}}}`;
    const app = new origins.HttpOrigin(cfg.originDomain, {
      protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
      originSslProtocols: [cloudfront.OriginSslPolicy.TLS_V1_2],
      // Mira chat can take 75 s. Above 60 s needs the "response timeout per origin" quota raised.
      readTimeout: Duration.seconds(120),
      keepaliveTimeout: Duration.seconds(60),
      // At our traffic, an edge far from the host (the US) usually has no open connection to it,
      // and opening one costs two or three transatlantic round trips (+170-340 ms, measured Dec
      // 2026). Origin Shield sends every edge through one layer next to the host, which keeps its
      // own connections busy. It covers every behavior on this origin: pages, API and media.
      // To turn it off, set originShieldEnabled: false and deploy. Deleting this line is not
      // enough: see originShieldEnabled in the CDK docs.
      originShieldRegion: cfg.region,
      customHeaders: { "X-Origin-Verify": originVerify },
    });

    const bucket = s3.Bucket.fromBucketAttributes(this, "StaticBucket", {
      bucketName: staticBucketName(cfg),
      region: cfg.region,
      account: cfg.account,
    });
    // The bucket policy (HostStack) admits CloudFront from this account only.
    const s3Static = origins.S3BucketOrigin.withOriginAccessControl(bucket);
    const staticOrigin = s3Static;

    const fn = new cloudfront.Function(this, "ViewerRequest", {
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      comment: `loveiq ${cfg.stage}: host allow-list, X-Forwarded-Host, /relay prefix`,
      code: cloudfront.FunctionCode.fromInline(
        viewerRequestSource({ canonical, serve: cfg.siteDomains, redirect: [] })
      ),
    });
    const functionAssociations = [
      { function: fn, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST },
    ];

    // Dynamic: never cached, every viewer header but Host forwarded (Host = origin name for TLS).
    const dynamic = {
      allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
      cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
      originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
      viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      functionAssociations,
    };
    // Static media from the app (public/images, public/videos): cached at the edge, for as long as the
    // app's own Cache-Control says (next.config.js: a year, immutable). proxy.ts skips these paths, so
    // their responses carry no Set-Cookie (a cached __Host-csrf would reach every visitor); a test keeps
    // that true. Every viewer header still goes to the origin: Caddy refuses a request without
    // CloudFront-Viewer-Address, and the cache key stays the path alone.
    const media = {
      allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
      cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
      originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
      viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      functionAssociations,
    };
    // Next's image optimizer: the answer depends on the query (url, w, q) and on Accept (avif, webp
    // or the original), so both are in the key. Its Cache-Control (4 h, must-revalidate) sets the age.
    const optimizedImages = new cloudfront.CachePolicy(this, "OptimizedImages", {
      comment: "/_next/image: query and Accept in the key, origin Cache-Control decides how long",
      queryStringBehavior: cloudfront.CacheQueryStringBehavior.all(),
      headerBehavior: cloudfront.CacheHeaderBehavior.allowList("Accept"),
      cookieBehavior: cloudfront.CacheCookieBehavior.none(),
      minTtl: Duration.seconds(0),
      defaultTtl: Duration.hours(4),
      maxTtl: Duration.days(365),
      enableAcceptEncodingGzip: true,
      enableAcceptEncodingBrotli: true,
    });
    // PostHog proxy (same three routes as next.config.js rewrites). Not cached here, as today.
    // PostHog gets the query (compression, version) and body, never our cookies or
    // Authorization: they'd hand a third party admin and staging sessions. CloudFront adds
    // the viewer IP in X-Forwarded-For itself, which is what PostHog's geo-IP reads.
    const posthogRequests = new cloudfront.OriginRequestPolicy(this, "PostHogRequests", {
      comment: "PostHog relay: query and content headers only, no cookies",
      cookieBehavior: cloudfront.OriginRequestCookieBehavior.none(),
      queryStringBehavior: cloudfront.OriginRequestQueryStringBehavior.all(),
      headerBehavior: cloudfront.OriginRequestHeaderBehavior.allowList(
        // posthog-js signals gzip with ?compression=, not Content-Encoding.
        "Content-Type",
        "Origin",
        "User-Agent"
      ),
    });
    const posthog = (host: string): cloudfront.BehaviorOptions => ({
      ...dynamic,
      originRequestPolicy: posthogRequests,
      origin: new origins.HttpOrigin(host, {
        protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
      }),
    });

    this.site = new cloudfront.Distribution(this, "Site", {
      comment: `loveiq ${cfg.stage}`,
      domainNames: [...cfg.siteDomains],
      certificate: new acm.Certificate(this, "SiteCert", {
        domainName: canonical,
        subjectAlternativeNames: cfg.siteDomains.slice(1),
        validation: acm.CertificateValidation.fromDns(),
      }),
      minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      priceClass: cloudfront.PriceClass.PRICE_CLASS_ALL,
      enableIpv6: true,
      webAclId: waf?.attrArn,
      defaultBehavior: { origin: app, ...dynamic },
      additionalBehaviors: {
        "/_next/static/*": {
          origin: staticOrigin,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
          cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          functionAssociations,
        },
        "/images/*": { origin: app, ...media },
        "/videos/*": { origin: app, ...media },
        "/_next/image*": { origin: app, ...media, cachePolicy: optimizedImages },
        "/relay/static/*": posthog(POSTHOG_ASSETS),
        "/relay/array/*": posthog(POSTHOG_ASSETS),
        "/relay/*": posthog(POSTHOG_API),
      },
    });

    if (cfg.redirectDomains.length > 0) {
      const redirectFn = new cloudfront.Function(this, "RedirectRequest", {
        runtime: cloudfront.FunctionRuntime.JS_2_0,
        comment: `loveiq ${cfg.stage}: alias domains 308 to ${canonical}`,
        code: cloudfront.FunctionCode.fromInline(
          viewerRequestSource({ canonical, serve: [], redirect: cfg.redirectDomains })
        ),
      });
      const [first, ...rest] = cfg.redirectDomains;
      const redirects = new cloudfront.Distribution(this, "Redirects", {
        comment: `loveiq ${cfg.stage} alias redirects`,
        domainNames: [...cfg.redirectDomains],
        certificate: new acm.Certificate(this, "RedirectCert", {
          domainName: first,
          subjectAlternativeNames: rest,
          validation: acm.CertificateValidation.fromDns(),
        }),
        minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
        httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
        enableIpv6: true,
        // Never contacted: the function answers every request with a 308.
        defaultBehavior: {
          origin: new origins.HttpOrigin(canonical),
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.ALLOW_ALL,
          functionAssociations: [
            { function: redirectFn, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST },
          ],
        },
      });
      new CfnOutput(this, "RedirectsDomainName", { value: redirects.distributionDomainName });
    }

    // 5xx at the edge = origin down or failing. Quiet at night: needs 50+ requests per 5 min.
    const topic = new sns.Topic(this, "EdgeAlerts", {
      topicName: `loveiq-${cfg.stage}-edge-alerts`,
    });
    const metric = (metricName: string, statistic: string) =>
      new cloudwatch.Metric({
        namespace: "AWS/CloudFront",
        metricName,
        statistic,
        period: Duration.minutes(5),
        dimensionsMap: { DistributionId: this.site.distributionId, Region: "Global" },
      });
    new cloudwatch.MathExpression({
      expression: "IF(req >= 50, err, 0)",
      usingMetrics: { req: metric("Requests", "Sum"), err: metric("5xxErrorRate", "Average") },
      period: Duration.minutes(5),
      label: "5xx % when busy",
    })
      .createAlarm(this, "Edge5xx", {
        threshold: 5,
        evaluationPeriods: 3,
        datapointsToAlarm: 2,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        alarmDescription: `loveiq ${cfg.stage}: over 5% of requests got a 5xx at CloudFront`,
      })
      .addAlarmAction(new cwActions.SnsAction(topic));

    // Seen from outside our machines: Route 53 calls /api/health (app and database) from three
    // regions every 30 s. Catches what the other alarms miss: a full outage at night with no
    // traffic, and DNS, certificate, WAF or CloudFront mistakes. Staging sits behind its gate.
    if (cfg.stage === "prod") {
      const health = new route53.CfnHealthCheck(this, "SiteHealth", {
        healthCheckConfig: {
          type: "HTTPS",
          fullyQualifiedDomainName: canonical,
          resourcePath: "/api/health",
          port: 443,
          enableSni: true,
          requestInterval: 30,
          failureThreshold: 3,
          regions: ["eu-west-1", "us-east-1", "ap-southeast-1"],
        },
        healthCheckTags: [{ key: "Name", value: `loveiq-${cfg.stage}-site` }],
      });
      const siteDown = new cloudwatch.Metric({
        namespace: "AWS/Route53",
        metricName: "HealthCheckStatus",
        statistic: "Minimum",
        period: Duration.minutes(1),
        dimensionsMap: { HealthCheckId: health.attrHealthCheckId },
      }).createAlarm(this, "SiteDown", {
        threshold: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD,
        evaluationPeriods: 3,
        datapointsToAlarm: 3,
        treatMissingData: cloudwatch.TreatMissingData.BREACHING,
        alarmDescription: `loveiq ${cfg.stage}: https://${canonical}/api/health failing from outside for 3 min`,
      });
      siteDown.addAlarmAction(new cwActions.SnsAction(topic));

      // And it rings the on-call phone (docs/runbooks/PHONE_ALARM.md). The key is the app's own
      // setting in Frankfurt, so it is kept in one place; without it the function fails and the
      // email above still goes out.
      const key = { region: "eu-central-1", name: `/loveiq/${cfg.stage}/app/BARK_KEY` };
      const ring = new lambda.Function(this, "RingPhone", {
        functionName: `loveiq-${cfg.stage}-ring-phone`,
        description: "Rings the on-call phone while the site is down",
        runtime: lambda.Runtime.NODEJS_24_X,
        handler: "index.handler",
        code: lambda.Code.fromInline(
          readFileSync(path.join(__dirname, "..", "lambda", "ring-phone.cjs"), "utf8")
        ),
        memorySize: 128,
        timeout: Duration.minutes(12),
        retryAttempts: 0,
        environment: { KEY_PARAMETER: key.name, KEY_REGION: key.region },
        logGroup: new logs.LogGroup(this, "RingPhoneLogs", {
          retention: logs.RetentionDays.ONE_MONTH,
          removalPolicy: RemovalPolicy.DESTROY,
        }),
      });
      ring.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ["ssm:GetParameter"],
          resources: [`arn:aws:ssm:${key.region}:${this.account}:parameter${key.name}`],
        })
      );
      ring.addToRolePolicy(
        new iam.PolicyStatement({ actions: ["cloudwatch:DescribeAlarms"], resources: ["*"] })
      );
      siteDown.addAlarmAction(new cwActions.LambdaAction(ring));
    }

    new CfnOutput(this, "SiteDomainName", { value: this.site.distributionDomainName });
    new CfnOutput(this, "SiteDistributionId", { value: this.site.distributionId });
    Tags.of(this).add("stage", cfg.stage);
  }
}

/**
 * AWS managed rules. Prod counted for a week (3-15 Dec 2026) and blocks since 15 Dec. In "block",
 * every rule of the three groups blocks, a rule AWS adds later too, except the ones our own traffic
 * meets or could meet: they only count. Those read the body, cookies or sizes, or want a user agent:
 * session replay, Mira chat, MCP, the brain's uploads (they met GenericLFI_BODY on 11 Dec) and the
 * webhooks post large or free-text bodies, and the app has its own limits. The EC2-metadata query
 * rule counts too but still blocks, by its label, on every path except Jarvis's OAuth sign-in page
 * (SsrfQueryExceptSignIn). No logging:
 * CloudFront-scope WAF logs can only go to us-east-1 and hold viewer IPs, and data stays in the EU;
 * per-rule CloudWatch metrics and sampled requests show what each rule meets. Since 15 Dec the
 * blocked requests (and the React rule's matches) are logged to S3 in Frankfurt instead: WAF can
 * deliver to an S3 bucket in another Region, unlike its CloudWatch Logs and Firehose destinations.
 */
function webAcl(scope: Construct, cfg: StageConfig): wafv2.CfnWebACL {
  const managed = (
    name: string,
    priority: number,
    countOnly: string[] = []
  ): wafv2.CfnWebACL.RuleProperty => ({
    name,
    priority,
    statement: {
      managedRuleGroupStatement: {
        vendorName: "AWS",
        name,
        ruleActionOverrides: countOnly.length
          ? countOnly.map((rule) => ({ name: rule, actionToUse: { count: {} } }))
          : undefined,
      },
    },
    overrideAction: cfg.waf === "block" ? { none: {} } : { count: {} },
    visibilityConfig: {
      cloudWatchMetricsEnabled: true,
      sampledRequestsEnabled: true,
      metricName: name,
    },
  });
  return new wafv2.CfnWebACL(scope, "Waf", {
    scope: "CLOUDFRONT",
    defaultAction: { allow: {} },
    visibilityConfig: {
      cloudWatchMetricsEnabled: true,
      sampledRequestsEnabled: true,
      metricName: `loveiq-${cfg.stage}-waf`,
    },
    rules: [
      managed("AWSManagedRulesAmazonIpReputationList", 0),
      managed("AWSManagedRulesKnownBadInputsRuleSet", 1, [
        "ReactJSRCE_BODY",
        "Log4JRCE_BODY",
        "JavaDeserializationRCE_BODY",
      ]),
      managed("AWSManagedRulesCommonRuleSet", 2, [
        "SizeRestrictions_BODY",
        "SizeRestrictions_QUERYSTRING",
        "SizeRestrictions_URIPATH",
        "SizeRestrictions_Cookie_HEADER",
        "NoUserAgent_HEADER",
        "GenericLFI_BODY",
        "GenericRFI_BODY",
        "CrossSiteScripting_BODY",
        "CrossSiteScripting_COOKIE",
        "EC2MetaDataSSRF_BODY",
        "EC2MetaDataSSRF_COOKIE",
        "EC2MetaDataSSRF_QUERYARGUMENTS", // blocks by its label below, except on the sign-in page
      ]),
      {
        // Flood guard per viewer IP (the app rate-limits per route on top). 3,000 requests in
        // 5 minutes is 10 a second, sustained: far above a person, even behind a shared NAT. It
        // only counts, in "block" too: our own checks of AP-Analytics passed it from one address
        // (70,490 and 108,139 requests on 12 and 13 Dec 2026).
        name: "RatePerIp",
        priority: 3,
        statement: {
          rateBasedStatement: { limit: 3000, evaluationWindowSec: 300, aggregateKeyType: "IP" },
        },
        action: { count: {} },
        visibilityConfig: {
          cloudWatchMetricsEnabled: true,
          sampledRequestsEnabled: true,
          metricName: "RatePerIp",
        },
      },
      {
        // Claude Code signs in to Jarvis (/api/mcp) with OAuth, and the callback it names in the
        // sign-in page's query is http://localhost:<port>/callback. CRS took "localhost" there for a
        // grab at EC2's metadata service and blocked every such sign-in from 15 Dec 2026. Auth only
        // sends the browser to a callback the client registered and fetches nothing itself, so the
        // rule counts in the group and this blocks its matches on every other path. On the sign-in
        // page it checks no query argument at all, not only the callback.
        name: "SsrfQueryExceptSignIn",
        priority: 4,
        statement: {
          andStatement: {
            statements: [
              {
                labelMatchStatement: {
                  scope: "LABEL",
                  key: "awswaf:managed:aws:core-rule-set:EC2MetaDataSSRF_QueryArguments",
                },
              },
              {
                notStatement: {
                  statement: {
                    byteMatchStatement: {
                      fieldToMatch: { uriPath: {} },
                      positionalConstraint: "EXACTLY",
                      searchString: "/auth/v1/oauth/authorize",
                      textTransformations: [{ priority: 0, type: "NONE" }],
                    },
                  },
                },
              },
            ],
          },
        },
        action: cfg.waf === "block" ? { block: {} } : { count: {} },
        visibilityConfig: {
          cloudWatchMetricsEnabled: true,
          sampledRequestsEnabled: true,
          metricName: "SsrfQueryExceptSignIn",
        },
      },
    ],
  });
}
