#!/usr/bin/env node

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { onRequestPost } from "../functions/api/learning/complete.js";
import { onRequest as readProgress } from "../functions/api/learning/progress.js";
import { onRequestGet } from "../functions/api/learning/health.js";

const manifest = JSON.parse(readFileSync(new URL("../data/learning-manifest.json", import.meta.url)));
const item = manifest.items[0];
const scope = 'a'.repeat(64);
const readerContext = { schemaVersion: 'bdfz-learning-operation-v1', scope };
const session = { authenticated: true, user: { slug: 'fixture' } };
globalThis.fetch = async (url, init) => {
  assert.equal(init.redirect, 'manual');
  assert.equal(init.headers.Cookie, 'bdfz_uc_session=redacted-test-value');
  if (url === 'https://my.bdfz.net/api/session') return Response.json(session);
  assert.equal(url, 'https://my.bdfz.net/api/learning-operations?context=1');
  return Response.json(readerContext);
};
const calls = [];
const healthCalls = [];
const manifestDigest = `sha256:${manifest.resourceKeySha256}`;
const sourceDescriptor = {
  sourceSiteKey: "kz",
  manifestVersion: manifest.manifestVersion,
  manifestDigest,
  itemCount: manifest.itemCount,
  loaderContractVersion: "source-rpc-annotation-v1",
};
const sourceReceipt = {
  ok: true,
  status: "active",
  ...sourceDescriptor,
};
const env = {
  ASSETS: {
    fetch: async () => new Response(JSON.stringify(manifest), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  },
  GROWTH_EVIDENCE: {
    recordCompletion: async (...args) => {
      calls.push(args);
      return {
        ok: true,
        sourceSiteKey: "kz",
        resourceKey: item.resourceKey,
        manifestVersion: manifest.manifestVersion,
        resourceVersion: "sha256:test",
        recorded: true,
      };
    },
    getSourceReceipt: async (descriptor) => {
      healthCalls.push(descriptor);
      return sourceReceipt;
    },
  },
};

const request = new Request("https://kz.bdfz.net/api/learning/complete", {
  method: "POST",
  headers: {
    "content-type": "application/json",
    Origin: "https://kz.bdfz.net",
    Cookie: "bdfz_uc_session=redacted-test-value", "X-KZ-Scope": scope,
  },
  body: JSON.stringify({
    resourceKey: item.resourceKey,
    manifestVersion: manifest.manifestVersion,
    eventNonce: "kz-test-event-00000001", expectedOwner: "fixture",
    completionKind: "annotation_revealed",
  }),
});
const response = await onRequestPost({ request, env });
assert.equal(response.status, 200);
assert.equal((await response.json()).sourceSiteKey, "kz");
assert.equal(calls.length, 1);
assert.equal(calls[0][0], "bdfz_uc_session=redacted-test-value");
assert.deepEqual(calls[0][1], {
  resourceKey: item.resourceKey,
  manifestVersion: manifest.manifestVersion,
  eventNonce: "kz-test-event-00000001",
  completionKind: "annotation_revealed",
});

const unknown = await onRequestPost({
  request: new Request("https://kz.bdfz.net/api/learning/complete", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      Origin: "https://kz.bdfz.net",
      Cookie: "bdfz_uc_session=redacted-test-value", "X-KZ-Scope": scope,
    },
    body: JSON.stringify({
      resourceKey: "chapter-99999",
      manifestVersion: manifest.manifestVersion,
      eventNonce: "kz-test-event-00000002",
      completionKind: "annotation_revealed",
    }),
  }),
  env,
});
assert.equal(unknown.status, 404);
assert.equal(calls.length, 1);

const missingSession = await onRequestPost({
  request: new Request("https://kz.bdfz.net/api/learning/complete", {
    method: "POST",
    headers: { "content-type": "application/json", Origin: "https://kz.bdfz.net" },
    body: JSON.stringify({
      resourceKey: item.resourceKey,
      manifestVersion: manifest.manifestVersion,
      eventNonce: "kz-test-event-00000003",
      completionKind: "annotation_revealed",
    }),
  }),
  env,
});
assert.equal(missingSession.status, 401);
assert.equal(calls.length, 1);

const selfReportedScore = await onRequestPost({
  request: new Request("https://kz.bdfz.net/api/learning/complete", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      Origin: "https://kz.bdfz.net",
      Cookie: "bdfz_uc_session=redacted-test-value", "X-KZ-Scope": scope,
    },
    body: JSON.stringify({
      resourceKey: item.resourceKey,
      manifestVersion: manifest.manifestVersion,
      eventNonce: "kz-test-event-00000004",
      completionKind: "annotation_revealed",
      score: 100,
    }),
  }),
  env,
});
assert.equal(selfReportedScore.status, 400);
assert.equal(calls.length, 1);

const crossOrigin = await onRequestPost({
  request: new Request("https://kz.bdfz.net/api/learning/complete", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      Origin: "https://example.invalid",
      Cookie: "bdfz_uc_session=redacted-test-value", "X-KZ-Scope": scope,
    },
    body: JSON.stringify({
      resourceKey: item.resourceKey,
      manifestVersion: manifest.manifestVersion,
      eventNonce: "kz-test-event-00000005",
      completionKind: "annotation_revealed",
    }),
  }),
  env,
});
assert.equal(crossOrigin.status, 403);
assert.equal(calls.length, 1);

