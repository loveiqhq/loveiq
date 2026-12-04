import { CfnOutput, Duration, SecretValue, Stack, StackProps, Tags } from "aws-cdk-lib";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cwActions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as sns from "aws-cdk-lib/aws-sns";
import * as wafv2 from "aws-cdk-lib/aws-wafv2";
import { Construct } from "constructs";

import { StageConfig, originVerifySecretName, staticBucketName } from "./config";
import { viewerRequestSource } from "./edge-function";

const POSTHOG_API = "eu.i.posthog.com";
const POSTHOG_ASSETS = "eu-assets.i.posthog.com";

/**
 * Everything CloudFront needs, in us-east-1 (ACM certificates and CLOUDFRONT-scope WAF must
 * live there). Pay-as-you-go pricing: the flat-rate plans forbid custom WAF rules and origin
 * failover, both used here.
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

    // Caddy refuses requests without this header, so the host can't be reached around
    // CloudFront. The secret lives in eu-central-1 with a replica here (HostStack); the
    // template holds only a dynamic reference, never the value.
    const originVerify = SecretValue.secretsManager(originVerifySecretName(cfg)).unsafeUnwrap();
    const app = new origins.HttpOrigin(cfg.originDomain, {
      protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
      originSslProtocols: [cloudfront.OriginSslPolicy.TLS_V1_2],
      // Mira chat can take 75 s. Above 60 s needs the "response timeout per origin" quota raised.
      readTimeout: Duration.seconds(120),
      keepaliveTimeout: Duration.seconds(60),
      customHeaders: { "X-Origin-Verify": originVerify },
    });

    const bucket = s3.Bucket.fromBucketAttributes(this, "StaticBucket", {
      bucketName: staticBucketName(cfg),
      region: cfg.region,
      account: cfg.account,
    });
    // The bucket policy (HostStack) admits CloudFront from this account only.
    const s3Static = origins.S3BucketOrigin.withOriginAccessControl(bucket);
    const staticOrigin = cfg.vercelFallbackDomain
      ? new origins.OriginGroup({
          primaryOrigin: s3Static,
          // Pages opened before the switch ask for chunks of the build Vercel served.
          fallbackOrigin: new origins.HttpOrigin(cfg.vercelFallbackDomain, {
            protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
          }),
          fallbackStatusCodes: [403, 404, 500, 502, 503, 504],
        })
      : s3Static;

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

    new CfnOutput(this, "SiteDomainName", { value: this.site.distributionDomainName });
    new CfnOutput(this, "SiteDistributionId", { value: this.site.distributionId });
    Tags.of(this).add("stage", cfg.stage);
  }
}

/**
 * AWS managed rules. "count" first (a week), then "block". No logging: CloudFront-scope WAF logs
 * can only go to us-east-1 and hold viewer IPs, and data stays in the EU; per-rule CloudWatch
 * metrics and sampled requests are enough to decide. SizeRestrictions_BODY (8 KB) always only
 * counts: session replay, Mira chat, MCP and webhooks post larger bodies, and the app has its own
 * limits.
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
      managed("AWSManagedRulesKnownBadInputsRuleSet", 1),
      managed("AWSManagedRulesCommonRuleSet", 2, ["SizeRestrictions_BODY"]),
      {
        // Flood guard per viewer IP (the app rate-limits per route on top). 3,000 requests in
        // 5 minutes is 10 a second, sustained: far above a person, even behind a shared NAT.
        name: "RatePerIp",
        priority: 3,
        statement: {
          rateBasedStatement: { limit: 3000, evaluationWindowSec: 300, aggregateKeyType: "IP" },
        },
        action: cfg.waf === "block" ? { block: {} } : { count: {} },
        visibilityConfig: {
          cloudWatchMetricsEnabled: true,
          sampledRequestsEnabled: true,
          metricName: "RatePerIp",
        },
      },
    ],
  });
}
