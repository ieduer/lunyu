(function initKzLearningEvidence(root) {
    'use strict';

    const EVIDENCE_SCHEMA = 'kz-learning-evidence-v1';
    const COMPLETION_KIND = 'annotation_revealed';

    function manifestItem(manifest, chapter) {
        const chapterId = String(chapter?.id ?? '');
        if (!manifest || manifest.schemaVersion !== 1 || manifest.siteKey !== 'kz' || !chapterId) return null;
        const item = Array.isArray(manifest.items)
            ? manifest.items.find((candidate) => candidate.resourceKey === `chapter-${chapterId}`)
            : null;
        if (!item || item.chapterId !== chapterId || item.itemType !== 'chapter') return null;
        return item;
    }

    function buildProgress(manifest, chapter) {
        const item = manifestItem(manifest, chapter);
        if (!item) return null;
        return {
            siteKey: 'kz',
            itemKey: item.resourceKey,
            itemTitle: item.itemTitle,
            itemGroup: item.itemGroup,
            itemType: 'chapter',
            state: 'completed',
            progressPercent: 100,
            score: 100,
            meta: {
                source: 'lunyu',
                evidenceSchema: EVIDENCE_SCHEMA,
                manifestVersion: manifest.manifestVersion,
                resourceKeySha256: manifest.resourceKeySha256,
                resourceKey: item.resourceKey,
                completionKind: COMPLETION_KIND,
                result: 'completed',
                chapterId: item.chapterId,
                major: item.major,
                minor: item.minor,
            },
        };
    }

    function buildEvent(manifest, chapter, eventId, sourceUrl) {
        const item = manifestItem(manifest, chapter);
        const opaqueId = String(eventId || '').trim();
        if (!item || !opaqueId) return null;
        return {
            siteKey: 'kz',
            recordKey: `kz:${item.resourceKey}:completed:${opaqueId}`.slice(0, 180),
            title: `${item.itemTitle} 学习完成`,
            summary: '已查看杨伯峻译文与注释',
            itemGroup: item.itemGroup,
            itemType: 'chapter_completion',
            contentFormat: EVIDENCE_SCHEMA,
            sourceUrl: String(sourceUrl || ''),
            payload: {
                eventName: 'chapter_completed',
                evidenceSchema: EVIDENCE_SCHEMA,
                manifestVersion: manifest.manifestVersion,
                resourceKeySha256: manifest.resourceKeySha256,
                resourceKey: item.resourceKey,
                completionKind: COMPLETION_KIND,
                result: 'completed',
                chapterId: item.chapterId,
            },
        };
    }

    async function authenticatedIdentity(identity) {
        if (!identity?.getSession || !identity?.syncProgress || !identity?.recordEvent) return null;
        const session = await identity.getSession().catch(() => null);
        return session?.authenticated === true && session?.user ? identity : null;
    }

    async function readerScope(identity) {
        try {
            const data = await identity.api('/api/learning-operations?context=1');
            if (data?.schemaVersion === 'bdfz-learning-operation-v1'
                && typeof data.scope === 'string' && /^[a-f0-9]{64}$/.test(data.scope)) return data.scope;
        } catch {}
        return null;
    }

    async function recordSourceCompletion(manifest, chapter, eventId, scope, expectedOwner) {
        const item = manifestItem(manifest, chapter);
        if (!item || !eventId) return { ok: false, reason: 'manifest-mismatch' };
        const response = await fetch('/api/learning/complete', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'X-KZ-Scope': scope },
            redirect: 'error',
            body: JSON.stringify({
                resourceKey: item.resourceKey,
                manifestVersion: manifest.manifestVersion,
                eventNonce: String(eventId),
                expectedOwner,
                completionKind: COMPLETION_KIND,
            }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
            const error = new Error(typeof payload.error === 'string' ? payload.error : `source completion ${response.status}`);
            error.status = response.status;
            if (response.status === 429 && ['RATE_LIMIT_MINUTE', 'RATE_LIMIT_DAY'].includes(payload.errorCode)) {
                error.code = payload.errorCode;
                error.retryAfterSeconds = payload.errorCode === 'RATE_LIMIT_MINUTE' ? 60 : 86400;
            }
            throw error;
        }
        if (payload?.ok !== true
            || payload.sourceSiteKey !== 'kz'
            || payload.resourceKey !== item.resourceKey
            || payload.manifestVersion !== manifest.manifestVersion) {
            throw new Error('source completion receipt mismatch');
        }
        return payload;
    }

    async function syncChapterCompletion({
        identity,
        manifest,
        chapter,
        eventId,
        sourceUrl,
        scope,
        isCurrent,
        sourceCompletionImpl = recordSourceCompletion,
    }) {
        const session = await identity?.getSession?.().catch(() => null);
        const expectedOwner = session?.authenticated === true && session.user?.slug;
        if (!expectedOwner) return { status: 'skipped', reason: 'anonymous' };
        const current = async () => scope && isCurrent() && await readerScope(identity) === scope && isCurrent();
        if (!await current()) return { status: 'skipped', reason: 'reader-changed' };
        const progress = buildProgress(manifest, chapter);
        const event = buildEvent(manifest, chapter, eventId, sourceUrl);
        if (!progress || !event) return { status: 'skipped', reason: 'manifest-mismatch' };

        const sourceReceipt = await sourceCompletionImpl(manifest, chapter, eventId, scope, expectedOwner);
        if (!await current()) return { status: 'skipped', reason: 'reader-changed' };
        // SDK convenience writers drop expectedOwner. Use the guarded UC PUTs
        // directly and keep only the explicitly retriable, scoped KZ nonce.
        const meta = { ...progress.meta, progressPercent: progress.progressPercent, syncVersion: 2,
            clientUpdatedAt: new Date().toISOString(), clientMutationId: identity.createSessionKey?.('progress-mutation') };
        const [progressResult, eventResult] = await Promise.allSettled([
            identity.api('/api/progress', { method: 'PUT', body: { ...progress, completed: true, meta, expectedOwner } }),
            identity.api('/api/data-records', { method: 'PUT', body: { ...event, recordKind: 'event', expectedOwner } }),
        ]);
        if (!await current()) return { status: 'skipped', reason: 'reader-changed' };
        return {
            status: progressResult.status === 'fulfilled' && eventResult.status === 'fulfilled' ? 'synced' : 'partial',
            resourceKey: progress.itemKey,
            sourceReceipt,
            progressResult,
            eventResult,
        };
    }

    root.KzLearningEvidence = Object.freeze({
        EVIDENCE_SCHEMA,
        COMPLETION_KIND,
        manifestItem,
        buildProgress,
        buildEvent,
        authenticatedIdentity,
        readerScope,
        recordSourceCompletion,
        syncChapterCompletion,
    });
})(typeof window !== 'undefined' ? window : globalThis);
