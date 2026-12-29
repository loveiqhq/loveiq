import { CfnOutput, Duration, RemovalPolicy, Stack, StackProps, Tags } from "aws-cdk-lib";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as iam from "aws-cdk-lib/aws-iam";
import * as s3 from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";

import { appBehaviors } from "./app-behaviors";
import type { StageConfig, StageName } from "./config";
import { viewerRequestSource } from "./edge-function";

/**
 * The company's static sites, moved off Vercel on 6 Dec 2026. Each repository's `public/` folder
 * is the whole site; its GitHub workflow uploads it here on every push to main. The behaviour
 * copies what Vercel did with the repository's vercel.json (outputDirectory public, cleanUrls,
 * trailingSlash false, its redirects and headers): measured on both live sites before the move.
 */
export interface StaticSite {
  /** Construct id prefix. */
  readonly id: string;
  /** The canonical name (the apex); www 308s to it, path and query kept. */
  readonly domain: string;
  /**
   * GitHub's OIDC `sub` for the repository's deploy.yml on main. Both repositories put the
   * workflow file in the subject (OIDC template repo, context, job_workflow_ref; immutable repo
   * ids), so no other workflow, even on main, can deploy. Measured from a real token, 6 Dec 2026.
   */
  readonly githubSubject: string;
  /** vercel.json's Content-Security-Policy, byte for byte. */
  readonly csp: string;
  /** vercel.json's redirects: exact path -> target; permanent is 308, otherwise 307. */
  readonly redirects: Readonly<Record<string, { readonly to: string; readonly status: 307 | 308 }>>;
  /**
   * CloudFront path patterns the LoveIQ app answers on this site, never cached; its own files
   * (/_next, /relay) come with them. Everything else stays the static site's. The host must also be
   * in the stage's HOST_SITE_HOSTS, or Caddy answers 403 (infra/host/README.md).
   */
  readonly appPaths?: readonly string[];
}

function deploySubject(repo: string, repoId: number): string {
  return `repo:loveiqhq@250740810/${repo}@${repoId}:ref:refs/heads/main:job_workflow_ref:loveiqhq/${repo}/.github/workflows/deploy.yml@refs/heads/main`;
}

const PERMISSIONS_POLICY = "camera=(), microphone=(), geolocation=(), browsing-topics=()";
const HSTS_SECONDS = 63072000;

export const COMPANY_SITES: readonly StaticSite[] = [
  {
    id: "AppliedPsychometrics",
    domain: "appliedpsychometrics.org",
    githubSubject: deploySubject("appliedpsychometrics-website", 1396336448),
    csp: "default-src 'none'; script-src 'sha256-dHewNfEodVhp5pDBNopFqpdgXvOpF3bSzMCwB+Gt1dc=' 'self' https://cdn-cookieyes.com https://www.googletagmanager.com https://*.posthog.com https://*.clarity.ms; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; font-src 'self'; img-src 'self' data: blob: https://cdn-cookieyes.com https://*.google-analytics.com https://www.googletagmanager.com; media-src 'self'; connect-src 'self' https://cdn-cookieyes.com https://*.cookieyes.com https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com https://www.google.com https://*.posthog.com https://*.clarity.ms; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    redirects: {
      "/impressum": { to: "/imprint", status: 308 },
      "/legal": { to: "/imprint", status: 308 },
      "/datenschutz": { to: "/privacy", status: 308 },
      "/privacy-policy": { to: "/privacy", status: 308 },
    },
    // The Libido Blueprint (Eman, 24 Dec 2026: this address, not loveiq.org). Its pages and what
    // they ask for, measured over full walks of the survey, both reports and a purchase
    // (25 Dec 2026); nothing else of the app, its admin above all, answers here.
    appPaths: [
      "/libido-blueprint*",
      "/api/libido-blueprint*",
      "/api/stripe/libido-blueprint*",
      "/api/stripe/guide", // the Body Confidence guide, offered on the report's last pages
      "/api/mira/event", // that card's clicks
      "/api/consent",
      "/api/funnel-event",
      "/api/csp-report",
      "/clarity-init.js",
      // The app's fonts, lower case; the site's own are Lora-Variable.woff2 and Manrope-Variable.woff2.
      "/fonts/lora-*",
      "/fonts/manrope-*",
      "/fonts/plus-jakarta-sans-*",
    ],
  },
  {
    id: "NovuTalent",
    domain: "novutalent.com",
    githubSubject: deploySubject("novutalent-website", 1452812479),
    csp: "default-src 'none'; script-src 'self' https://www.googletagmanager.com https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: https://*.google-analytics.com https://www.googletagmanager.com; media-src 'self'; connect-src https://www.loveiq.org https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com https://www.google.com; frame-src https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    redirects: {
      "/impressum": { to: "/imprint", status: 308 },
      "/datenschutz": { to: "/privacy", status: 307 },
    },
  },
];

/**
 * What a stage serves: prod the live sites; staging a copy of appliedpsychometrics.org, to look at
 * a change before it goes live. The copy's files come from the website repository's `staging`
 * branch, its Libido Blueprint from staging's app, whose password page has to answer there too, with
 * its logo.
 */
