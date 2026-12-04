#!/usr/bin/env node
/**
 * cdk synth|diff|deploy -c stage=prod|staging|backup -c account=<12-digit id>
 * The account is always explicit. Prod shares the staging account until AWS raises our account
 * limit (3 Dec 2026); the backup account comes then too.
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
