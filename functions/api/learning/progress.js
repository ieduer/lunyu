import { matchesReader, readUC, sessionCookie } from "../../_shared/kz-reader.js";

function result(status, items = []) {
  return Response.json({ items }, { status, headers: { "Cache-Control": "private, no-store" } });
}

// UC progress rows have no owner field. Bind them to the same cookie as the scope check.
export async function onRequest({ request }) {
  if (request.method !== "GET") return result(405);
  const cookie = sessionCookie(request);
  if (!cookie) return result(401);
  try {
    if (!await matchesReader(request, cookie)) return result(409);
    const data = await readUC(cookie, "progress?site=kz");
    if (!data) return result(401);
    if (!Array.isArray(data.items)) return result(503);
    return result(200, data.items.filter(row => row?.siteKey === "kz" && row.itemType === "chapter")
      .map(({ siteKey, itemKey, itemType, state, meta, progressPercent }) =>
        ({ siteKey, itemKey, itemType, state, meta, progressPercent })));
  } catch {
    return result(503);
  }
}
