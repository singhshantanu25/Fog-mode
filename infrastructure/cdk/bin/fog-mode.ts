import { App, Tags } from "aws-cdk-lib";
import { readConfig } from "../lib/config";
import { FogModeStack } from "../lib/fog-mode-stack";

const app = new App();
const stack = new FogModeStack(app, "FogMode", {
  // Account comes from the AWS profile in use; region is fixed to Mumbai.
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: "ap-south-1" },
  description: "Fog Mode: train connection risk monitoring (WeMakeDevs x AWS Winter Hacks)",
  config: readConfig((k) => app.node.tryGetContext(k)),
});
Tags.of(stack).add("project", "fog-mode");
