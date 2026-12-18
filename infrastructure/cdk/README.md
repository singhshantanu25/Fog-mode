# Fog Mode infrastructure (AWS CDK, TypeScript)

One stack, `FogMode`, in **ap-south-1 (Mumbai)**. It has been synthesised and
tested locally. **It has not been deployed.** Billable resources are only
created after the owner approves the plan and cost.

```bash
npm run synth            # from the repo root: cdk synth, bundles the six Lambdas with esbuild
npm test -w @fog-mode/infrastructure   # 12 assertion tests on the synthesised template
```

- `lib/fog-mode-stack.ts`: tables, event bus and rules, scheduler, Lambdas,
  least-privilege grants, HTTP API, dead-letter queue, alarms.
- `lib/config.ts`: reads and checks the CDK context in `cdk.json`.
- `tests/stack.test.ts`: checks keys and indexes, routes, IAM scope, that no
  secret value or SNS topic is created, that email is off by default, and that
  the mock provider can't be deployed.

Secrets and the SNS topic are created by hand and only referenced here.
Runbook, settings and costs: [docs/backend-deployment.md](../../docs/backend-deployment.md).
