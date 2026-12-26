## 2026-12-26T08:00:17.425376Z · Account-specific reading progress and pending chapter completion

This supersedes prior device-wide progress fallback and automatic queue replay instructions. GET /api/learning/progress verifies the UC scope with the same request cookie used for KZ chapter rows. Completion checks the reader before the source RPC. Projections supply expectedOwner. Unidentified v1 entries stay intact. A v2 retry is bound to owner, manifest and chapter and reuses the original event only on explicit retry. KZ disables legacy SDK queue auto-flush. Keep the learning journal and pending chapter retries separate.

The native widget initiates logout immediately. KZ masks progress and retries across tabs in the same event and sends an independent keepalive GET to /api/learning/progress?binding=1. Its host-only comparison cookie is valid only for that random signout identifier. Recovery requires an observed guest session or a verified UC v2 family distinct from the one bound to that identifier. If binding and confirmation both fail, keep progress hidden until a guest session is observed. Closing the tab immediately can cancel the native logout before delivery. Never replay it automatically or assume revocation from a hidden page. Never infer ownership from an elapsed time or a name. In a UC session-format change revalidate renewal and fresh-login behavior before promotion.

The same demo account returned matching chapter rows on initial open, reopen and return. The title and menu were checked at 390 and 1200 CSS pixels, including the older page at logout. The UC logout succeeded and both pages confirmed guest status. The concurrent optional comparison request returned 401. No authorization was inferred from that response. Account switching, interrupted confirmation, local storage refusal, rate limiting and completion were exercised only with synthetic data. No live study write or scoring test. Cumulative login/logout allowance exhausted.

