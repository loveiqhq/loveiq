import { Duration } from "aws-cdk-lib";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as s3 from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";

import { StageConfig, originVerifyParameterName, staticBucketName } from "./config";

const POSTHOG_API = "eu.i.posthog.com";
const POSTHOG_ASSETS = "eu-assets.i.posthog.com";

/**
 * How CloudFront reaches the Next.js app, one behavior per kind of path. Two distributions use it:
 * the app's own (edge-stack.ts) and appliedpsychometrics.org, which serves the Libido Blueprint
 * (sites-stack.ts). `viewerRequest` is that distribution's host check (edge-function.ts).
 */
export function appBehaviors(
  scope: Construct,
  cfg: StageConfig,
  viewerRequest: cloudfront.Function
) {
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

  // The bucket policy (HostStack) admits CloudFront from this account only.
  const staticOrigin = origins.S3BucketOrigin.withOriginAccessControl(
    s3.Bucket.fromBucketAttributes(scope, "StaticBucket", {
      bucketName: staticBucketName(cfg),
      region: cfg.region,
      account: cfg.account,
    })
  );

  const viewer = {
    viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
    functionAssociations: [
      { function: viewerRequest, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST },
    ],
  };
  // Dynamic: never cached, every viewer header but Host forwarded (Host = origin name for TLS).
  const dynamic: cloudfront.BehaviorOptions = {
    origin: app,
    allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
    cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
    originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
    ...viewer,
  };
  // Static media from the app (public/images, public/videos): cached at the edge, for as long as the
  // app's own Cache-Control says (next.config.js: a year, immutable). proxy.ts skips these paths, so
  // their responses carry no Set-Cookie (a cached __Host-csrf would reach every visitor); a test keeps
  // that true. Every viewer header still goes to the origin: Caddy refuses a request without
  // CloudFront-Viewer-Address, and the cache key stays the path alone.
  const media: cloudfront.BehaviorOptions = {
    origin: app,
    allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
    cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
    originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
    ...viewer,
  };
  // Next's image optimizer: the answer depends on the query (url, w, q) and on Accept (avif, webp
  // or the original), so both are in the key. Its Cache-Control (4 h, must-revalidate) sets the age.
  const optimizedImages = new cloudfront.CachePolicy(scope, "OptimizedImages", {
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
  const posthogRequests = new cloudfront.OriginRequestPolicy(scope, "PostHogRequests", {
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

  return {
    dynamic,
    media,
    nextStatic: {
      "/_next/static/*": {
        origin: staticOrigin,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        ...viewer,
      },
    },
    nextImage: { "/_next/image*": { ...media, cachePolicy: optimizedImages } },
    relay: {
      "/relay/static/*": posthog(POSTHOG_ASSETS),
      "/relay/array/*": posthog(POSTHOG_ASSETS),
      "/relay/*": posthog(POSTHOG_API),
    },
  };
}