export function companySites(stage: StageName): readonly StaticSite[] {
  if (stage === "prod") return COMPANY_SITES;
  const live = COMPANY_SITES[0];
  return [
    {
      ...live,
      domain: `staging.${live.domain}`,
      githubSubject: live.githubSubject.replaceAll("refs/heads/main", "refs/heads/staging"),
      appPaths: [
        ...(live.appPaths ?? []),
        "/login",
        "/api/staging-login",
        "/images/loveiq-mark.svg",
      ],
    },
  ];
}

/**
 * The viewer-request function: www -> apex, vercel.json's redirects, cleanUrls (`/x.html` and
 * `/index` 308 to the clean path, `/x` reads `x.html`) and trailingSlash false (`/x/` 308s to
 * `/x`). Redirects keep the query string, as Vercel's do. Plain ES5 for CloudFront's runtime.
 */
export function siteRequestSource(site: StaticSite): string {
  return `var CANONICAL = ${JSON.stringify(site.domain)};
var REDIRECTS = ${JSON.stringify(site.redirects)};
function query(q) {
  var parts = [];
  for (var k in q) {
    var v = q[k];
    var all = v.multiValue ? v.multiValue : [v];
    for (var i = 0; i < all.length; i++) parts.push(all[i].value === "" ? k : k + "=" + all[i].value);
  }
  return parts.length ? "?" + parts.join("&") : "";
}
function go(status, location) {
  return {
    statusCode: status,
    statusDescription: status === 308 ? "Permanent Redirect" : "Temporary Redirect",
    headers: {
      location: { value: location },
      "cache-control": { value: "public, max-age=0, must-revalidate" },
      "strict-transport-security": { value: "max-age=${HSTS_SECONDS}" }
    }
  };
}
function handler(event) {
  var r = event.request;
  var host = r.headers.host ? r.headers.host.value.toLowerCase() : "";
  // One leading slash, always: "//evil.com/" or "/\\evil.com/" would otherwise become a redirect to
  // "//evil.com", which a browser reads as another site.
  var uri = "/" + r.uri.replace(/^[\\/\\\\]+/, "");
  var q = query(r.querystring);
  if (host !== CANONICAL) return go(308, "https://" + CANONICAL + uri + q);
  if (uri === "/index" || uri === "/index.html") return go(308, "/" + q);
  if (uri.length > 1 && uri.charAt(uri.length - 1) === "/") return go(308, uri.slice(0, -1) + q);
  if (uri.slice(-5) === ".html") return go(308, uri.slice(0, -5) + q);
  var to = REDIRECTS[uri];
  if (to) return go(to.status, to.to + q);
  if (uri === "/") r.uri = "/index.html";
  else if (uri.lastIndexOf(".") < uri.lastIndexOf("/")) r.uri = uri + ".html";
  return r;
}
`;
}

/**
 * Bucket, CloudFront distribution, certificate and a deploy role per site; us-east-1. A site with
 * `appPaths` sends those to the stage's app, behind the app's own firewall (`webAclArn`).
 */
