import { describe, expect, it } from "vitest";
import { isE164, maskEmail, maskPhone, toE164 } from "@fog-mode/shared";
import { safeNext } from "@/lib/auth/next-path";
import { decodeIdToken, friendlyMessage, passwordProblem } from "@/lib/auth/cognito";

describe("phone numbers in E.164", () => {
  it("builds Indian numbers from +91 and the 10 digits, however they're typed", () => {
    expect(toE164("+91", "98765 43210")).toBe("+919876543210");
    expect(toE164("+91", "09876543210")).toBe("+919876543210");
    expect(toE164("+91", "+91 98765-43210")).toBe("+919876543210");
    expect(toE164("+91", "12345 67890")).toBeNull(); // Indian mobiles start 6-9
    expect(toE164("+91", "98765")).toBeNull();
  });
  it("accepts other country codes", () => {
    expect(toE164("+44", "7700 900123")).toBe("+447700900123");
    expect(toE164("+1", "(415) 555-0132")).toBe("+14155550132");
    expect(isE164("+447700900123")).toBe(true);
    expect(isE164("447700900123")).toBe(false);
  });
});

describe("display masking", () => {
  it("shows enough to recognise, not to copy", () => {
    expect(maskEmail("asha.verma@example.com")).toBe("as•••@example.com");
    expect(maskPhone("+919876543210")).toBe("+91 •••••• 3210");
  });
});

describe("after sign-in, only same-site paths", () => {
  it("keeps internal paths and refuses everything else", () => {
    expect(safeNext("/journeys/new/")).toBe("/journeys/new/");
    expect(safeNext("//evil.example")).toBe("/dashboard/");
    expect(safeNext("https://evil.example")).toBe("/dashboard/");
    expect(safeNext("/\\evil.example")).toBe("/dashboard/");
    expect(safeNext(null)).toBe("/dashboard/");
  });
});

describe("sign-in messages", () => {
  it("never reveals whether an account exists at sign-in", () => {
    expect(friendlyMessage("UserNotFoundException", "", "InitiateAuth")).toBe(friendlyMessage("NotAuthorizedException", "Incorrect username or password.", "InitiateAuth"));
  });
  it("explains expired and wrong codes", () => {
    expect(friendlyMessage("ExpiredCodeException", "", "ConfirmSignUp")).toMatch(/expired/);
    expect(friendlyMessage("CodeMismatchException", "", "ConfirmSignUp")).toMatch(/isn't right/);
  });
  it("checks passwords like the user pool does", () => {
    expect(passwordProblem("short1A")).toMatch(/8/);
    expect(passwordProblem("alllowercase1")).toMatch(/uppercase/);
    expect(passwordProblem("Goodpass1")).toBeNull();
  });
  it("reads the ID token's display claims, including non-ASCII names", () => {
    const payload = Buffer.from(JSON.stringify({ sub: "u1", email: "a@b.co", name: "José Álvarez", exp: 1 })).toString("base64url");
    expect(decodeIdToken(`x.${payload}.y`)).toMatchObject({ sub: "u1", name: "José Álvarez" });
    expect(decodeIdToken("garbage")).toBeNull();
  });
});
