// Clerk's Frontend API, proxied through Baton's own address, as Replit's managed Clerk expects: sign-in
// then works on a .replit.app address or a custom domain with no DNS setup. Production only, since
// Clerk development instances can't be proxied. Responses are buffered and re-sent with a length,
// because the deployment edge rejects chunked proxied responses.
import type http from "node:http";

export const CLERK_PROXY_PATH = "/api/__clerk";
const FAPI = "https://frontend-api.clerk.dev";
const HOP = new Set(["host", "connection", "keep-alive", "transfer-encoding", "content-length", "accept-encoding"]);

export const clerkProxyOn = () => process.env.NODE_ENV === "production" && !!process.env.CLERK_SECRET_KEY;

const first = (h: string | string[] | undefined) => (Array.isArray(h) ? h[0] : h)?.split(",")[0]?.trim();

export async function proxyClerk(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const host = first(req.headers["x-forwarded-host"]) || req.headers.host || "";
  const proto = first(req.headers["x-forwarded-proto"]) || "https";
  const path = (req.url ?? "/").slice(CLERK_PROXY_PATH.length) || "/";

  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined && !HOP.has(k)) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
  headers.set("Clerk-Proxy-Url", `${proto}://${host}${CLERK_PROXY_PATH}`);
  headers.set("Clerk-Secret-Key", process.env.CLERK_SECRET_KEY!);
  const ip = first(req.headers["x-forwarded-for"]) || req.socket.remoteAddress;
  if (ip) headers.set("X-Forwarded-For", ip);

  let body: Buffer | undefined;
  if (req.method !== "GET" && req.method !== "HEAD") {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    body = Buffer.concat(chunks);
  }

  try {
    const r = await fetch(FAPI + path, { method: req.method, headers, body, redirect: "manual" });
    // fetch has already decoded the body, so its encoding and length headers no longer apply.
    const out: http.OutgoingHttpHeaders = {};
    r.headers.forEach((v, k) => {
      if (!["content-encoding", "content-length", "transfer-encoding", "connection", "keep-alive", "set-cookie"].includes(k)) out[k] = v;
    });
    const cookies = r.headers.getSetCookie();
    if (cookies.length) out["set-cookie"] = cookies;
    const buf = req.method === "HEAD" || r.status === 204 || r.status === 304 ? Buffer.alloc(0) : Buffer.from(await r.arrayBuffer());
    if (r.status >= 200 && r.status !== 204) out["content-length"] = String(buf.length);
    res.writeHead(r.status, out);
    res.end(buf);
  } catch (e) {
    console.error("[clerk proxy]", (e as Error).message);
    res.writeHead(502, { "content-length": "0" });
    res.end();
  }
}
