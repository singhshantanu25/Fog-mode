/**
 * Prints the ten audit scenarios as a markdown table.
 *   npm run scenarios -w @fog-mode/backend
 * Scripted test input through the deployed engine code; no AWS calls.
 */
import { runScenarios, scenarioTable } from "../src/audit/scenarios";

const rows = await runScenarios();
console.log(scenarioTable(rows));
const failed = rows.filter((r) => !r.pass);
console.log(`\n${rows.length - failed.length}/${rows.length} scenarios passed`);
if (failed.length) process.exit(1);
