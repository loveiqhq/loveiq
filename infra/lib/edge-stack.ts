import { CfnOutput, Duration, Stack, StackProps, Tags } from "aws-cdk-lib";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cwActions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as route53 from "aws-cdk-lib/aws-route53";
import * as sns from "aws-cdk-lib/aws-sns";
import * as wafv2 from "aws-cdk-lib/aws-wafv2";
import { Construct } from "constructs";

import { appBehaviors } from "./app-behaviors";
import { StageConfig, wafLogBucket } from "./config";
import { viewerRequestSource } from "./edge-function";

/**
 * Everything CloudFront needs, in us-east-1 (ACM certificates and CLOUDFRONT-scope WAF must
 * live there). Pay-as-you-go pricing: the flat-rate plans forbid custom WAF rules, used here.
 *
 * Certificates use DNS validation without a hosted zone: the zones stay at united-domains, so
 * the first deploy waits until the validation CNAMEs (shown in the ACM console) are added there.
 */
export class EdgeStack extends Stack {
  readonly site: cloudfront.Distribution;
  /** The firewall (prod): appliedpsychometrics.org serves part of the app and stands behind it too. */
  readonly webAclArn?: string;

  constructor(scope: Construct, id: string, cfg: StageConfig, props?: StackProps) {
    super(scope, id, props);
    const [canonical] = cfg.siteDomains;

    const waf = cfg.waf === "off" ? undefined : webAcl(this, cfg);
    this.webAclArn = waf?.attrArn;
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

    const fn = new cloudfront.Function(this, "ViewerRequest", {
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      comment: `loveiq ${cfg.stage}: host allow-list, X-Forwarded-Host, /relay prefix`,
      code: cloudfront.FunctionCode.fromInline(
        viewerRequestSource({ canonical, serve: cfg.siteDomains, redirect: [] })
      ),
    });
    const app = appBehaviors(this, cfg, fn);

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
      defaultBehavior: app.dynamic,
      additionalBehaviors: {
        ...app.nextStatic,
        "/images/*": app.media,
        "/videos/*": app.media,
        ...app.nextImage,
        ...app.relay,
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
      new cloudwatch.Metric({
        namespace: "AWS/Route53",
        metricName: "HealthCheckStatus",
        statistic: "Minimum",
        period: Duration.minutes(1),
        dimensionsMap: { HealthCheckId: health.attrHealthCheckId },
      })
        .createAlarm(this, "SiteDown", {
          threshold: 1,
          comparisonOperator: cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD,
          evaluationPeriods: 3,
          datapointsToAlarm: 3,
          treatMissingData: cloudwatch.TreatMissingData.BREACHING,
          alarmDescription: `loveiq ${cfg.stage}: https://${canonical}/api/health failing from outside for 3 min`,
        })
        .addAlarmAction(new cwActions.SnsAction(topic));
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
