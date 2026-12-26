import { matchesReader, readUC, sessionCookie } from "../../_shared/kz-reader.js";

// Only called AFTER UC authenticated the exact cookie and matched its scope.
// UC v2 renewals keep sid; a fresh login assigns a different random sid. Never
// return the cookie, its payload or sid. This KZ-only label cannot authorize anything.
async function sessionLabel(cookie) {
  const payload = cookie.slice("bdfz_uc_session=".length).split(".")[0];
  const base = payload.replace(/-/g, "+").replace(/_/g, "/");
  const data = JSON.parse(atob(base.padEnd(Math.ceil(base.length / 4) * 4, "=")));
  if (data.v !== 2 || !/^[a-f0-9]{64}$/.test(data.sid)) throw new Error("unknown session");
  const bytes = new TextEncoder().encode("kz-reader-session-v1:" + data.sid);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("");
}

function result(status, items = [], session = undefined) {
  return Response.json({ items, session }, { status, headers: { "Cache-Control": "private, no-store" } });
}

// UC progress rows have no owner field. Bind them to the same cookie as the scope check.
export async function onRequest({ request }) {
  if (request.method !== "GET") return result(405);
  const cookie = sessionCookie(request);
  if (!cookie) return result(401);
  try {
    // For logout only: authenticate the current cookie independently of any
    // in-flight or failed history request. No progress rows are read here.
    if (new URL(request.url).search === "?binding=1") {
      if (request.headers.get("X-KZ-Intent") !== "signout") return result(403);
      const nonce = request.headers.get("X-KZ-Nonce");
      if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(nonce || "")) return result(400);
      const context = await readUC(cookie, "learning-operations?context=1");
      if (context?.schemaVersion !== "bdfz-learning-operation-v1"
          || !/^[a-f0-9]{64}$/.test(context.scope)) return result(401);
      // Separate from the hold itself: a late answer cannot recreate a cleared
      // hold or authorize recovery for another logout. No account data here.
      const response = result(200);
      const proof = nonce + "." + await sessionLabel(cookie);
      response.headers.set("Set-Cookie", "__Host-kz-reading-proof=" + proof + "; Path=/; Secure; SameSite=Strict");
      return response;
    }
    if (!await matchesReader(request, cookie)) return result(409);
    const session = await sessionLabel(cookie);
    const prior = request.headers.get("X-KZ-Signout");
    if (prior !== null && (!/^[a-f0-9]{64}$/.test(prior) || prior === session)) return result(409);
    const data = await readUC(cookie, "progress?site=kz");
    if (!data) return result(401);
    if (!Array.isArray(data.items)) return result(503);
    return result(200, data.items.filter(row => row?.siteKey === "kz" && row.itemType === "chapter")
      .map(({ siteKey, itemKey, itemType, state, meta, progressPercent }) =>
        ({ siteKey, itemKey, itemType, state, meta, progressPercent })), session);
  } catch {
    return result(503);
  }
}
