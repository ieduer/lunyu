// Only the UC session for this request may authorize the lookup and completion.
export function sessionCookie(request) {
  const matches = (request.headers.get("Cookie") || "").split(";")
    .map(value => value.trim()).filter(value => value.startsWith("bdfz_uc_session="));
  return matches.length === 1 && /^bdfz_uc_session=[^;\s]{1,4096}$/.test(matches[0]) ? matches[0] : "";
}

export async function readUC(cookie, path) {
  const response = await fetch("https://my.bdfz.net/api/" + path, {
    headers: { Cookie: cookie, Accept: "application/json" }, redirect: "manual",
  });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error("reader unavailable");
  return response.json();
}

export async function matchesReader(request, cookie) {
  const expected = request.headers.get("X-KZ-Scope");
  if (!/^[0-9a-f]{64}$/.test(expected || "")) return false;
  const result = await readUC(cookie, "learning-operations?context=1");
  return result?.schemaVersion === "bdfz-learning-operation-v1" && result.scope === expected;
}
