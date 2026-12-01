import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const scp = (name: string) => JSON.parse(readFileSync(`${__dirname}/../org/${name}.json`, "utf8"));

describe("organization guardrails (infra/org)", () => {
  it("fit the 5,120-character SCP limit", () => {
    for (const name of ["scp-region-guard", "scp-guardrails"]) {
      expect(JSON.stringify(scp(name)).length).toBeLessThanOrEqual(5120);
      // The file as committed (with whitespace) also fits, so a size check never depends on formatting.
      expect(readFileSync(`${__dirname}/../org/${name}.json`, "utf8").length).toBeLessThanOrEqual(
        5120
      );
    }
  });

  it("keep workloads in Frankfurt, with us-east-1 only for CloudFront's pieces", () => {
    const [statement] = scp("scp-region-guard").Statement;
    expect(statement.Effect).toBe("Deny");
    expect(statement.Condition.StringNotEquals["aws:RequestedRegion"]).toEqual([
      "eu-central-1",
      "us-east-1",
    ]);
    // Regional data services must stay inside the guard.
    for (const action of ["rds:*", "s3:*", "ec2:*", "secretsmanager:*", "logs:*"]) {
      expect(statement.NotAction).not.toContain(action);
    }
  });

  it("stop anyone but a break-glass admin deleting databases or unlocking backups", () => {
    const sids = scp("scp-guardrails").Statement.map((s: { Sid: string }) => s.Sid);
    expect(sids).toEqual(
      expect.arrayContaining([
        "KeepTheAuditTrail",
        "OnlyBreakGlassDeletesOrSharesData",
        "BackupBucketsStayLocked",
      ])
    );
  });

  it("close the exfiltration paths: shared snapshots, replicated backups", () => {
    const actions = scp("scp-guardrails").Statement.flatMap((s: { Action: string[] }) => s.Action);
    for (const a of [
      "rds:ModifyDBSnapshotAttribute",
      "rds:DeleteDBInstanceAutomatedBackup",
      "s3:PutReplicationConfiguration",
      "s3:PutBucketAcl",
    ]) {
      expect(actions).toContain(a);
    }
  });

  it("never lets CloudFormation delete data or unlock backups", () => {
    const cfn = "arn:aws:iam::*:role/cdk-hnb659fds-cfn-exec-role-*";
    for (const s of scp("scp-guardrails").Statement) {
      const exempt = JSON.stringify(s.Condition ?? {});
      if (s.Sid !== "DatabaseChangesOnlyThroughCloudFormationOrBreakGlass")
        expect(exempt).not.toContain(cfn);
    }
  });

  it("exempts by identity only: no statement is bypassable through aws:CalledVia", () => {
    for (const s of scp("scp-guardrails").Statement) {
      expect(JSON.stringify(s.Condition ?? {})).not.toContain("CalledVia");
    }
  });

  it("keep the cdk roles unforgeable: only the break-glass SSO admin can create or change them", () => {
    const cdk = scp("scp-guardrails").Statement.find(
      (s: { Sid: string }) => s.Sid === "CdkRolesCannotBeForged"
    );
    expect(cdk.Resource).toBe("arn:aws:iam::*:role/cdk-hnb659fds-*");
    for (const a of [
      "iam:CreateRole",
      "iam:UpdateAssumeRolePolicy",
      "iam:PutRolePolicy",
      "iam:AttachRolePolicy",
      "iam:UpdateRole",
      "iam:TagRole",
    ]) {
      expect(cdk.Action).toContain(a);
    }
    expect(cdk.Condition).toEqual({
      ArnNotLike: {
        "aws:PrincipalArn":
          "arn:aws:iam::*:role/aws-reserved/sso.amazonaws.com/*AWSAdministratorAccess*",
      },
    });
  });

  it("block tampering with detection: IP/threat lists, findings, ingestion", () => {
    const { Action } = scp("scp-guardrails").Statement.find(
      (s: { Sid: string }) => s.Sid === "KeepTheAuditTrail"
    );
    for (const a of [
      "guardduty:CreateIPSet",
      "guardduty:UpdateIPSet",
      "guardduty:DeleteIPSet",
      "guardduty:CreateThreatIntelSet",
      "guardduty:UpdateThreatIntelSet",
      "guardduty:DeleteThreatIntelSet",
      "guardduty:ArchiveFindings",
      "guardduty:UpdateFindingsFeedback",
      "cloudtrail:StopEventDataStoreIngestion",
    ]) {
      expect(Action).toContain(a);
    }
  });
});
