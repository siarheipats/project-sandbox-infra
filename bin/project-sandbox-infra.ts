#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { SandboxStack } from "../lib/sandbox-stack";

const app = new cdk.App();

const stage = (app.node.tryGetContext("stage") ||
               process.env.STAGE ||
               "dev") as "dev" | "prod";

const env = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region:  process.env.CDK_DEFAULT_REGION || "us-east-1",
};

new SandboxStack(app, `ProjectSandbox-${stage}-Stack`, { env, stage });