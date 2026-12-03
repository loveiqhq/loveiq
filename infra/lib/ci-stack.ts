import { RemovalPolicy, Stack, StackProps, Tags } from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as iam from "aws-cdk-lib/aws-iam";
import * as s3 from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";

import { GITHUB_REPO, StageConfig } from "./config";

export const GITHUB_OIDC_HOST = "token.actions.githubusercontent.com";

/**
 * The `sub` GitHub puts in its OIDC token once the repository's subject template includes
 * `job_workflow_ref` (one-time repo setting, see infra/README.md). Binding a role to one workflow
 * file on main means no other workflow (agent ones included) can take it, even on main.
 */
export function githubSubject(context: string, workflowFile: string): string {
  return `repo:${GITHUB_REPO}:${context}:job_workflow_ref:${GITHUB_REPO}/.github/workflows/${workflowFile}@refs/heads/main`;
}

/**
 * One per account. Kept when its stack goes: another stage in the account may still sign in with
 * it (prod uses the one staging's stack made, see `createsGithubProvider`).
 */
export function githubProvider(scope: Construct): iam.OidcProviderNative {
  const provider = new iam.OidcProviderNative(scope, "GitHubOidc", {
    url: `https://${GITHUB_OIDC_HOST}`,
    clientIds: ["sts.amazonaws.com"],
  });
  provider.applyRemovalPolicy(RemovalPolicy.RETAIN);
  return provider;
}

export function githubPrincipal(
  provider: iam.IOidcProvider,
  subject: string
): iam.WebIdentityPrincipal {
  return new iam.WebIdentityPrincipal(provider.oidcProviderArn, {
    StringEquals: {
      [`${GITHUB_OIDC_HOST}:aud`]: "sts.amazonaws.com",
      [`${GITHUB_OIDC_HOST}:sub`]: subject,
    },
  });
}

/**
 * Roles GitHub Actions uses for this stage, keyless (OIDC). Only jobs running in the stage's
 * GitHub environment, from the named workflow file on main, can assume them.
 * - deploy (deploy.yml): push the image, upload static files, run deploy.sh on the host via SSM.
 * - infra (infra-deploy.yml): assume the CDK bootstrap roles, nothing else.
 */
export class CiStack extends Stack {
  readonly deployRole: iam.Role;
  readonly infraRole: iam.Role;

  constructor(
    scope: Construct,
    id: string,
    cfg: StageConfig,
    host: {
      repository: ecr.IRepository;
      staticBucket: s3.IBucket;
      instance: ec2.Instance;
      deployDocumentName: string;
    },
    props?: StackProps
  ) {
    super(scope, id, props);
    const provider = cfg.createsGithubProvider
      ? githubProvider(this)
      : iam.OidcProviderNative.fromOidcProviderArn(
          this,
          "GitHubOidc",
          `arn:aws:iam::${this.account}:oidc-provider/${GITHUB_OIDC_HOST}`
        );
    const env = `environment:${cfg.githubEnvironment}`;

    this.deployRole = new iam.Role(this, "DeployRole", {
      roleName: `loveiq-${cfg.stage}-deploy`,
      assumedBy: githubPrincipal(provider, githubSubject(env, "deploy.yml")),
      description: "GitHub deploy.yml: push image, upload static files, run deploy.sh via SSM",
    });
    host.repository.grantPullPush(this.deployRole);
    host.staticBucket.grantPut(this.deployRole, "_next/static/*");
    host.staticBucket.grantRead(this.deployRole); // list + get, for `aws s3 sync`
    const instanceArn = `arn:aws:ec2:${this.region}:${this.account}:instance/${host.instance.instanceId}`;
    // Only the deploy document, never AWS-RunShellScript: CI can deploy, not run anything.
    this.deployRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ["ssm:SendCommand"],
        resources: [
          instanceArn,
          `arn:aws:ssm:${this.region}:${this.account}:document/${host.deployDocumentName}`,
        ],
      })
    );
    // These two take no resource or condition in IAM, so a stage's role can also read the other
    // stage's deploy output (one account for now). deploy.sh prints no secret.
    this.deployRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ["ssm:GetCommandInvocation", "ssm:ListCommandInvocations"],
        resources: ["*"],
      })
    );

    this.infraRole = new iam.Role(this, "InfraRole", {
      roleName: `loveiq-${cfg.stage}-infra`,
      assumedBy: githubPrincipal(provider, githubSubject(env, "infra-deploy.yml")),
      description: "GitHub infra-deploy.yml: cdk deploy through the bootstrap roles only",
    });
    this.infraRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ["sts:AssumeRole"],
        resources: [`arn:aws:iam::${this.account}:role/cdk-hnb659fds-*`],
      })
    );
    Tags.of(this).add("stage", cfg.stage);
  }
}
