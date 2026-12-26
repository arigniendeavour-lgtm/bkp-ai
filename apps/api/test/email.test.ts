import { afterEach, describe, expect, it, vi } from "vitest";
import { configuredEmailSender, ResendEmailSender } from "../src/email.js";

afterEach(() => vi.unstubAllGlobals());

describe("transactional email configuration", () => {
  it("disables email when credentials are absent and rejects partial or malformed configuration", () => {
    expect(configuredEmailSender({} as NodeJS.ProcessEnv)).toBeUndefined();
    expect(() => configuredEmailSender({ RESEND_API_KEY: "secret" } as NodeJS.ProcessEnv)).toThrow("RESEND_API_KEY and EMAIL_FROM");
    expect(() => configuredEmailSender({ RESEND_API_KEY: "secret", EMAIL_FROM: "invalid" } as NodeJS.ProcessEnv)).toThrow("RESEND_API_KEY and EMAIL_FROM");
    expect(configuredEmailSender({ RESEND_API_KEY: "test-key", EMAIL_FROM: "BKP AI <auth@example.com>" } as NodeJS.ProcessEnv)).toBeInstanceOf(ResendEmailSender);
  });

  it("sends through the server-side Resend API and normalizes delivery failures", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const sender = new ResendEmailSender("server-test-key", "BKP AI <auth@example.com>");
    await sender.send({ to: "member@example.com", subject: "Verify", text: "Open link" });
    expect(fetchMock).toHaveBeenCalledWith("https://api.resend.com/emails", expect.objectContaining({
      method: "POST",
      headers: { Authorization: "Bearer server-test-key", "Content-Type": "application/json" },
      body: JSON.stringify({ from: "BKP AI <auth@example.com>", to: ["member@example.com"], subject: "Verify", text: "Open link" }),
    }));

    vi.stubGlobal("fetch", vi.fn(async () => new Response("private provider details", { status: 401 })));
    await expect(sender.send({ to: "member@example.com", subject: "Reset", text: "Open link" })).rejects.toThrow("Transactional email delivery failed");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("private network response"); }));
    await expect(sender.send({ to: "member@example.com", subject: "Reset", text: "Open link" })).rejects.toThrow("Transactional email delivery failed");
  });
});
