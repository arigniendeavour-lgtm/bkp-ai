export interface TransactionalEmail {
  to: string;
  subject: string;
  text: string;
}

export interface EmailSender {
  send(message: TransactionalEmail): Promise<void>;
}

export class ResendEmailSender implements EmailSender {
  constructor(private readonly apiKey: string, private readonly from: string) {}

  async send(message: TransactionalEmail): Promise<void> {
    let response: Response;
    try {
      response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: this.from, to: [message.to], subject: message.subject, text: message.text }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new Error("Transactional email delivery failed");
    }
    if (!response.ok) throw new Error("Transactional email delivery failed");
  }
}

export function configuredEmailSender(env: NodeJS.ProcessEnv = process.env): EmailSender | undefined {
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.EMAIL_FROM?.trim();
  const configured = Boolean(apiKey || from);
  if (!configured) return undefined;
  const fromIsValid = /^(?:[^<>\r\n]{1,200}\s*<)?[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,63}>?$/i.test(from ?? "");
  if (!apiKey || !from || /[\r\n\u0000-\u001f]/.test(apiKey) || apiKey.length > 512 || from.length > 320 || /[\r\n\u0000-\u001f]/.test(from) || !fromIsValid) {
    throw new Error("Email configuration requires a valid RESEND_API_KEY and EMAIL_FROM address");
  }
  return new ResendEmailSender(apiKey, from);
}
