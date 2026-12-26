import { describe, expect, it } from "vitest";
import { sessionTokenFromSetCookie } from "./session-token";

describe("sessionTokenFromSetCookie", () => {
  it("extracts token from a standard Set-Cookie header", () => {
    const cookie = "bkp_session=abc123; Path=/; HttpOnly; SameSite=None; Max-Age=1209600; Secure";
    expect(sessionTokenFromSetCookie(cookie)).toBe("abc123");
  });

  it("extracts token when preceded by other cookies", () => {
    const cookie = "other=xyz; bkp_session=abc123; Path=/; HttpOnly";
    expect(sessionTokenFromSetCookie(cookie)).toBe("abc123");
  });

  it("returns null for null input", () => {
    expect(sessionTokenFromSetCookie(null)).toBeNull();
  });

  it("returns null when bkp_session is absent", () => {
    const cookie = "other=xyz; Path=/; HttpOnly";
    expect(sessionTokenFromSetCookie(cookie)).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(sessionTokenFromSetCookie("")).toBeNull();
  });
});