const health = await onRequestGet({
  request: new Request("https://kz.bdfz.net/api/learning/health"),
  env,
});
assert.equal(health.status, 200);
assert.deepEqual(await health.json(), { ok: true, ...sourceDescriptor, receipt: sourceReceipt });
assert.deepEqual(healthCalls, [sourceDescriptor]);

for (const [field, value] of [
  ["ok", false],
  ["status", "inactive"],
  ["sourceSiteKey", "shi"],
  ["manifestVersion", "kz-stale"],
  ["manifestDigest", "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],
  ["itemCount", manifest.itemCount - 1],
  ["loaderContractVersion", "source-rpc-stale-v1"],
]) {
  const mismatchHealth = await onRequestGet({
    request: new Request("https://kz.bdfz.net/api/learning/health"),
    env: {
      ...env,
      GROWTH_EVIDENCE: {
        ...env.GROWTH_EVIDENCE,
        getSourceReceipt: async (descriptor) => {
          assert.deepEqual(descriptor, sourceDescriptor);
          return { ...sourceReceipt, [field]: value };
        },
      },
    },
  });
  assert.equal(mismatchHealth.status, 503, `${field} mismatch must fail closed`);
  assert.deepEqual(await mismatchHealth.json(), {
    ok: false,
    sourceSiteKey: "kz",
    error: "receipt mismatch",
  });
}

let invalidManifestRpcCalls = 0;
const invalidManifestHealth = await onRequestGet({
  request: new Request("https://kz.bdfz.net/api/learning/health"),
  env: {
    ...env,
    ASSETS: {
      fetch: async () => new Response(JSON.stringify({ ...manifest, itemCount: manifest.itemCount + 1 })),
    },
    GROWTH_EVIDENCE: {
      getSourceReceipt: async () => {
        invalidManifestRpcCalls += 1;
        return sourceReceipt;
      },
    },
  },
});
assert.equal(invalidManifestHealth.status, 503);
assert.equal(invalidManifestRpcCalls, 0, "invalid local manifest must not activate the source");



// Synthetic sessions. UC still authenticates first. Renewal is not a new login.
let readerCalls = 0;
let authenticated = true;
globalThis.fetch = async (url, init) => {
  assert.equal(init.redirect, "manual");
  assert.equal(init.headers.Cookie.includes("unrelated"), false);
  if (!authenticated) return Response.json({}, { status: 401 });
  if (url.endsWith("/learning-operations?context=1")) return Response.json(readerContext);
  assert.equal(url, "https://my.bdfz.net/api/progress?site=kz");
  readerCalls++;
  return Response.json({ items: [{siteKey: "kz", itemKey: "chapter-1", itemType: "chapter"}, {siteKey: "other"}] });
};
const load = (sid, iat, prior) => {
  const encoded = Buffer.from(JSON.stringify({v: 2, sid, iat})).toString("base64url");
  const headers = { Cookie: "unrelated=1; bdfz_uc_session=" + encoded + ".fixture", "X-KZ-Scope": scope };
  if (prior) headers["X-KZ-Signout"] = prior;
  return readProgress({request: new Request("https://kz.bdfz.net/api/learning/progress", {headers})});
};
const family = "c".repeat(64);
const firstReader = await (await load(family, 1)).json();
assert.match(firstReader.session, /^[a-f0-9]{64}$/);
assert.notEqual(firstReader.session, family);
assert.equal(firstReader.items.length, 1);
assert.equal((await load(family, 2, firstReader.session)).status, 409);
assert.equal((await load(family, 2, "bad")).status, 409);
assert.equal(readerCalls, 1);
const nextReader = await (await load("d".repeat(64), 3, firstReader.session)).json();
assert.notEqual(firstReader.session, nextReader.session);
assert.equal(nextReader.items.length, 1);
const nonce = crypto.randomUUID();
const bind = (id) => readProgress({ request: new Request("https://kz.bdfz.net/api/learning/progress?binding=1", {
  headers: { Cookie: "bdfz_uc_session=" + Buffer.from(JSON.stringify({v: 2, sid: family})).toString("base64url") + ".fixture",
    "X-KZ-Intent": "signout", "X-KZ-Nonce": id },
}) });
assert.equal((await bind("bad; Path=/")).status, 400);
const binding = await bind(nonce);
assert.deepEqual(await binding.json(), { items: [] });
assert.equal(binding.headers.get("set-cookie"),
  "__Host-kz-reading-proof=" + nonce + "." + firstReader.session + "; Path=/; Secure; SameSite=Strict");
assert.equal(readerCalls, 2);
authenticated = false;
const denied = await bind(crypto.randomUUID());
assert.equal(denied.status, 401);
assert.equal(denied.headers.has("set-cookie"), false);
assert.equal((await load("e".repeat(64), 4, firstReader.session)).status, 409);
assert.equal(readerCalls, 2);
process.stdout.write("kz growth evidence function tests passed\n");
