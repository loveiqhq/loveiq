#!/usr/bin/env node
/**
 * cdk synth|diff|deploy -c stage=prod|staging|backup -c account=<12-digit id>
 * One stage per AWS account, so the account is always explicit.
 */
import { App } from "aws-cdk-lib";

import { buildBackup, buildStage } from "../lib/app";
import { stageConfig } from "../lib/config";

const app = new App();
const stage = app.node.tryGetContext("stage");
const account = String(app.node.tryGetContext("account") ?? "");

if (stage === "backup") buildBackup(app, account);
else if (stage === "prod" || stage === "staging") buildStage(app, stageConfig(stage, account));
else throw new Error("pass -c stage=prod|staging|backup -c account=<12-digit id>");