Accepted bbeaea64 on Pages 651f556f-deb5-4e87-8b64-f8785343a8eb at 2026-12-26T08:00:17.425376Z UTC. [Public note](https://status.bdfz.net/?update=20261226-kz-reading&revision=1#updates). Local evidence /Users/ylsuen/CF/_meta/reports/private/evo27-kz-20261226/REPORT.md. Rollback to Pages 703dd696-0855-411a-b672-415c2fdadb60 (0b1fcf59) preserves forward data. It also reintroduces the previous shared-device risk. Keep all stored history.

## 2026-11-21 Corpus corrections through a ledger (lunyu-corpus-20261121)

- `data/dialogues.json` is the shared corpus for ly.bdfz.net (`content/source-lock.json`), Weibian (`content/source-input-lock.json`) and, through Weibian's bundle, Fuzi. Change its content only together with `data/edition-corrections.json`: one entry per exact substring replacement in one text/translation/annotations field of one row, each checked against the printed edition. `scripts/test_chapter_catalogue.mjs` reverts the ledger and requires the previous accepted bytes (`baseSha256`) and the accepted content digest; the ledger's `resultSha256` must equal the corpus.
- A content change moves `data/learning-manifest.json` `sourceSha256` only (run `npm run build:learning-manifest`); `manifestVersion`, resource keys, 541/163 and the UC handshake stay the same, so the UC manifest procedure does not apply. Learning captures record `kz-79b9c5647108bc9b:<corpus sha>` as their version.
- For the next correction, extend the ledger against the current `baseSha256` (or start a new ledger whose base is the current corpus and list the old one in the consumers' `previous`), then release consumers in order: KZ, ly (sync + bank-refresh contexts + atlas), then Weibian (new bundle, device gates) and Fuzi.
- Accepted 2026-11-21: source `0b1fcf5`, Pages `703dd696`, effective 04:45:16Z; rollback `63a8a6de` (`69ed09e`). Evidence `CF/_meta/reports/operations/lunyu-corpus-20261121/release/kz/`.

## 2026-11-18 AI answers through the gateway's credit lanes (sites-three-tier-20261118)

This section supersedes earlier statements in this file about how the page reaches the AI gateway and how long it waits.

- Accepted: source `69ed09e` on `main`, Pages deployment `63a8a6de-ad93-47d8-8671-36262824e08a`, effective 2026-11-18T10:29:11Z. Rollback: Pages rollback to 3c03c0d1 (source 6f56a44).
- Before: the site called `https://ai.bdfz.net/` from the browser and waited 30 s; only the free Gemini pool could answer (no caller credential).
- Now: `functions/api/ai.js` is the verified gateway caller `kz.bdfz.net`. It accepts a same-origin POST, builds the gateway request on the server (`chat`; no model, tools or generation settings from the browser), runs the per-client rate guard `functions/_shared/ai-rate-guard.js` before every model request (ten requests per clock minute per hashed client address; refuses with 503 when its KV binding is missing or failing), calls the gateway through the service binding and waits 65 s. The page waits 70 s. The waiting message and the page description say "AI" instead of "Gemini".
- Bindings: `wrangler.toml` (service `APIS`, KV `AI_RATE_KV`). KV namespace: shared `ai-rate-guard` (`88ca57c8cb534d539b959e29617e6fa6`), keys `ai-rate:<site>:<hash>:<minute>`, two-minute expiry. Secret `APIS_CALLER_TOKEN` on the Pages project (production only; never in this repository; private store name `KZ_APIS_CALLER_TOKEN`).
- Gateway side (APIS `1182b59`, version `4c5995f6`, 2026-11-18): `kz.bdfz.net` is in the credit lanes for chat, so an answer comes from Claude first, then OpenAI, then the paid Gemini tier, then the free pool; 300 paid attempts per UTC day. The caller is registered by a credential digest in the gateway secret `APIS_CALLER_TOKEN_HASH_ADDITIONS`; rotating the credential needs a gateway release (new digest) before the Pages secret and a redeploy.
- Operating notes: the guard counts per clock minute, so a burst across a minute boundary can reach twice the limit. A preview deployment has no caller secret and answers 503 `AI_GATEWAY_UNAVAILABLE`.
- Tests: `scripts/test_ai_route.mjs` (part of `npm test`, which the guarded build runs). Acceptance: one real answer by claude-sonnet-5-5 and the eleventh request of a minute refused with 429. Evidence: `/Users/ylsuen/CF/_meta/reports/operations/sites-three-tier-20261118/sites/kz/`. Public update: `20261118-kz-gk-hlm-claude-first`.

## 2026-10-26 — Captures at page load or after a window focus wait for their owner (task `learning-scope-kz-hlm-20261026`)

The shared `assets/js/learning-records.js` has no recorder scope at page load and right after a window `focus` (its handler calls `invalidate()` then `resume()`). Every KZ capture read `KzLearningRecords.scope` synchronously, so in those moments rows went to IndexedDB `bdfz-learning-capture-v1` with `scope: null` and, by design, never reached User Center. Live repro on 492e9e9 (owner signed in): the browser already held 4 ownerless `chapter.exposure` rows (one from that page load), and `focus` + `displayChapter(1)` / a draft in the same tick stored `chapter.open` and `draft.edit` with `scope: null`.

`captureLearningOperation()` now fixes content, `resourceVersion`, `occurredAt` and `operationId` at the action. Without an owner it waits with the bounded `readyCaptureScope()` (4 s, one shared wait, call order kept) and writes the owner back into the context, so an answer, its `ai.request` (still saved before the provider call) and the reply share it. A scope other than the one the page last recorded under (account switch) is not adopted; a signed-out reader stays unattributed after one session check. A message whose owner resolved late is owned in the conversation archive too. Rows already ownerless stay as they are. Tests: `scripts/test_capture_scope.mjs` (in `npm test`). `app.js?v=20261026-capture-scope`.

Accepted 2026-10-26: source `d3f343d376fa7b6f70b5c9e4af85dc3eeb7a367b`, Pages deployment `97ee4a3a-526f-4fa1-b1a4-93fc0dbdc6d9` (effective 13:48Z) through the guarded native Git build; only `assets/js/app.js` and `index.html` changed, Functions inputs and project config unchanged. Rollback: promote `dcd7f439-3570-4d5a-b1d9-3edf3f33b9c6` (source `492e9e9`), code only; delivered rows stay. Signed-in owner acceptance (no AI request): 3 page-load exposures, the focus repro (`chapter.open` at the exact click time plus a draft) and a real first click in a fresh tab were owned and delivered; 0 new ownerless rows. Old-tab delayed replay, offline→reload, concurrent double flush and injected bfcache each delivered exactly once. Journal kz 15→25 rows, 0 duplicates, resourceVersion unchanged; progress unchanged. Status `20261026-kz-capture-attribution` r1. Evidence `/Users/ylsuen/CF/_meta/reports/operations/learning-scope-kz-hlm-20261026/release/kz/` (acceptance.json, public-verified.json, real-path.json, accepted.json); receipt `reports/operations/shared_hub_changes/20261026-uc-kz-hlm-capture-ownership.json`.

## 2026-10-07 — Original-browser bookmark export candidate

The current local candidate starts from accepted69674ff and adds `/notebook-export.html` plus a footer link. It reads only this origin’s `lunyu_bookmarks` after an explicit click; preserves exact raw storage, duplicate/alias IDs and unbound ownership; previews locally; and downloads only after confirmation plus a fresh unchanged-source check. It makes no network/model/learning request and never mutates storage. The page uses handbook paper/ink, keyboard-accessible44px controls and full raw-text viewing. Original reader, account, recordings, content and all historical data remain unchanged.

The export is consumed by the serial31 native notebook importer; both keep historical ownership unverified and never create grades. Three focused serialization/privacy checks pass; source-export/browser and production acceptance remain pending. Registered publisher/target/rollback rules remain in force, and no deployment has occurred for this candidate. Canonical dirty documents remain untouched. Older acceptance below remains dated history.

## 2026-09-25 — Detailed learning capture candidate, not deployed

The task-owned candidate preserves complete source operations and account ownership. Its shared capture wrapper now resumes both durable queues after persisted page return, online reconnect and focus without resetting the bounded automatic retry budget; the script cache version changed with it. Unknown and other-account originals are never reassigned. Existing scoring/content/completion contracts remain unchanged.

Leaf publication and real leaf acceptance follow UC core acceptance and this week's observed activity order. Current source, core readiness, ownership and remaining full-site/report work: `/Users/ylsuen/CF/reports/operations/learning-records-validity-20260925/REPORT.md`. This candidate is not a production or full-coverage claim.

## 2026-09-25 — Unreleased detailed learning-record candidate

Append-only private journal, durable source capture and report extraction are under task-scoped validation. Existing scores and live releases are unchanged. Unconfirmed prelogin capture stays local and unowned; no later-account adoption. Exact candidate state, tests and unresolved production gates: /Users/ylsuen/CF/reports/operations/learning-records-validity-20260925/SUCCESSOR_PROGRESS.md. Do not call this candidate a deployed/full-coverage system.

## 2026-09-10 00:10Z — KZ published; UC candidate rejected and rolled back

Current UC production is `6cbc3f62-6440-4d44-a3fa-36be924580e6@100`, deployment `16ee1ac9-2e67-4ec9-b13b-0b90751a9b8c`. Candidate `db98888d-6b08-412f-a698-2c0ec5f7e99c` is excluded from active traffic. PR99 merged source `cc9c58b42fc78dc71a4820d09ac7c66827854176` contains the unaccepted opt-in finite rate-limit result; a later release from main must explicitly account for this unpublished runtime change. Do not replay the terminal `rolled_back` controller journal.

KZ production is Pages `5bbcf259-b24d-421a-aea1-cf0d90627756`, source `45224a8a19193e1979e284d2703328eeb722e4f0`. Its leaf429 mapping and manual same-event recovery remain compatible with the restored UC. Rollback for this purpose is Pages `0001fce8-9002-4ed6-8d5e-be11200597bc`, source `cc5468b7ba1483d5d78f1e92458f57b0b0305b0a`; preserve forward D1 and browser history. A later documentation-only Git build may change the Pages ID: obtain its control-plane readback and compare the five runtime asset hashes with `kz-rate-limit-production-readback.json` before calling it equivalent.

Real owner actions: chapter194 at23:35:02Z committed through predecessor UC during0%; chapter195 at23:51:33Z committed through candidate UC at100%, with a125ms recorded terminal and exact platform request/trace join. My ordinary reload and visible195 card showed100% and one evidence. The195 normal AI proxy request returned200 and its callback completed; answer content was not retained, so semantic quality is not accepted. Do not replay either completed action. After UC rollback and ordinary reload, all7local marks,6KZ central stars, evidence references, scores and non-KZ projection hashes match the final candidate readback exactly. No learning record was removed or rewritten.

The100% gate failed: complete ABR1 telemetry contained67candidate invocations,0hard failures and one unexplained cookie-bearing `GET /api/progress`401 at23:53:36Z. Redacted Cookie values cannot establish the presence or validity of the UC session. Candidate causality and anonymous-request classification are both unproven; the auth gate was not waived. Stages0/1/5 passed independently; no100% acceptance receipt exists. The typed UC result is therefore not active. Natural429 recovery and causal online error reduction remain unaccepted; the historical missing-terminal cause and every other My/fleet purpose remain separate.

Evidence authority: `/Users/ylsuen/CF/_meta/reports/operations/.my-architecture-serial7-20260909`: `uc-kz-rate-limit-final-rejection.json`, `uc-kz-rate-limit-control.jsonl`, `uc-kz-rate-limit-browser-after-rollback.json`, `kz-rate-limit-final-rpc-proof.json`, `kz-rate-limit-final-ui.json`, `uc-kz-rate-limit-401-cookie-presence.json`. The149-relation schema2 receipt is `reports/operations/shared_hub_changes/2026-09-09-kz-rate-limit-recovery.json`. Retain_hot with ownercodex-my-architecture-serial7, review2026-09-16; this review date is not deletion authority. Restore source through the existing private Git object stores into an absent registered worktree, never a duplicate clone. No-new-capability decision and code/test details follow.

## Historical prepublication specification and local verification — superseded by current outcome above

Purpose `20260909-kz-rate-limit-recovery` is independent of the accepted catalogue correction and the still-open fleet goal. Both current UC6cbc exceptions at12:31:34/42Z were authenticated KZ minute-limit rejections with complete terminal diagnostics. Exact trace joins are in `uc-kz-rpc-rejection-classification.json`; this does not establish the historical missing-terminal root cause.

The actual KzGrowthEvidence caller can opt into a finite429 result using `typedCompletionRateLimit:true`. Other callers, old KZ requests without opt-in, success receipts and unexpected errors retain their behavior. No rate cap, schema, identity, score, resourceKey, source activation, corpus or evidence is changed. KZ maps both the finite result and predecessor's fixed rate errors to429 with a bounded Retry-After. Manual retry uses the same event nonce after same-tab reload; opening a pending chapter restores the button. Waiting and reopening send no completion request. Source rejection writes no My projection. Partial central synchronization remains visibly retryable. No automatic retry, AI retry or stored credentials.

Verified Node24.18.0: UC89 focused tests and growth checks;616 ordinary tests pass;60 support pass/one existing skip; strict4422218-byte build SHA256 `5569a84e328ef95e9af665dd833805fc0794ec7fe48304119c29566dc022c8be`. KZ full `npm run check` passes including7 new recovery tests and all existing catalogue/contract checks. Two current runtime-byte pins were updated only after exact all-other-index-byte and scoring/auth/registry/transaction comparisons; immutable historical candidate sources were not changed. Local verification is not production or real-user acceptance.

Current production and rollback for this repair: UC `6cbc3f62-6440-4d44-a3fa-36be924580e6@100`, deployment `290511ed-7cf0-4ef5-9e03-7e866b06b9e0`; KZ Pages `0001fce8-9002-4ed6-8d5e-be11200597bc`, source `cc5468b7ba1483d5d78f1e92458f57b0b0305b0a`. Preserve forward D1/browser history and all bindings during either code rollback. Do not use earlier catalogue rollback anchors for this new purpose. Fresh readback23:19/23:21Z:149 hub relations,100 Workers,39 Pages; KZ production and preview both bind only GROWTH_EVIDENCE→bdfz-user-center/KzGrowthEvidence. Git main push triggers KZ production; branch push triggers preview. Do not add a second publisher.

Release sequence: clean published UC main with reviewed private control, exact0/1/5/100 stages and same-candidate checks; KZ branch preview static/source checks followed by reviewed main push and exact Pages readback. Both source versions interoperate during rollout and rollback. Actual normal annotation→source receipt→My projection→ordinary reload must still be measured. Do not manufacture a minute-limit burst or use health200 as acceptance. Future natural429/error observation remains independently required for causal error-reduction claims.

Evidence authority: `/Users/ylsuen/CF/_meta/reports/operations/.my-architecture-serial7-20260909`, especially `uc-kz-rate-limit-fanout-reviewed.json`, `uc-kz-rate-limit-source-boundary-review.json`, `uc-kz-rate-limit-local-verification-v2.json`, `kz-rate-limit-full-check-v2.json` and `kz-rate-limit-production-preflight.json`. The collector completed its JSON but refused an existing predecessor Markdown name; the reviewed derivative documents this bounded local output error without overwriting historical evidence. E7 is retain_hot through review2026-09-16. One existing object store per repo; derivatives are registered in the root runtime manifest and removed after release recovery publication. No-new-capability: existing Workers RPC, Pages, sessionStorage and fixed status responses; no new dependency, cost tier, capability, credential or remote data resource.

## 2026-09-09 — KZ data repair and My acceptance completed for this scope

Codex owns `20260909-kz-progress-identity`, `20260909-kz-catalogue-compatibility` and the separate central-label transaction `20260909-uc-kz-catalogue-presentation`. The paused Claude KZ investigation had not changed corpus/code. Claude should use this record before resuming and must not delete or renumber legacy chapters.

Accepted functional KZ release: Pages `70e81a38-db84-4afd-9eb9-565954830742`, source `235715c71484c852e0898061f211c9627a7610e3`. Immediate leaf rollback: Pages `22a5e555-b804-4b58-a988-7d4274cd575a`, source `cf5aeffe3dfb3f3dfc2b28e521d015866148b20d`. A later documentation-only Pages build must preserve all runtime asset hashes; its exact control-plane readback is recorded in the root evidence/ledger and current local state. Never infer a live deployment ID from a Git commit alone.

The repair preserves all541 numericIDs in originalorder and all1623 text/translation/annotation values. It corrects297 titles and declares29 display aliases: menus and random selection show512 canonical entries, while old29 IDs remain loadable and separately identifiable. It also restores savedread markers when menus are created and reads server progress from `meta`. No local or central history was cleared, renumbered or converted to another resourceKey. Genuine equaltext at different coordinates remains separate.

Current admission remains `kz-79b9c5647108bc9b`, itemCount541, resourceKeySha256 `79b9c5647108bc9be8fea0f23e9585cff24e0083e70cadbaf52629e54fdfe6ca`, threshold163. CorpusSHA256 `8c9ebc18d6c6f0c156cad89aaab89f6a413cab0f9b2fa2fa7b65ac2b0d4400b1`; manifestfileSHA256 `8c54750308b3d05b931e4eeff557536610cce07da98f8e8134c514c629cf2048`. `sourceSha256` is provenance for the changed content bytes; it is not this current stable admission-key digest. Do not reuse this conclusion blindly for YW's different evidence contract.

Real authenticated acceptance passed. Original539/540/541 history survived the progress repair; chapter539 normal completion reached My and bothsites afterreload. The later genuine193 normalannotation action produced source200 and normalcoupledAI200 at07:48Z; no syntheticcompletion or oldrecord replay. Originalfour localIDs retained their exacthash, and adding193 yieldedfive. After the separate UC0/1/5/100 release and ordinary09:15 reload, allfour central evidence identities/references/counts/progress/timestamps and completeownerscore remainexact. My displays 泰伯8.5 and 堯曰20.1/20.2/20.3; the visible193card hasonequalifiedevidence and100% progress. UC currentacceptedruntime is `6cbc3f62-6440-4d44-a3fa-36be924580e6@100`, deployment `290511ed-7cf0-4ef5-9e03-7e866b06b9e0`, source3adc9ac, separateUCrollbacka66. Its snapshot changed onlytitles/groups; all541 identities and scoring remainfixed.

Changed KZ source/test files: `data/dialogues.json`, `data/learning-manifest.json`, `assets/js/app.js`, `scripts/build_learning_manifest.mjs`, `scripts/test_progress_restore.mjs`, `scripts/test_chapter_catalogue.mjs`, `package.json`. Source gates passed19namedtests plus3existing assertion suites,22corpus and15manifest negativecases; rootchecked every541completionmetadata contract and1623 unchangedcontent values. Run the eightpoint `docs/VERIFICATION_STANDARD.md`. PinNode24.18.0; no new capability, dependencyinstall, credentials, notification or source/backend binding change.

Evidence authority: `/Users/ylsuen/CF/_meta/reports/operations/.my-architecture-serial7-20260909`; see `kz-catalogue-production-readback.json`, `kz-catalogue-real-source-result.json`, `kz-catalogue-preserved-history.json`, `uc-kz-title-stage-100-acceptance.json` and `uc-kz-title-ui-baseline-adjudication.json`. Ownercodex-my-architecture-serial7, retain_hot, review2026-09-16. The privateoriginal UIbaseline hashed empty hidden text and is explicitly invalid for referenceidentity; authenticated08:22baseline plus actualnonempty09:15UI prove preservation. The failed/lagging telemetry and browser-recovery records remain available. Repositorysource is recoverable from the sole existingGit objectstore with `git worktree add --detach <ABSENT_REGISTERED_WORKTREE> 235715c71484c852e0898061f211c9627a7610e3`, followed by pinnedmanifest/test/hash checks; preserve forward learnerrecords when rolling back code.

Separate unfinished purposes: APISprimarytimeouts andslot6 isolation; current541/163 centralassessment versus512displayentries and separatelycreditablelegacyaliases; originalUCmissingterminal and otherMy/fleet incidents. A single normalAI200 does not prove providerpool recovery. This record closes the scoped title/duplicate-display/progress defect, not those independent policies or the overall task. Claude's otherwork should be taken over only under the user's remaining quota condition, after the overall My/fleet goal.

## Historical entries (superseded where they conflict with the current entry)

## 2026-09-09 — Catalogue compatibility repair ready for staged release

Ownercodex-my-architecture-serial7; change20260909-kz-catalogue-compatibility. Live predecessor is Pages22a5e555-b804-4b58-a988-7d4274cd575a / sourcecf5aeffe3dfb3f3dfc2b28e521d015866148b20d, also the immediate rollback for this data/presentation repair. The earlier progress-restoration release remains accepted. This catalogue version is not yet deployed.

The corpus retains all541 original numeric IDs in original order and all1623 text/translation/annotation values. Correct297 display titles, including chapter193→泰伯8.5; add29 explicit displayAliasOf links for actual duplicate coordinates. Navigation and random selection show512 canonical entries; legacy29 IDs remain loadable and old local/central evidence is retained. Restoring a legacy alias may select its canonical display entry, but never writes a new canonical completion or transfers credit. Equal text at different legitimate coordinates, including3/493, stays separate.

Current User Center admission remains manifestVersionkz-79b9c5647108bc9b, resourceKeySha25679b9c5647108bc9be8fea0f23e9585cff24e0083e70cadbaf52629e54fdfe6ca, itemCount541 and threshold163. SourceSha256 changes to8c9ebc18d6c6f0c156cad89aaab89f6a413cab0f9b2fa2fa7b65ac2b0d4400b1 because titles/aliases changed; it is provenance, not this admission-key digest. Manifest fileSHA8c54750308b3d05b931e4eeff557536610cce07da98f8e8134c514c629cf2048. Central static presentation titles may remain historical; no central snapshot rewrite is included. The central541 denominator and separately creditable legacy alias IDs remain an explicit independent policy issue, not silently changed to512.

Independent root review checks all541 actual SDK completion metadata objects against currentUCstaticresources and exactsourcehandler fixtures, with1623 unchangedcontent comparisons and29explicit aliases; allpass withzero network/studentwrites. Existing pinnedNode24.18 checks:19namedtests plus3existingassertion suites,22corpus and15manifest negativecases passed. Four source hashes still match reviewed E7/kz-data-root-review.json after the YW incident pause. These are source readiness, not production acceptance.

Release: publish the tested branch codex/kz-catalogue-compatibility-20260909, verify exact Pages preview, then publishmain after source/config/rollback gates. Fresh07:30Z project readback now lists GROWTH_EVIDENCE on both production and preview; the earlier04:29Z preview inventory had none. This is current configuration evidence, not authenticated preview acceptance. Pages preview does not share the normal bdfz.net login origin; real central acceptance remains on the actual product path. Production will verify preserved owner storagehash (fourstoredIDs,1a79664b1ad331a835e771c571a0e96bc25081a5c6375a989e1e635d2b2ffcf0), visible old readmarkers, a genuine new normalreading→My→reload, correctedmenu/legacyalias behavior and unchanged541contract. Do not replay prior539/540/541 completions. The existing normalannotationbutton necessarily starts the sharedAI request after sourcecompletion; acceptance must observe that genuine behavior (at most3existingproductattempts), without intercepting it or manufacturing a sourcewrite. It is not a separate operational/model probe. Existing APIS503/timeouts andslot6 admission issue remain independentlyopen.

Source/test changes are data/dialogues.json, data/learning-manifest.json, assets/js/app.js, scripts/build_learning_manifest.mjs, scripts/test_progress_restore.mjs, scripts/test_chapter_catalogue.mjs andpackage.json. Backendfunctions/identity/APIS/cookies/registration/Appbridge/credentials unchanged. CAPABILITY_FIT=no-new-capability. Source and build inputs remain Git-backed under ieduer/lunyu; recover predecessor into an absent manifest-registeredworktree with `git worktree add --detach <ABSENT_WORKTREE> cf5aeffe3dfb3f3dfc2b28e521d015866148b20d`, then runpinnedNodechecks and verifythe recordedcorpus/manifest before release. No D1/KV rewrite or datarestore is needed or authorized.

Evidence authority `/Users/ylsuen/CF/_meta/reports/operations/.my-architecture-serial7-20260909`: kz-data-implementation.json, kz-data-root-review.json, kz-catalogue-fanout-freeze.json andkz-catalogue-preflight-current.json. Source/evidence retain_hot, ownerroot, review2026-09-16 until acceptedrecovery/supersedingrecord; no deletion atreviewdate. Existingworktree isroot-owned derivative with exactcleanup pending. Canonicalabf77e8 and dirtymanuals arepreserved; releasebranch/sourcepins arecurrent authority.

Claude takeover: do not delete duplicates, renumberresource IDs, overwrite progress or change541/163 to512. This implementation corrects display data while retaining learning identity. Update this note with deployedversion andactualhistoryreadback before any further corpuswork. The earlier dated proposal below is historical; the implemented choice retains541rawrows with29aliases, rather than deleting rawrows.

## 2026-09-09 04:50Z — KZ reading restoration accepted; separate data and provider issues open

Production Pages `22a5e555-b804-4b58-a988-7d4274cd575a`, runtime source `cf5aeffe3dfb3f3dfc2b28e521d015866148b20d`, exact app SHA256 `205006667da7a191455b61ebc29d0113cf54d84a8b5348fb73a1cd9cfe2e94b2`. Production binding/date and all541 corpus/manifest identities are unchanged. Immediate code rollback is Pages `9d181d0a-60cb-463d-8421-594ed2c0eea9`; preserve actual owner forward evidence.

The prior owner20.2/20.3 records remained complete in My, and both menu markers now restore after reload. One new normal owner annotation reveal for public20.1 / immutable `chapter-539` returned an exact source receipt (HTTP200, ok, kz, expected resource and manifest). My post-reload cards increased10→11, KZ2→3; selected20.1 has1 qualified `site_progress / authenticated_product_activity` reference and100% completion. KZ post-reload539/540/541 markers all true. Passive observer removed by reload. This specific source completion → central projection → both reload path passes; no replay, synthetic completion, credential change or message/notification was used. Note: E6's public-coordinate label chapter-20.2 corresponds to immutable chapter-540; do not reuse that label as an API key.

The same ordinary AI interaction first returned503 and then200 after the product's automatic retry. Fresh APIS diagnostics show primary3.6 timeout, then slot6 fallback401; retry used a different fallback key. This is an unresolved real provider-path error, not a green full-product/fleet conclusion. Whole My/fleet objective remains incomplete. Next independent action isolates slot6; KZ title normalization and29 display-only aliases remain unapplied, with central541/163 policy frozen. Read docs/CODEX_KZ_DATA_TAKEOVER_20260909.md before Claude resumes.

Evidence: `/Users/ylsuen/CF/_meta/reports/operations/.my-architecture-serial7-20260909/` (`kz-production-readback.json`, `kz-new-source-receipt.json`, `my-kz-qualified-evidence.json`, `kz-postreload-completion.json`, `kz-new-product-result.json`, `kz-apis-503-investigation.json`). Owner `codex-my-architecture-serial7`; retain_hot until accepted recovery/superseding evidence, review2026-09-16 is not deletion authority. Canonical main remainsabf77e8 plus prior dirty manuals at this boundary; published runtime branch/main remote arecf5aeff. The registered release worktree holds source plus followup docs; reconcile canonical without erasing prior serial6 notes after the independent release.

# AI 论语 operations

## Serial6 closeout — current scoped facts

2026-09-09 serial6 real reading acceptance: PARTIAL / not end-to-end accepted. One normally authenticated owner annotation reveal for public chapter20.2 returned the ordinary product explanation. My reload increased evidence cards9→10 and KZ1→2, showing20.2 with1qualified authenticated-product progress reference and100% completion. Source read marker was true before reload but remained false after reload and its progress request. The scoped observer did not capture the completion response; no exact source receipt/HTTP result is claimed and no retry was submitted. E6/reading-acceptance-result.json preserves aggregate/hash evidence; no identity/content/credentials retained. Next task must diagnose source progress restoration without replaying the completion. Existing owner forward history is retained; no runtime or data rollback was performed. Fresh Pages production9d181d0a-60cb-463d-8421-594ed2c0eea9/sourceabf77e8c014bc182d7793a3ada8cfefb2c394bab; UC a66ddefa100 unchanged. Previous seven synthetic/bounded acceptance scenarios remain historical separate facts.

Evidence root: `/Users/ylsuen/CF/_meta/reports/operations/.my-architecture-serial6-20260909`; owner `codex-my-architecture-serial6`, retain_hot for serial continuation, review2026-09-16 is not deletion authority. Existing prior dirty source/documentation remains preserved below.


## 2026-09-08 12:44 UTC — UC diagnostic dependency accepted

The shared UC diagnostic release is now `a66ddefa-124a-40af-b8d9-2f0d7b97f955@100%`, deployment `91d3f9fa-8a57-4d23-9c30-91c87a688d39`, source `41212d1c0ce4cdd227c4e5bf90eba5648fa01e70`. This consumer's source/runtime configuration was not deployed by this transaction. Existing unrelated local changes are preserved.

Seven real authenticated Brave scenarios passed, including offline reload/reconnect, old-tab and BFCache recovery, partial batch retry recovery, concurrent same mutation, local storage failure, and source-to-central aggregate readback. The bounded YW lessonOpened interaction is non-scoring: exactly three source records and three central accepted deliveries, no logical duplicates, no added evaluator calls, transport-pending zero. KZ has exactly six phase2-canary progress rows and one monotonic terminal row. No learner-content export, notification or scoring mutation was performed.

Exact private proof: `/Users/ylsuen/CF/_meta/reports/operations/.my-architecture-serial5-20260908/activation-run3/ordinary-acceptance-result.json`, SHA256 `6b574183c248f051e01b6a02c25fbd0fe020501af3d4028b5c8f6ea4afbb0d5b`; seven-scenario log is adjacent. Retain_hot review 2026-09-15, owner codex-my-architecture-serial5. This is a completed one-shot acceptance; do not replay its canary identifiers. Existing source and unrelated pending learning/backup tasks remain governed by their own authorities.

Rollback only the shared UC code to `99dff8e0-347a-496d-803c-15f3c5c437d1@100%` after ownership verification; preserve current consumer deployment and D1 records. The transaction receipt is `/Users/ylsuen/CF/reports/operations/shared_hub_changes/2026-09-08-uc-source-activation-diagnosis.json`.

Last normalized: 2026-08-10 PDT
Owner: suen
Lifecycle: active
Data class: student_owned
Documentation status: generated from local source, Git/GitHub audit, project catalog, and live Cloudflare inventory; unresolved facts remain fail-closed.

## Quick start

- Canonical local path: `/Users/ylsuen/CF/lunyu`
- Git authority: `ieduer/lunyu`
- Current local branch/HEAD: `main` / `511174e109513b52f79e8750c4f1324bb0885e90`
- Runtime config: `lunyu/wrangler.toml` (name `lunyu`)
- Current state: [PROJECT_STATE.md](../PROJECT_STATE.md)
- Workspace resource routing: [project resource index](../../../../reports/operations/project_resource_index.md)
- Documentation standard: [project operations standard](../../../../runbooks/project_operations_documentation_standard.md)
- Production mutation is forbidden until exact owner, target, bindings, backup, verification, and rollback have fresh readback.

## Existing project documentation relationship

This `docs/OPERATIONS.md` is the single project-local operations entrypoint.
Existing detailed manuals remain authoritative annexes for their exact scope;
historical handovers and ledgers are evidence, not current state.

- No earlier operational handbook was detected.

## Project and runtime inventory

| Project ID | Runtime type | Resource | Domains |
| --- | --- | --- | --- |
| `kz-bdfz-net` | `pages` | `lunyu` | kz.bdfz.net |

Live Cloudflare matching is metadata-only and does not prove application health:

| Resource | Live type | Readback | Detail |
| --- | --- | --- | --- |
| `lunyu` | Pages | verified 2026-08-10 | production branch `main`; canonical deployment `0d4ee651-c763-409b-bd2e-b2a100eef110` |

## Authority and dependencies

- Project names: AI 论语
- Catalog owner: suen
- Data classes: student_owned
- Identity modes: central
- User Center required: true
- Pulse measurement: zone_host
- Runtime bindings: 0 names cataloged; names are intentionally omitted from this general handbook. Inspect the exact project config and live binding types under task-scoped authority.
- Shared User Center, APIS, nav, image, Pulse, App, clone-family, and VPS effects must be checked through workspace topic runbooks; this file does not weaken those gates.

## Resource location and restore

- Source authority: `/Users/ylsuen/CF/lunyu`; Git/GitHub authority above.
- External/local build inputs, archived paths, receipts, retention, and hydrate commands not stated below are `review_required` and block deletion.

Catalog backup evidence:
- Cloudflare immutable Pages deployments: current=497c8742-12f1-4c06-9918-d0d610a33632, previous=6ee7df3a-b683-4cf2-baf4-00b4bc44a370

Catalog restore evidence:
- restore code/assets by rolling back to production deployment 6ee7df3a-b683-4cf2-baf4-00b4bc44a370

Before deleting any local resource, satisfy the workspace path-preserving archive, remote readback, isolated restore, receipt, handbook, and project-state gates.

## Preflight and AI ownership

1. Read `/Users/ylsuen/CF/AGENTS.md`, this file, `PROJECT_STATE.md`, and linked annexes.
2. Inspect `git -C "/Users/ylsuen/CF/lunyu" status --short` when Git-backed.
3. Inspect recent `reports/agent_action_log.jsonl` ownership.
4. Resolve the exact source, Worker/Pages/VPS/App target, domains, bindings, data, and rollback live.
5. Append a scoped `start` row before the first mutation.
6. Preserve unrelated dirty work; never reset, clean, broad-checkout, or stash another task's changes.

## Build, test, and local verification entrypoints

Detected package entrypoints (presence is not proof they currently pass):

- `npm --prefix "/Users/ylsuen/CF/lunyu" run build`
- `npm --prefix "/Users/ylsuen/CF/lunyu" run build:learning-manifest`
- `npm --prefix "/Users/ylsuen/CF/lunyu" run check`
- `npm --prefix "/Users/ylsuen/CF/lunyu" run check:learning-manifest`
- `npm --prefix "/Users/ylsuen/CF/lunyu" run test`
- `npm --prefix "/Users/ylsuen/CF/lunyu" run test:growth-evidence`

Run only commands supported by the current project toolchain and verify expected outputs in the project before using them as release evidence.

## Health and business-path verification

Catalog health probes:
- curl -sS -o /dev/null -w '%{http_code}\n' https://kz.bdfz.net/ # expected 2xx/3xx

Catalog contract checks:
- jq '.projects[] | select(.project_id=="kz-bdfz-net")' platform/project_verification_evidence.json

Also verify authentication boundaries, data read/write behavior, browser/device path, monitoring, clone-family and shared-hub regressions as applicable. HTTP 200 or a build alone is insufficient.

## Preview, deployment, and rollback

Catalog deploy commands (not authorization; fresh preflight remains mandatory):
- git -C "/Users/ylsuen/CF/lunyu" push origin main

Rollback/failback authorities:
- curl -sS -X POST -H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN}" "https://api.cloudflare.com/client/v4/accounts/da810f08b63347a01d3db7fd42619972/pages/projects/lunyu/deployments/6ee7df3a-b683-4cf2-baf4-00b4bc44a370/rollback"

For data-backed projects, immutable code rollback does not restore D1/KV/R2/DO/Queue state. Use backup/restore or backward-compatible forward-fix procedures verified for the exact resource.

## Monitoring, privacy, cost, and incidents

- Monitoring coverage: required
- Measurement: zone_host
- Never record secret values, cookies, sessions, private keys, raw student content, or sensitive payloads.
- Verify current logs, errors, cost/usage, limits, owner, stop condition, and incident runbook before representing runtime health.

## Verification standard

1. Source of truth: local/Git/GitHub authority above, refreshed before mutation.
2. Health probe: catalog probes above plus expected response semantics.
3. Contract/business path: catalog checks plus auth/data/UI/device behavior.
4. Deploy and forbidden actions: catalog command above; no deploy from dirty, duplicate, reconstruction, archive, or unverified source.
5. Dependency regression: matrix fan-out, shared hubs, clone family, App/VPS as applicable.
6. Backup/restore: catalog evidence above; missing exact evidence is blocking for writes/deletion.
7. Rollback/failback: catalog authority above, refreshed live before release.
8. Last verified: 2026-07-15T10:45:14.366Z.

## Synchronized documentation and handoff

Any change to source authority, architecture, dependencies, runtime resources,
deployment, data, backup/restore, verification, monitoring, incidents, rollback,
or ownership must update this manual in the same task. Accepted version,
objective, blockers, deployment state, rollback anchor, and next action must
update `PROJECT_STATE.md` in the same task.

Every AI closeout must record changed files, generated artifacts, tests, live
version/deployment, rollback, dirty-tree state, unresolved follow-ups, and the
manual/state updates in `reports/agent_action_log.jsonl`. Chat is not a durable handoff.


## Governed automatic release — 2026-09-20

Publication stays automatic on the registered production branch after the provider build gate is activated. Its exact source, live ancestry, capability paths, artifact and bootstrap evidence are bound in `.release/policies.json`; the provider pins `.release/guard.mjs` and this policy by SHA-256. Runtime identity is read from `/__release.json` after activation. The first build must preserve existing live asset fingerprints; no application data or identity flow changes are part of this control installation. Do not publish from an older or dirty checkout or run a second direct lane. Manual publication must preserve the provenance watermark and source lineage. Historical deployment IDs below remain dated evidence; latest live metadata is not accepted merely by copying it. Operational rollback of the gate restores only the recorded previous build/source settings after source validation, never a blanket old-source deploy. Workspace evidence: `/Users/ylsuen/CF/reports/operations/release-governance-auto-20260920/`.


## Publishing authority verified 2026-09-20

- Pages `lunyu`: verified production `9b7558d2-6d62-475a-ab23-b3d6a74c1c22`, source `ffa3962d1285d29ca4fb362c497318cce512ee55`, 10 artifact entries; policy `.release/policies.json`. Automatic production remains enabled through the provider-pinned guard.

These are dated release receipts, not permission to replay an old source. Current publication must use the registered exact repository/branch/target, preserve accepted production ancestry and capabilities, verify the built artifact and live baseline, then read back the actual result. A clean checkout, newer timestamp or default branch alone is insufficient. Existing project-specific acceptance gates remain binding. No second production publisher is allowed. Current source/control operations and rollback evidence: `/Users/ylsuen/CF/reports/operations/release-governance-auto-20260920/REPORT.md`; fleet routing: `/Users/ylsuen/CF/platform/release-authority.json`. Retired workflow definitions are recovery evidence only.

## 2026-11-12 — Body font from the shared slices, accepted

Accepted source `6f56a44e43a529236327106c157a3d9984fa2617`, Pages deployment `3c03c0d1-3351-4c2f-bd85-4d4bc350fe0d` (effective 2026-11-12T14:40:31Z), through the guarded native Git build; only `assets/css/style.css` and `index.html` changed, Functions inputs and project config unchanged. `style.css` no longer declares the single-file `HuWenMingChaoTi.woff2` (8.25 MB) and uses the family name `HuWenMingChao`; `index.html` links the shared slice stylesheet `https://mx.bdfz.net/fonts/huwen/v1/HuWenMingChao.4eeeeaf657.css` (unicode-range slices, non-blocking) and the stylesheet query is `20261112-shared-font`. First visit: font bytes 8,255,330 to 1.5–2.6 MB depending on the text on screen, page 8.74 MB to 2.0–3.1 MB; same typeface, no page error. `npm test` (15) and `npm run check` pass. No sign-in and no AI request were used for acceptance; learning capture and data are untouched. If mx.bdfz.net is unreachable the page uses the fallback font stack. Never edit or delete `fonts/huwen/v1/` on mx.bdfz.net; a new slice set gets a new version directory. The single-file font already in this site's artifact stays in place, unreferenced (removing it is a separate decision). Rollback: promote `97ee4a3a-526f-4fa1-b1a4-93fc0dbdc6d9` (source `d3f343d`), code only. Record: `/Users/ylsuen/CF/reports/operations/huwen-monolith-fix-20261112/REPORT.md`; Status `20261112-kz-font-slices`.
