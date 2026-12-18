import { describe, expect, it } from "vitest";
import { runScenarios } from "../src/audit/scenarios";

describe("audit scenarios 1-10", () => {
  it("every scenario behaves as the audit expects", async () => {
    const rows = await runScenarios();
    expect(rows).toHaveLength(10);
    for (const r of rows) expect({ id: r.id, name: r.name, pass: r.pass, decision: r.decision }).toMatchObject({ pass: true });
  });
});
