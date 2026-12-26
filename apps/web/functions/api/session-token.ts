export function sessionTokenFromSetCookie(setCookie: string | null): string | null {
  if (!setCookie) return null;
  const match = setCookie.match(/(?:^|;\s*)bkp_session=([^;]+)/);
  return match ? match[1] : null;
}
