# Cloudflare and hosting prerequisites

This is a deployment design checklist. No Cloudflare account, zone, service, DNS record, Worker, Pages project, tunnel, or paid product was configured. The repository contains no deployment credentials. Do not use production data for the validation steps below.

## Recommended topology

Use three distinct layers:

1. **Static web:** deploy the output of `npm run build --workspace @bkp-ai/web` from `apps/web/dist` to static hosting. Cloudflare Pages supports Vite build configuration; Cloudflare's current guidance for new static deployments also points to Workers Static Assets. Choose one only after deciding whether Git-integrated builds or the Workers deployment workflow is preferred.
2. **API:** run `apps/api` as a Node.js 22+ service on a conventional container/app host. It is a long-running Fastify server, starts with `npm run start --workspace @bkp-ai/api`, and depends on server environment variables and PostgreSQL. Keep it on a private origin interface reachable through the edge/proxy.
3. **Database:** use a managed PostgreSQL service with TLS, private networking where available, a dedicated least-privilege application role, backups, and a tested restore procedure. Cloudflare is not the canonical database or the backup destination for this application.

Cloudflare Workers can run a growing subset of Node APIs, but this application has not been ported or tested in the Workers request/runtime model. A Worker deployment would need a deliberate Fastify adapter, database connectivity design (potentially Hyperdrive), runtime-specific tests, and verified stream behavior. Do not treat `nodejs_compat` as proof that the current process server and database client work unchanged.

For the first release, the simplest topology is either:

- Serve the static app and API behind one origin reverse proxy so the browser uses same-origin `/api/v1`; or
- Serve the web app on a custom Pages hostname and the API on a separate custom hostname, set public `VITE_API_BASE_URL=https://api.example.com/api/v1`, and set `CORS_ORIGINS` to the exact web origin. The app already sends credentialed requests; the API's production cookie is `SameSite=None; Secure` for this cross-origin case. Use HTTPS for both hostnames.

Avoid adding a Worker solely to join the two origins until the team has chosen who operates that extra routing layer and has verified cookies, CORS, Server-Sent Events (SSE), request limits, and health checks end to end.

## Domain, DNS and HTTPS

Before a production hostname is chosen:

- Decide whether the apex or a subdomain serves the web app and reserve a separate `api` hostname if using two origins.
- To serve a custom apex through Pages, add the domain as an active Cloudflare zone and configure the domain's authoritative nameservers as required by Cloudflare. For a subdomain, associate the hostname with the Pages project before adding the required CNAME; a DNS record by itself does not attach the hostname to Pages.
- Create proxied A/AAAA/CNAME records only for the intended HTTP/HTTPS app hostnames. Keep mail, verification and unrelated records DNS-only as their service requires. Do not publish the database hostname through the web proxy.
- Point the API hostname at the Node host's supported public endpoint or use a Cloudflare Tunnel if that deployment design is selected. Do not assume arbitrary API ports are proxied: use HTTPS on port 443 or another Cloudflare-supported HTTPS port.
- In Cloudflare SSL/TLS, use **Full (strict)** when the origin presents a valid, unexpired certificate whose SAN matches the requested origin hostname. Install/renew a publicly trusted certificate or Cloudflare Origin CA at the origin. Flexible TLS is not an acceptable substitute.
- Force visitor HTTPS only after origin TLS is correct. Set minimum TLS policy and HSTS after confirming all required subdomains and assets work over HTTPS; HSTS affects browser access and can make configuration mistakes persistent.
- Restrict direct access to the API origin to the Cloudflare network or the chosen private/tunnel ingress. If the origin remains directly reachable, callers can bypass edge rules and supply spoofed forwarding headers.

