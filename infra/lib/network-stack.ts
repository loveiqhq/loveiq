import { Stack, StackProps, Tags } from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import { Construct } from "constructs";

import type { StageConfig } from "./config";

/**
 * Dual-stack VPC, 2 AZs, NO NAT gateway (a NAT costs ~$38/month idle).
 * - public subnets: the host (public IPv4 via an Elastic IP, plus IPv6).
 * - isolated subnets: RDS. No internet route, except that during logical replication from
 *   Supabase (whose direct database host is IPv6-only) an egress-only internet gateway route
 *   (::/0, free, outbound-only) is added. Controlled by `dbIpv6Egress`.
 */
export class NetworkStack extends Stack {
  readonly vpc: ec2.Vpc;

  constructor(scope: Construct, id: string, cfg: StageConfig, props?: StackProps) {
    super(scope, id, props);
    this.vpc = new ec2.Vpc(this, "Vpc", {
      ipProtocol: ec2.IpProtocol.DUAL_STACK,
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [
        { name: "public", subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: "db", subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
      ],
      // Free gateway endpoint: the host pulls from ECR's S3 layer store without public egress cost.
      gatewayEndpoints: { s3: { service: ec2.GatewayVpcEndpointAwsService.S3 } },
    });

    if (cfg.dbIpv6Egress) {
      const eigw = new ec2.CfnEgressOnlyInternetGateway(this, "DbIpv6Egress", {
        vpcId: this.vpc.vpcId,
      });
      this.vpc.isolatedSubnets.forEach((subnet, i) => {
        new ec2.CfnRoute(this, `DbIpv6Route${i}`, {
          routeTableId: subnet.routeTable.routeTableId,
          destinationIpv6CidrBlock: "::/0",
          egressOnlyInternetGatewayId: eigw.attrId,
        });
      });
    }
    Tags.of(this).add("stage", cfg.stage);
  }
}
