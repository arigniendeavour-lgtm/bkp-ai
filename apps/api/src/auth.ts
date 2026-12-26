import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);
const keyLength = 64;
const dummySalt = "f0f2cc16fc8c341e2befc6f5a7b7800c";
export const sessionLifetimeMs = 1000 * 60 * 60 * 24 * 14;
export const sessionCookieName = "bkp_session";

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = await scrypt(password, salt, keyLength) as Buffer;
  return `${salt}:${derived.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string | undefined): Promise<boolean> {
  if (!stored || stored.startsWith("!disabled")) {
    await scrypt(password, dummySalt, keyLength);
    return false;
  }
  const [salt, expectedHex] = stored.split(":");
  if (!salt || !expectedHex) return false;
  const expected = Buffer.from(expectedHex, "hex");
  const derived = await scrypt(password, salt, keyLength) as Buffer;
  return expected.length === derived.length && timingSafeEqual(expected, derived);
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function getCookie(requestCookie: string | undefined, name: string): string | undefined {
  return requestCookie?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
}

export function getCookieValues(requestCookie: string | undefined, name: string): string[] {
  if (!requestCookie) return [];
  return requestCookie.split(";").map((part) => part.trim())
    .filter((part) => part.startsWith(`${name}=`))
    .map((part) => part.slice(name.length + 1));
}

export function sessionCookie(token: string, secure: boolean): string {
  const sameSite = secure ? "None" : "Lax";
  return `${sessionCookieName}=${token}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${sessionLifetimeMs / 1000}${secure ? "; Secure" : ""}`;
}

export function clearSessionCookie(secure: boolean): string {
  const sameSite = secure ? "None" : "Lax";
  return `${sessionCookieName}=; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=0${secure ? "; Secure" : ""}`;
}
