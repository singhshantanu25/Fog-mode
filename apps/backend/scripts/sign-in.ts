import { createInterface } from "node:readline";

/**
 * Signs a script in to Fog Mode the same way the website does (Cognito
 * USER_PASSWORD_AUTH) and returns the ID token for the API. The password is
 * typed into this terminal with echo off. It's never printed, logged or
 * written anywhere, and never leaves this machine except to Cognito.
 */
function askHidden(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const out = rl as unknown as { _writeToOutput?: (s: string) => void; output: NodeJS.WriteStream };
    process.stdout.write(prompt);
    out._writeToOutput = () => {}; // don't echo what's typed
    rl.question("", (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
  });
}

export async function signInForScript(opts: { clientId: string; region: string; email: string }): Promise<string> {
  const password = process.env.FOGMODE_PASSWORD ?? (await askHidden(`Fog Mode password for ${opts.email}: `));
  const res = await fetch(`https://cognito-idp.${opts.region}.amazonaws.com/`, {
    method: "POST",
    headers: { "Content-Type": "application/x-amz-json-1.1", "X-Amz-Target": "AWSCognitoIdentityProviderService.InitiateAuth" },
    body: JSON.stringify({ AuthFlow: "USER_PASSWORD_AUTH", ClientId: opts.clientId, AuthParameters: { USERNAME: opts.email, PASSWORD: password } }),
  });
  const body = (await res.json()) as { AuthenticationResult?: { IdToken: string }; __type?: string };
  if (!res.ok || !body.AuthenticationResult) throw new Error(`Sign-in failed (${String(body.__type ?? res.status).split("#").pop()})`);
  return body.AuthenticationResult.IdToken;
}