export class SitesStack extends Stack {
  constructor(
    scope: Construct,
    id: string,
    cfg: StageConfig,
    { webAclArn, ...props }: StackProps & { readonly webAclArn?: string }
  ) {
    super(scope, id, props);

    // The account's GitHub provider, made by the staging Ci stack (one per account).
    const github = iam.OpenIdConnectProvider.fromOpenIdConnectProviderArn(
      this,
      "GitHubOidc",
      `arn:aws:iam::${this.account}:oidc-provider/token.actions.githubusercontent.com`
    );

    // Vercel answered `public, max-age=0, must-revalidate` (browsers ask every time) and served
    // from its edge until the next deploy. Same here: the objects carry Vercel's header for
    // browsers, CloudFront keeps a copy at least a day, and every deploy invalidates `/*`.
    const cache = new cloudfront.CachePolicy(this, "StaticSiteCache", {
      comment: "company sites: edge copy for a day or until the next deploy",
      minTtl: Duration.days(1),
      defaultTtl: Duration.days(1),
      maxTtl: Duration.days(365),
      enableAcceptEncodingGzip: true,
      enableAcceptEncodingBrotli: true,
      queryStringBehavior: cloudfront.CacheQueryStringBehavior.none(),
      headerBehavior: cloudfront.CacheHeaderBehavior.none(),
      cookieBehavior: cloudfront.CacheCookieBehavior.none(),
    });

    const live = cfg.stage === "prod";
    for (const site of companySites(cfg.stage)) {
      const www = live ? [`www.${site.domain}`] : [];
      const bucket = new s3.Bucket(this, `${site.id}Files`, {
        bucketName: `loveiq-site-${site.domain.replace(/\./g, "-")}-${this.account}`,
        blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
        encryption: s3.BucketEncryption.S3_MANAGED,
        enforceSSL: true,
        removalPolicy: RemovalPolicy.RETAIN,
        // A bad upload or delete can be rolled back; old versions go after 30 days.
        versioned: true,
        lifecycleRules: [{ noncurrentVersionExpiration: Duration.days(30) }],
      });

      const request = new cloudfront.Function(this, `${site.id}Request`, {
        runtime: cloudfront.FunctionRuntime.JS_2_0,
        comment: `${site.domain}: www, redirects, clean URLs`,
        code: cloudfront.FunctionCode.fromInline(siteRequestSource(site)),
      });

      const headers = new cloudfront.ResponseHeadersPolicy(this, `${site.id}Headers`, {
        comment: `${site.domain}: vercel.json's headers`,
        securityHeadersBehavior: {
          contentSecurityPolicy: { contentSecurityPolicy: site.csp, override: true },
          contentTypeOptions: { override: true },
          frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
          referrerPolicy: {
            referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
            override: true,
          },
          strictTransportSecurity: {
            accessControlMaxAge: Duration.seconds(HSTS_SECONDS),
            includeSubdomains: false,
            preload: false,
            override: true,
          },
        },
        customHeadersBehavior: {
          customHeaders: [
            { header: "Permissions-Policy", value: PERMISSIONS_POLICY, override: true },
            ...(live ? [] : [{ header: "X-Robots-Tag", value: "noindex", override: true }]),
          ],
        },
      });

      const app =
        site.appPaths &&
        appBehaviors(
          this,
          cfg,
          new cloudfront.Function(this, `${site.id}AppRequest`, {
            runtime: cloudfront.FunctionRuntime.JS_2_0,
            comment: `${site.domain}: www, X-Forwarded-Host, /relay prefix (the app's paths)`,
            code: cloudfront.FunctionCode.fromInline(
              viewerRequestSource({
                canonical: site.domain,
                serve: [site.domain],
                redirect: www,
              })
            ),
          })
        );

      const site404 = { responseHttpStatus: 404, responsePagePath: "/404.html" };
      const distribution = new cloudfront.Distribution(this, `${site.id}Site`, {
        comment: `${site.domain} (static site)`,
        domainNames: [site.domain, ...www],
        certificate: new acm.Certificate(this, `${site.id}Cert`, {
          domainName: site.domain,
          subjectAlternativeNames: live ? www : undefined, // AWS refuses an empty list
          // The zone stays at united-domains: the first deploy waits for the validation CNAMEs.
          validation: acm.CertificateValidation.fromDns(),
        }),
        minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
        httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
        priceClass: cloudfront.PriceClass.PRICE_CLASS_ALL,
        enableIpv6: true,
        defaultBehavior: {
          // LIST too, so a missing file is S3's 404 (not 403), which the 404 page answers.
          origin: origins.S3BucketOrigin.withOriginAccessControl(bucket, {
            originAccessLevels: [cloudfront.AccessLevel.READ, cloudfront.AccessLevel.LIST],
          }),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          cachePolicy: cache,
          responseHeadersPolicy: headers,
          compress: true,
          functionAssociations: [
            { function: request, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST },
          ],
        },
        additionalBehaviors: app && {
          ...Object.fromEntries((site.appPaths ?? []).map((path) => [path, app.dynamic])),
          ...app.nextStatic,
          ...app.nextImage,
          ...app.relay,
        },
        webAclId: app && webAclArn,
        errorResponses: [
          { httpStatus: 404, ...site404, ttl: Duration.minutes(1) },
          // Not where the app answers too: its own refusals (403) must reach the page that asked.
          ...(app ? [] : [{ httpStatus: 403, ...site404, ttl: Duration.minutes(1) }]),
        ],
      });

      // The site's own GitHub workflow on main: replace the files, then clear the edge copies.
      const deployer = new iam.Role(this, `${site.id}Deployer`, {
        roleName: `loveiq-site-deploy-${site.domain.replace(/\./g, "-")}`,
        description: `GitHub ${site.domain} repository, ${live ? "main" : "staging"}: upload public/ and invalidate`,
        assumedBy: new iam.WebIdentityPrincipal(github.openIdConnectProviderArn, {
          StringEquals: {
            "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
            "token.actions.githubusercontent.com:sub": site.githubSubject,
          },
        }),
        maxSessionDuration: Duration.hours(1),
      });
      deployer.addToPolicy(
        new iam.PolicyStatement({ actions: ["s3:ListBucket"], resources: [bucket.bucketArn] })
      );
      deployer.addToPolicy(
        new iam.PolicyStatement({
          actions: ["s3:PutObject", "s3:DeleteObject"],
          resources: [bucket.arnForObjects("*")],
        })
      );
      deployer.addToPolicy(
        new iam.PolicyStatement({
          actions: ["cloudfront:CreateInvalidation", "cloudfront:GetInvalidation"],
          resources: [
            `arn:aws:cloudfront::${this.account}:distribution/${distribution.distributionId}`,
          ],
        })
      );

      new CfnOutput(this, `${site.id}Bucket`, { value: bucket.bucketName });
      new CfnOutput(this, `${site.id}DistributionId`, { value: distribution.distributionId });
      new CfnOutput(this, `${site.id}DomainName`, { value: distribution.distributionDomainName });
      new CfnOutput(this, `${site.id}DeployRoleArn`, { value: deployer.roleArn });
    }
    Tags.of(this).add("stage", cfg.stage);
  }
}
