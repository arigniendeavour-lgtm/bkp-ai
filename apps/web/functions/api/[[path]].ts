import { sessionTokenFromSetCookie } from "./session-token.js";

const RENDER_ORIGIN = "https://bkp-ai-api.onrender.com";

export const onRequest = async (context: {
  request: Request;
}): Promise<Response> => {
  const { request } = context;
  const url = new URL(request.url);

  const targetUrl = `${RENDER_ORIGIN}${url.pathname}${url.search}`;

  const forwardHeaders = new Headers(request.headers);
  forwardHeaders.delete("host");
  forwardHeaders.delete("content-length");

  const forwardRequest = new Request(targetUrl, {
    method: request.method,
    headers: forwardHeaders,
    body:
      request.method === "GET" || request.method === "HEAD"
        ? null
        : request.body,
    redirect: "manual",
    signal: request.signal,
  });

  let response: Response;
  try {
    response = await fetch(forwardRequest);
  } catch {
    return new Response("Upstream API unavailable", { status: 502 });
  }

  const responseHeaders = new Headers(response.headers);
  const setCookie = response.headers.get("set-cookie");
  const token = sessionTokenFromSetCookie(setCookie);

  const isLogin = url.pathname.endsWith("/auth/login");
  const isLogout = url.pathname.endsWith("/auth/logout");

  if (setCookie) {
    responseHeaders.delete("set-cookie");

    if (isLogin && token) {
      responseHeaders.append(
        "set-cookie",
        `bkp_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=1209600; Secure`
      );
    } else if (isLogout) {
      responseHeaders.append(
        "set-cookie",
        "bkp_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure"
      );
    }
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: responseHeaders,
  });
};