Cloudflare references: [Pages custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/), [DNS proxy status](https://developers.cloudflare.com/dns/proxy-status/), [supported proxy ports](https://developers.cloudflare.com/fundamentals/reference/network-ports/), and [SSL/TLS encryption modes](https://developers.cloudflare.com/ssl/origin-configuration/ssl-modes/).

## Pages build settings

For Git-integrated static hosting, configure the repository root so npm workspaces are available:

| Setting | Value |
|---|---|
| Root directory | repository root |
| Build command | `npm ci && npm run build --workspace @bkp-ai/web` |
| Build output directory | `apps/web/dist` |
| Build environment | Set `VITE_API_BASE_URL` only if using a separate API hostname; it is public browser configuration, never a credential. |

Do not run `npm run build` as the Pages build command unless API type-checking is also wanted there; the API is a separate server artifact. Preserve the current SPA fallback behavior and deploy the generated `manifest.webmanifest`, `service-worker.js`, and icon alongside `index.html` and hashed assets. The service worker deliberately excludes API/health routes from its cache.

Cloudflare reference: [Pages build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/). Cloudflare also documents [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/); switching to that workflow requires adding and validating a Wrangler configuration, which this repository does not currently have.

## API proxy, CORS, cookies and rate limits

- Set `NODE_ENV=production`, `STORAGE_DRIVER=postgres`, `DATABASE_URL`, `HOST`, `PORT`, and a comma-separated exact HTTPS `CORS_ORIGINS` in the API host's protected configuration. Do not put provider or database values into Pages build settings.
- For a same-origin proxy, route `/api/v1/*` and `/health` to the API. For a two-origin setup, allow only the exact public web origin in `CORS_ORIGINS`; keep credentialed requests enabled and test register/login/logout in a browser.
- The API currently does not configure `trustProxy`. Before enabling proxy-aware client IPs, update the API to trust only the actual Cloudflare/proxy ingress and make direct-origin access impossible or authenticated. Never trust arbitrary `X-Forwarded-For` values from the public internet. Cloudflare may send visitor-IP headers, but an origin must only trust them when the request demonstrably came through Cloudflare.
- The built-in limiter is process-local (60 requests/minute by default). With multiple API replicas, this does not provide one shared limit. Decide whether to use a shared Fastify rate-limit store or an edge limiter, test account/login and expensive Council/extraction paths separately, and retain origin-side controls. Confirm product/plan availability before relying on WAF or rate-limit features; do not assume they are included in every Cloudflare plan.
- Keep authenticated response routes uncached at Cloudflare. Add an explicit cache bypass for `/api/*`, `/health`, auth, conversations, context previews, memory/decision/graph, and Council routes. Only cache versioned static build assets. Do not cache personalized JSON or SSE responses.
- Preserve streaming for `text/event-stream`. Do not enable response buffering or a cache rule over chat streams. The default provider request timeout is 120 seconds; Cloudflare's documented origin proxy read timeout is 125 seconds on the standard configuration, leaving little margin. Keep provider timeout below that edge limit (for example 110 seconds) unless the selected Cloudflare plan/route has a verified higher limit. Test a slow first token and a continuing stream through the edge; an origin-only test is not enough.
- Validate request-body limits at both layers. The API caps bodies at 16 KiB; a WAF/request transform must not silently reject expected SSE or context-preview traffic.

Cloudflare references: [proxy headers and use cases](https://developers.cloudflare.com/dns/proxy-status/use-cases/), [connection limits](https://developers.cloudflare.com/fundamentals/reference/connection-limits/), and [managed WAF rules](https://developers.cloudflare.com/waf/managed-rules/reference/cloudflare-managed-ruleset/).

## Monitoring and recovery prerequisites

- Keep API structured logs as the source of application detail. Do not log cookies, provider authorization headers, complete provider error bodies, context payloads, prompts, or memory content. Limit access and retention in the hosting platform. Cloudflare edge logs/analytics supplement origin logs and are not a replacement for application audit evidence.
- Add health checks for `/health`, process restart alerts, API latency/error alerts, Postgres availability/connection alerts, backup success/failure alerts, and provider timeout/rate-limit counts. Confirm the chosen host and Cloudflare plan expose the required logs/alerts before selecting them.
- Enable database backups with explicit retention, encryption, RPO/RTO, access control and off-host recovery location. Test a restore to a separate non-production database, then verify `_bkp_ai_migrations` and representative synthetic records. Do not use Cloudflare asset history as database recovery.
- Run migrations once as a release step with the production `DATABASE_URL`; do not run the test migration guard or point deployment at the isolated Compose test database.

## Gate before any account changes or spend

The following choices require the product owner/operator to provide or select the actual account and service context:

1. Domain name, registrar/DNS authority, and whether nameservers can be changed.
2. Cloudflare account and whether Pages, Workers Static Assets, proxy, WAF/rate-limit and log features are enabled on its plan.
3. Node container/app host and region, supported Node version, health-check and environment-secret mechanism.
4. Managed PostgreSQL provider/region, TLS policy, private connectivity, least-privilege role, backup retention and restore procedure.
5. Public web/API origin layout and exact HTTPS `CORS_ORIGINS` values.
6. Proxy trust implementation and direct-origin firewall/tunnel policy.
7. Budget approval for any non-free host, database, domain, plan upgrade, WAF or observability product.

No account selection, credentials, DNS zone, application service, database, paid feature, or deployment is configured by this checklist.
