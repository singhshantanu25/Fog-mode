/**
 * Journeys made before sign-in belong to the placeholder owner "public". After
 * the sign-in deploy no account can see them, and the pipeline won't email
 * anyone about them. This lists them, and can move them to your account.
 *
 *   npx -w @fog-mode/backend tsx scripts/legacy-journeys.ts --list
 *   npx -w @fog-mode/backend tsx scripts/legacy-journeys.ts --assign-to <your Account ID>
 *
 * Your Account ID is shown at the bottom of Account and alerts on the site.
 * Uses your AWS CLI sign-in (AWS_PROFILE) and a byOwner index query, never a
 * scan. Prints journey ids, labels and status only.
 */
import { DynamoJourneyRepository, docClient } from "../src/repositories/dynamo";
import { DEFAULT_OWNER_ID } from "../src/services/deps";

const args = process.argv.slice(2);
const assignTo = args[args.indexOf("--assign-to") + 1];
const doAssign = args.includes("--assign-to");
const table = process.env.JOURNEYS_TABLE ?? "FogMode-Journeys";

async function main() {
  if (doAssign && !/^[0-9a-f-]{36}$/i.test(assignTo ?? "")) throw new Error("--assign-to needs your Account ID (a 36-character id from the Account page).");
  const repo = new DynamoJourneyRepository(docClient(), table, 4);
  const legacy = await repo.listByOwner(DEFAULT_OWNER_ID);
  if (!legacy.length) return console.log("No journeys from before sign-in.");
  for (const r of legacy) {
    const j = r.journey;
    console.log(`${j.id}  ${j.status.padEnd(10)}  ${j.label ?? `${j.firstTrain.number} -> ${j.secondTrain.number} at ${j.transferStation.code}`}`);
  }
  if (!doAssign) return console.log(`\n${legacy.length} journey(s) from before sign-in. Add --assign-to <Account ID> to move them to your account.`);
  for (const r of legacy) {
    // Drop any address typed into the old form: alerts now go to the account's verified email.
    const n = r.journey.preferences.notifications;
    const journey = { ...r.journey, preferences: { ...r.journey.preferences, notifications: { emailEnabled: n.emailEnabled, toAccount: true, smsEnabled: false, smsConsent: false } } };
    await repo.save({ ...r, journey, ownerId: assignTo! });
  }
  console.log(`\nMoved ${legacy.length} journey(s) to account ${assignTo}.`);
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
