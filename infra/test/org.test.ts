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

  it("break-glass exemptions match the real Identity Center admin role, and only it", () => {
    // Identity Center names the role AWSReservedSSO_<permission set>_<suffix>, under a region path
    // when the instance is outside us-east-1. A pattern that misses it locks out every admin.
    const like = (pattern: string, arn: string) =>
      new RegExp(
        `^${pattern
          .split("*")
          .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
          .join(".*")}$`
      ).test(arn);
    const role = "arn:aws:iam::123456789012:role/aws-reserved/sso.amazonaws.com";
    for (const s of scp("scp-guardrails").Statement) {
      const exempt: string[] = [s.Condition?.ArnNotLike?.["aws:PrincipalArn"] ?? []].flat();
      if (!exempt.length) continue;
      const matches = (arn: string) => exempt.some((p) => like(p, arn));
      const admin = "AWSReservedSSO_AdministratorAccess_0123456789abcdef";
      expect(matches(`${role}/eu-central-1/${admin}`), s.Sid).toBe(true);
      expect(matches(`${role}/${admin}`), s.Sid).toBe(true);
      expect(
        matches(`${role}/eu-central-1/AWSReservedSSO_ReadOnlyAccess_0123456789abcdef`),
        s.Sid
      ).toBe(false);
      expect(matches("arn:aws:iam::123456789012:role/AdministratorAccess"), s.Sid).toBe(false);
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
          "arn:aws:iam::*:role/aws-reserved/sso.amazonaws.com/*AWSReservedSSO_AdministratorAccess_*",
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
