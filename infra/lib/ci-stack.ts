import { RemovalPolicy, Stack, StackProps, Tags } from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as iam from "aws-cdk-lib/aws-iam";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as ssm from "aws-cdk-lib/aws-ssm";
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
 * The role GitHub Actions deploys this stage with, keyless (OIDC). Only deploy.yml on main, running
 * in the stage's GitHub environment, can assume it: push the image, upload static files, run
 * deploy.sh on the host via SSM.
 *
 * No GitHub role deploys infrastructure. Through the account's CDK bootstrap roles it would reach
 * the whole account, prod included while staging shares it, and a pull request reaches main with
 * green checks alone (no approval required). Infra deploys stay manual (SSO).
 */
export class CiStack extends Stack {
  readonly deployRole: iam.Role;

  constructor(
    scope: Construct,
    id: string,
    cfg: StageConfig,
    host: {
      repository: ecr.IRepository;
      staticBucket: s3.IBucket;
      instance: ec2.Instance;
      deployDocumentName: string;
      /** The stage's RDS endpoint: the backup tunnel below can reach this address only. */
      dbEndpoint: string;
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
    // These two take no resource or condition in IAM, so while prod and staging share an account
    // either role can read the other stage's deploy output: deploy.sh's log (the workflow prints
    // it to the public Actions log anyway) and, after a failed health check, the last 40 lines of
    // the new container's log, written before it served anyone. deploy.sh prints no secret.
    this.deployRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ["ssm:GetCommandInvocation", "ssm:ListCommandInvocations"],
        resources: ["*"],
      })
    );

    // The weekly backup (db-backup.yml on main) dumps prod's RDS, which only the app host can reach:
    // a port forward through SSM to the database endpoint, port 5432, and nowhere else. Prod only.
    if (cfg.stage === "prod") {
      const tunnel = new ssm.CfnDocument(this, "DbTunnelDocument", {
        name: `LoveIQ-DbTunnel-${cfg.stage}`,
        documentType: "Session",
        content: {
          schemaVersion: "1.0",
          description: "Port forward to this stage's RDS endpoint, port 5432, only (db-backup.yml)",
          sessionType: "Port",
          parameters: {
            localPortNumber: { type: "String", allowedPattern: "^[0-9]{1,5}$", default: "15432" },
          },
          properties: {
            type: "LocalPortForwarding",
            host: host.dbEndpoint,
            portNumber: "5432",
            localPortNumber: "{{ localPortNumber }}",
          },
        },
      });
      const backupRole = new iam.Role(this, "DbBackupRole", {
        roleName: `loveiq-${cfg.stage}-db-backup`,
        assumedBy: githubPrincipal(provider, githubSubject("ref:refs/heads/main", "db-backup.yml")),
        description: "GitHub db-backup.yml on main: open the database tunnel, nothing else",
      });
      backupRole.addToPolicy(
        new iam.PolicyStatement({
          actions: ["ssm:StartSession"],
          resources: [
            instanceArn,
            `arn:aws:ssm:${this.region}:${this.account}:document/${tunnel.name}`,
          ],
          conditions: { BoolIfExists: { "ssm:SessionDocumentAccessCheck": "true" } },
        })
      );
      backupRole.addToPolicy(
        new iam.PolicyStatement({
          actions: ["ssm:TerminateSession", "ssm:ResumeSession"],
          resources: [`arn:aws:ssm:${this.region}:${this.account}:session/\${aws:userid}-*`],
        })
      );
      // From 28 May 2027 Session Manager checks the data channel against IAM too (AWS Health notice, 5 Dec 2026):
      // without this the tunnel stops opening and the nightly backup fails. Only sessions this role started (AWS's sample).
      backupRole.addToPolicy(
        new iam.PolicyStatement({
          actions: ["ssmmessages:OpenDataChannel"],
          resources: [`arn:aws:ssm:${this.region}:${this.account}:session/*`],
          conditions: {
            StringEquals: { "ssm:resourceTag/aws:ssmmessages:session-id": `\${aws:userid}` },
          },
        })
      );
    }
    Tags.of(this).add("stage", cfg.stage);
  }
}
