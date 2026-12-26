// Same-origin AI route (functions/api/ai.js, 2026-11-18): the site's own function calls the shared gateway as a verified caller,
// so a question is answered by Claude first, then OpenAI, then Gemini. The browser no longer calls the gateway itself.
const CLOUD_FLARE_WORKER_URL = "/api/ai";

// ----- 狀態變數 -----
let currentAnalect = null;
let allChapters = [];
let groupedChapters = {};
let conversationHistory = [];
let currentInteractionType = null; // 'yang' or null
let isWaitingForAI = false;
let activeSubMenu = null;
let currentLoadingElement = null;
let conversationSessionKey = '';
let lastLearningDraftId = '';
let lastStudentOperationId = '';
let learningRecordStatusEl = null;
let learningManifest = null;
let hydratedReadProgressCache = [];
let displayCatalogue = null;
const pendingCompletionAttempts = new Map();
const activeCompletions = new Set();
// Each successful identification creates a new ticket, even on A → B → A.
let reader = null;
let readerRevision = 0;
let identifyingReader = null;
let retryButton = null;
let retryTimer = null;
const readingNotices = new Set();

function clearReadingNotices() {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    retryButton?.remove();
    retryButton = null;
    for (const node of readingNotices) node?.remove?.();
    readingNotices.clear();
}

function readingNotice(message) {
    readingNotices.add(addMessage(message, 'system'));
}

function forgetReader() {
    readerRevision++;
    reader = null;
    identifyingReader = null;
    hydratedReadProgressCache = [];
    inProgressChapterCache = [];
    clearReadingNotices();
    updateProgressDisplay();
    updateChapterMenuReadStatus();
}

function progressKey() {
    return `${STORAGE_KEYS.READ_PROGRESS}:${reader.scope}`;
}

// ----- DOM 元素引用 -----
let chapterMenuEl, messagesEl, inputAreaEl, userInputAreaEl, userInputEl,
    sendInputBtnEl, btnYangEl, toggleMenuBtnEl, toggleDarkBtnEl,
    sidebarEl, mainHeaderEl, bookmarkBtnEl;

// ----- Constants -----
const animals = ['🐶', '🐱', '🐷', '🦊', '🐻', '🐨', '🐼', '🐰', '🐯', '🦁', '🐬', '🐳', '🦉', '🦋'];
const SITE_KEY = 'kz';
const STORAGE_KEYS = {
    READ_PROGRESS: 'lunyu_learning_completed_v2',
    BOOKMARKS: 'lunyu_bookmarks',
    DARK_MODE: 'darkMode'
};

function getIdentity() {
    return window.BdfzIdentity || null;
}

function mountIdentity() {
    getIdentity()?.mount({ siteKey: SITE_KEY });
}

async function getAuthenticatedIdentity() {
    const evidence = window.KzLearningEvidence;
    if (!evidence?.authenticatedIdentity) return null;
    return evidence.authenticatedIdentity(getIdentity());
}

function createOpaqueEventId(chapter) {
    const prefix = `kz-chapter-${chapter?.id || 'unknown'}`;
    return getIdentity()?.createSessionKey?.(prefix)
        || window.crypto?.randomUUID?.()
        || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// UC invalidates before its logout POST. A focus, reload or late read in
// another tab must not rediscover that still-valid cookie during revocation.
const SIGNOUT_KEY = 'kz-reading-signout';
const SIGNOUT_COOKIE = '__Host-kz-reading-signout';
let signoutHold = '';
let signoutChannel;
// Never borrow a label from an earlier account, a prior chapter read or a failed GET.
let signingOut = false;
let outgoingSession = '';

function signoutPending() {
    if (signoutHold) return signoutHold;
    try {
        const marker = document.cookie?.split('; ').find(row => row.startsWith(SIGNOUT_COOKIE + '='));
        if (marker) return marker.slice(SIGNOUT_COOKIE.length + 1);
    } catch {}
    try { return localStorage.getItem(SIGNOUT_KEY) || ''; } catch { return ''; }
}

function holdReading(id) {
    signoutHold = id;
    forgetReader();
}

function releaseReading(id) {
    if (signoutPending() !== id) return;
    try {
        if (localStorage.getItem(SIGNOUT_KEY) === id) localStorage.removeItem(SIGNOUT_KEY);
    } catch {}
    try { document.cookie = SIGNOUT_COOKIE + '=; Path=/; Max-Age=0; Secure; SameSite=Strict'; } catch {}
    signoutHold = '';
    signoutChannel?.postMessage({ cleared: id });
}

async function confirmSignout(id) {
    try {
        const session = await getIdentity().getSession();
        if (session?.authenticated === false) releaseReading(id);
    } catch { /* A verified, different session can also release the hold on return. */ }
}

// The UC widget signals invalidation before its POST. Take a separate
// same-cookie snapshot at the user's click, before dispatching that POST.
// Never wait for chapter history. Even an unavailable probe must let UC log out.
function bindLogoutButton(panel) {
    if (!panel) return;
    let forwarding = false;
    panel.addEventListener('click', async event => {
        const button = event.target.closest?.('[data-auth-action="logout"]');
        if (!button || forwarding) return;
        event.stopImmediatePropagation();
        event.preventDefault();
        if (signingOut) return;
        signingOut = true;
        forgetReader();
        outgoingSession = '';
        try {
            const response = await fetch('/api/learning/progress?binding=1', {
                headers: { 'X-KZ-Intent': 'signout' }, cache: 'no-store', redirect: 'error',
                signal: AbortSignal.timeout(4000),
            });
            const proof = response.ok ? await response.json() : null;
            if (/^[a-f0-9]{64}$/.test(proof?.session)) outgoingSession = proof.session;
        } catch { /* UC must still receive the user's logout. */ }
        try {
            forwarding = true;
            // The SDK can rerender while the snapshot is pending.
            (panel.querySelector('[data-auth-action="logout"]') || button).click();
        } finally {
            forwarding = false;
            signingOut = false;
            outgoingSession = '';
        }
    }, true);
}

function bindReadingSignout() {
    bindLogoutButton(getIdentity()?.ensureWidget?.()?.panel);
    try {
        signoutChannel = new BroadcastChannel(SIGNOUT_KEY);
        signoutChannel.onmessage = ({ data }) => {
            if (data?.pending) holdReading(data.pending);
            if (data?.cleared && signoutHold === data.cleared) holdReading('');
        };
    } catch {}
    window.addEventListener('storage', event => {
        if (event.key !== SIGNOUT_KEY) return;
        if (event.newValue) holdReading(event.newValue);
        else if (signoutHold === event.oldValue) holdReading('');
    });
    window.addEventListener('bdfz:session-invalidated', () => {
        // Persist only the comparison label and a unique notification ID.
        // A host-only session cookie also survives reload when setItem is denied.
        const id = (outgoingSession || 'unconfirmed') + '.' + createOpaqueEventId(null);
        holdReading(id);
        try { document.cookie = SIGNOUT_COOKIE + '=' + id + '; Path=/; Secure; SameSite=Strict'; } catch {}
        try { localStorage.setItem(SIGNOUT_KEY, id); } catch {}
        signoutChannel?.postMessage({ pending: id });
        // The widget rerenders as guest after the POST. Confirm with UC before
        // releasing the hold, even if the widget appeared to log out on error.
        const panel = getIdentity()?.ensureWidget?.()?.panel;
        if (!panel) return;
        const observer = new MutationObserver(() => {
            if (!panel.querySelector('.bdfz-guest')) return;
            observer.disconnect();
            void confirmSignout(id);
        });
        observer.observe(panel, { childList: true, subtree: true });
    });
}

function pendingCompletion(chapter, ticket = reader) {
    const key = `lunyu_pending_completion_v2:${ticket.scope}:${learningManifest.manifestVersion}:${chapter.id}`;
    let pending = pendingCompletionAttempts.get(key);
    if (!pending) {
        try {
            const saved = JSON.parse(window.sessionStorage.getItem(key));
            if (/^[A-Za-z0-9:_-]{12,100}$/.test(saved?.eventId || '')
                && Number.isFinite(saved.notBefore) && saved.notBefore >= 0
                && saved.notBefore <= Date.now() + 86400000) pending = saved;
        } catch {}
    }
    return { key, pending };
}

async function syncCompletedChapter(chapter) {
    if (!chapter || !learningManifest || !window.KzLearningEvidence?.syncChapterCompletion) return null;
    if (!window.KzLearningEvidence.manifestItem(learningManifest, chapter)) return null;
    const revision = readerRevision;
    const ticket = reader || await identifyingReader;
    const skipped = { status: 'skipped', reason: 'reader-changed' };
    const isCurrent = () => ticket && reader === ticket && readerRevision === revision && !signoutPending();
    if (!isCurrent()) return skipped;
    const scope = await window.KzLearningEvidence.readerScope(getIdentity());
    if (!isCurrent()) return skipped;
    if (scope !== ticket.scope) {
        forgetReader();
        return skipped;
    }
    const recordContext = { ...learningContext(), captureScope: ticket.scope, chapterId: chapter.id, chapterTitle: chapter.title };
    const capture = captureLearningOperation('completion.sync.request', { chapterId: chapter.id }, { actor:'system', status:'pending', contentOrigin:'completion_sync' }, recordContext);
    if (capture) await capture.saved;
    if (!isCurrent()) return skipped;
    const attempt = pendingCompletion(chapter, ticket);
    const key = attempt.key;
    if (activeCompletions.has(key)) return skipped;
    let pending = attempt.pending;
    pending ||= { eventId: createOpaqueEventId(chapter), notBefore: 0 };
    const save = () => {
        pendingCompletionAttempts.set(key, pending);
        try { window.sessionStorage.setItem(key, JSON.stringify(pending)); } catch {}
    };
    save();
    if (pending.notBefore > Date.now()) {
        const error = new Error('閱讀進度暫未同步，請稍後重試。');
        error.status = 429;
        error.retryAfterSeconds = Math.ceil((pending.notBefore - Date.now()) / 1000);
        throw error;
    }
    activeCompletions.add(key);
    try {
        const result = await window.KzLearningEvidence.syncChapterCompletion({
            identity: getIdentity(),
            manifest: learningManifest,
            chapter,
            eventId: pending.eventId,
            scope: ticket.scope,
            isCurrent,
            sourceUrl: `${window.location.origin}${window.location.pathname}`,
        });
        if (!isCurrent()) return skipped;
        if (result?.status === 'skipped') {
            forgetReader();
            return skipped;
        }
        if (result?.status === 'synced') {
            pendingCompletionAttempts.delete(key);
            try { window.sessionStorage.removeItem(key); } catch {}
        }
        const completionResult = captureLearningOperation('completion.sync.result', { syncStatus: result?.status || 'unknown' }, { actor:'system', status:result?.status === 'synced' ? 'succeeded' : 'partial', parentOperationId:capture?.operation.operationId || '', contentOrigin:'completion_sync' }, recordContext);
        if (completionResult) await completionResult.saved.catch(() => showLearningRecordState({status:'storage_error'}));
        return isCurrent() ? result : skipped;
    } catch (error) {
        // A late rate limit still belongs to the initiating nonce, never the current reader.
        if (error?.status === 429 && Number.isFinite(error.retryAfterSeconds)) {
            pending.notBefore = Date.now() + Math.min(86400, Math.max(1, error.retryAfterSeconds)) * 1000;
            save();
        }
        if (!isCurrent()) return skipped;
        if ([401, 403, 409].includes(error?.status)
            || await window.KzLearningEvidence.readerScope(getIdentity()) !== ticket.scope) {
            if (isCurrent()) forgetReader();
            return skipped;
        }
        if (!isCurrent()) return skipped;
        captureLearningOperation('completion.sync.failure', { httpStatus:error?.status || null, errorClass:error?.name || 'Error' }, { actor:'system', status:'failed', parentOperationId:capture?.operation.operationId || '', contentOrigin:'completion_sync' }, recordContext);
        throw error;
    } finally {
        activeCompletions.delete(key);
        if (!isCurrent() && reader?.scope === ticket.scope && currentAnalect === chapter) {
            restoreCompletionRetry(chapter);
        }
    }
}

function showCompletionRetry(chapter, error) {
    const ticket = reader;
    if (!ticket || (currentAnalect && currentAnalect !== chapter)) return;
    clearReadingNotices();
    readingNotice(`${chapter.title}：${error?.status === 429 ? error.message : '閱讀進度暫未同步，請重試。'}`);
    const button = retryButton = document.createElement('button');
    button.type = 'button';
    button.textContent = '重試同步';
    const delay = error?.status === 429 ? Math.min(86400, Math.max(1, error.retryAfterSeconds || 60)) * 1000 : 0;
    button.disabled = delay > 0;
    const active = () => ticket === reader && button === retryButton;
    if (delay) retryTimer = setTimeout(() => { if (active()) button.disabled = false; }, delay);
    button.addEventListener('click', async () => {
        if (!active() || button.disabled) return;
        button.disabled = true;
        try {
            const result = await syncCompletedChapter(chapter);
            if (!active()) return;
            if (result?.status === 'synced') {
                markAsRead(chapter.id);
                clearReadingNotices();
                readingNotice('本章閱讀進度已保存。');
            } else if (result?.status === 'partial') {
                markAsRead(chapter.id);
                button.disabled = false;
                readingNotice('閱讀完成已保存，用戶中心尚未同步完成，請重試。');
            } else {
                button.disabled = false;
                addMessage('請先登入，再重試同步。', 'system');
            }
        } catch (retryError) {
            if (!active()) return;
            showCompletionRetry(chapter, retryError);
        }
    });
    messagesEl.appendChild(button);
}

function restoreCompletionRetry(chapter) {
    if (!reader || !chapter) return;
    if (!learningManifest || !window.KzLearningEvidence?.manifestItem(learningManifest, chapter)) return;
    const { key, pending } = pendingCompletion(chapter);
    if (!pending || activeCompletions.has(key)) return;
    const seconds = Math.ceil((pending.notBefore - Date.now()) / 1000);
    showCompletionRetry(chapter, seconds > 0
        ? { status: 429, retryAfterSeconds: seconds, message: '閱讀進度暫未同步，請稍後重試。' }
        : null);
}

async function trackDialogue(chapter, message) {
    if (!chapter || !message) return;
    const identity = await getAuthenticatedIdentity();
    if (!identity) return;
    identity.syncProgress({
        siteKey: SITE_KEY,
        itemKey: `dialogue-${chapter.id}`,
        itemTitle: `${chapter.title || '論語章節'} 对话`,
        itemGroup: '问答',
        itemType: 'discussion',
        state: 'in_progress',
        progressPercent: 60,
        meta: {
            source: 'lunyu',
            evidenceRole: 'journey_only',
            result: 'discussion',
            chapterId: chapter.id,
            messageLength: String(message).length,
        },
    }).catch(() => {});
}

function learningContext() {
    return { captureScope: window.KzLearningRecords?.scope || null, sessionKey: conversationSessionKey, chapterId: currentAnalect?.id || 'not-selected', chapterTitle: currentAnalect?.title || '', manifestVersion: learningManifest ? `${learningManifest.manifestVersion}:${learningManifest.sourceSha256 || 'content-digest-unavailable'}` : 'source-version-unavailable', interactionType: currentInteractionType || '' };
}

// The content, version, time and operation id are fixed when the action happens; only the owner may resolve later.
// At page load and right after a window focus the recorder is still being prepared, so a capture without an owner
// waits for it (bounded) instead of storing a row no one owns. A scope other than the one this page last recorded
// under (an account switch) is not adopted: that capture stays unattributed. The owner found is written back to the
// context, so later captures sharing it (an ask and its reply, a completion request and its result) use it directly.
let lastCaptureScope = null;
function captureLearningOperation(action, content, options = {}, context = learningContext()) {
    const service = window.KzLearningRecords;
    if (!service || !context.sessionKey) return null;
    const fixed = { ...options, operationId: options.operationId || service.id(), occurredAt: options.occurredAt || new Date().toISOString() };
    const operation = service.build(action, content, context, fixed);
    let saved;
    if (context.captureScope) {
        // A late reply kept on its request's earlier owner does not count as this page's current owner.
        if (context.captureScope === service.scope) lastCaptureScope = context.captureScope;
        saved = service.record(operation);
    } else {
        const previous = lastCaptureScope;
        // Captures waiting together share one wait and are recorded in the order they happened.
        saved = sharedCaptureScope().then(scope => {
            if (scope && (!previous || scope === previous)) context.captureScope ||= scope;
            if (context.captureScope) lastCaptureScope = context.captureScope;
            return service.record(context.captureScope ? service.build(action, content, context, fixed) : operation);
        });
    }
    // A rejection is visible through recorder state; never send raw content to console.
    saved.catch(() => {});
    return { operation, saved };
}
let captureScopeWait = null;
function sharedCaptureScope() {
    return captureScopeWait ||= readyCaptureScope().catch(() => null).finally(() => { captureScopeWait = null; });
}
// The recorder's scope exists only after prepare() has resolved; a focus event re-identifies the recorder. Wait for
// it, bounded; a signed-out reader stays unattributed without a long wait.
async function readyCaptureScope(timeoutMs = 4000) {
    const service = window.KzLearningRecords;
    if (!service) return null;
    if (service.scope) return service.scope;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            const remaining = Math.max(0, deadline - Date.now());
            const recorder = await Promise.race([service.prepare(), new Promise(resolve => setTimeout(() => resolve(null), remaining))]);
            return recorder?.scope || service.scope || null;
        } catch (error) {
            if (error?.code === 'LEARNING_LOGIN_REQUIRED') return null;
            await new Promise(resolve => setTimeout(resolve, 250));
        }
    }
    return service.scope || null;
}

function showLearningRecordState(state) {
    if (!learningRecordStatusEl) return;
    const labels = { unattributed: '記錄已保存在此裝置；帳號未確認時的內容不會自動歸屬', saved: '學習記錄已保存', saved_locally: '學習記錄已保存在本機，等待同步', pending: '學習記錄等待同步', offline: '離線中，學習記錄保存在本機', storage_error: '學習記錄暫未保存，請保留此頁並重試', needs_attention: '學習記錄暫未同步，請保留此頁並重試' };
    learningRecordStatusEl.textContent = state.code === 'LEARNING_LOGIN_REQUIRED' ? '請登入以保存完整學習記錄' : (labels[state.status] || '');
}

function resetConversationSession() {
    lastLearningDraftId = ''; lastStudentOperationId = '';
    conversationSessionKey = getIdentity()?.createSessionKey?.(`${SITE_KEY}-chat`) || `${SITE_KEY}-chat-${Date.now().toString(36)}`;
}

async function syncConversationArchive(reason = 'update') {
    if (!conversationHistory.length) return;
    if (!conversationSessionKey) resetConversationSession();
    const captureScope=window.KzLearningRecords?.scope;
    if(!captureScope || conversationHistory.some(message=>message.captureScope!==captureScope))return;
    const chapter = currentAnalect;
    const snapshot = {
        siteKey: SITE_KEY, sessionKey: conversationSessionKey,
        title: (chapter?.title || '論語').slice(0, 80),
        summary: conversationHistory[conversationHistory.length - 1]?.content?.slice(0, 120) || '論語對話',
        sourceUrl: `${window.location.origin}${window.location.pathname}`,
        messages: conversationHistory.map(message => ({ id: message.id, role: message.role === 'user' ? 'user' : 'assistant', content: message.content, createdAt: message.createdAt })),
        contentFormat: 'kz-conversation-v2',
        meta: { evidenceRole: 'journey_only', reason, chapterId: chapter?.id || '', interactionType: currentInteractionType || '' },
    };
    const identity = await getAuthenticatedIdentity();
    if (!identity || window.KzLearningRecords?.scope!==captureScope) return;
    // Full-fidelity operations are saved independently; this remains a legacy display projection.
    return identity.recordConversation(snapshot).catch(() => showLearningRecordState({status:'pending'}));
}


/* ========== 初始化 ========== */
document.addEventListener("DOMContentLoaded", () => {
    mountIdentity();
    const refresh = () => {
        if (learningManifest && !document.hidden) void hydrateReadProgressFromIdentity();
    };
    bindReadingSignout();
    window.addEventListener('pagehide', forgetReader);
    window.addEventListener('pageshow', event => { if (event.persisted) refresh(); });
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', () => document.hidden ? forgetReader() : refresh());
    resetConversationSession();
    applyDarkModePreference();
    initializeDOMElements();
    bindEventListeners();
    if (window.KzLearningRecords) {
        learningRecordStatusEl = document.getElementById('learning-record-status');
        window.KzLearningRecords.onState(showLearningRecordState);
        window.KzLearningRecords.prepare().catch(() => {});
        document.getElementById('learning-record-retry')?.addEventListener('click', () => window.KzLearningRecords.retry().catch(() => {}));
    }
    loadDialogues();
    updateProgressDisplay();
});

function initializeDOMElements() {
    chapterMenuEl = document.getElementById("chapter-menu");
    messagesEl = document.getElementById("messages");
    inputAreaEl = document.getElementById("input-area");
    userInputAreaEl = document.getElementById("user-input-area");
    userInputEl = document.getElementById("user-input");
    sendInputBtnEl = document.getElementById("send-input-btn");
    btnYangEl = document.getElementById("btn-yang");
    toggleMenuBtnEl = document.getElementById("toggle-menu-btn");
    toggleDarkBtnEl = document.getElementById("toggle-dark-btn");
    sidebarEl = document.getElementById("sidebar");
    mainHeaderEl = document.querySelector("#main-content > header");
    bookmarkBtnEl = document.getElementById("bookmark-btn");
}

function bindEventListeners() {
    if (toggleMenuBtnEl) toggleMenuBtnEl.addEventListener("click", toggleMenu);
    if (toggleDarkBtnEl) toggleDarkBtnEl.addEventListener("click", toggleDarkMode);
    if (userInputEl) {
        userInputEl.addEventListener('input', event => {
            const captured = captureLearningOperation('draft.edit', { text: userInputEl.value, inputType: event.inputType || '', isComposing: Boolean(event.isComposing) }, { revisesOperationId: lastLearningDraftId });
            if (captured) lastLearningDraftId = captured.operation.operationId;
        });
        userInputEl.addEventListener('keypress', function (e) {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleUserInput();
            }
        });
    }
}

/* ========== 數據載入與目錄生成 ========== */
function buildDisplayCatalogue(rows, manifest = null) {
    const bookNames = ['學而', '為政', '八佾', '里仁', '公冶長', '雍也', '述而', '泰伯', '子罕', '鄉黨', '先進', '顏淵', '子路', '憲問', '衛靈公', '季氏', '陽貨', '微子', '子張', '堯曰'];
    const bookCounts = [16, 24, 26, 26, 28, 30, 38, 21, 31, 27, 26, 24, 30, 44, 42, 14, 26, 11, 25, 3];
    const keyHash = '79b9c5647108bc9be8fea0f23e9585cff24e0083e70cadbaf52629e54fdfe6ca';
    if (!Array.isArray(rows) || rows.length !== 541) throw new Error('expected 541 legacy dialogue records');
    if (manifest && (manifest.schemaVersion !== 1 || manifest.siteKey !== 'kz'
        || manifest.itemCount !== 541 || manifest.completionThreshold !== 163
        || manifest.resourceKeySha256 !== keyHash || manifest.manifestVersion !== `kz-${keyHash.slice(0, 16)}`
        || !Array.isArray(manifest.items) || manifest.items.length !== 541)) {
        throw new Error('learning manifest identity mismatch');
    }
    const firstIds = new Map();
    const parsed = rows.map((row, index) => {
        const id = row?.id;
        if (!Number.isInteger(id) || id !== index + 1) throw new Error('dialogue ID/order mismatch');
        const match = typeof row.title === 'string' && row.title.match(/^(\S+) ([1-9]\d*)\.([1-9]\d*)$/);
        const major = Number(match?.[2]), minor = Number(match?.[3]);
        if (!match || match[1] !== bookNames[major - 1] || minor > bookCounts[major - 1]) {
            throw new Error('noncanonical dialogue title');
        }
        if (typeof row.text !== 'string' || !row.text.trim()
            || typeof row.translation !== 'string' || !row.translation.trim()
            || typeof row.annotations !== 'string') throw new Error('invalid dialogue learning content');
        const expectedAlias = id >= 268 && id <= 270 ? id - 3 : id >= 297 && id <= 322 ? id - 26 : null;
        if (expectedAlias === null ? Object.hasOwn(row, 'displayAliasOf') : row.displayAliasOf !== expectedAlias) {
            throw new Error('display alias ledger mismatch');
        }
        const coordinate = `${major}.${minor}`;
        if (!firstIds.has(coordinate)) firstIds.set(coordinate, id);
        if (manifest) {
            const item = manifest.items[index];
            if (item?.resourceKey !== `chapter-${id}` || item.chapterId !== String(id)
                || item.itemType !== 'chapter' || item.itemTitle !== row.title
                || item.itemGroup !== bookNames[major - 1] || item.major !== major || item.minor !== minor) {
                throw new Error('dialogue/manifest item mismatch');
            }
        }
        return { id, title: row.title, bookName: bookNames[major - 1], major, minor };
    });
    const chapters = [], displayIds = new Map(), coordinates = new Set();
    const actualCounts = Array(20).fill(0);
    for (const entry of parsed) {
        const row = rows[entry.id - 1], targetId = row.displayAliasOf ?? row.id;
        const coordinate = `${entry.major}.${entry.minor}`;
        if (Object.hasOwn(row, 'displayAliasOf')) {
            const target = rows[targetId - 1];
            if (!target || Object.hasOwn(target, 'displayAliasOf') || firstIds.get(coordinate) !== targetId
                || ['title', 'text', 'translation', 'annotations'].some(field => row[field] !== target[field])) {
                throw new Error('display alias content/target mismatch');
            }
        } else {
            if (coordinates.has(coordinate)) throw new Error('undeclared duplicate display chapter');
            coordinates.add(coordinate);
            actualCounts[entry.major - 1]++;
            chapters.push({ ...row, major: entry.major, minor: entry.minor });
        }
        displayIds.set(String(row.id), String(targetId));
    }
    if (chapters.length !== 512 || actualCounts.some((count, index) => count !== bookCounts[index])) {
        throw new Error('display chapter coverage mismatch');
    }
    chapters.sort((a, b) => a.major - b.major || a.minor - b.minor);
    return { chapters, displayIds, parsed };
}

function loadDialogues() {
    // 顯示載入狀態
    if (messagesEl) {
        messagesEl.innerHTML = '<div class="message-container system"><p>正在載入論語數據...</p></div>';
    }

    return Promise.all([
        fetch("data/dialogues.json", { cache: 'no-store' }).then(res => { if (!res.ok) throw new Error(`dialogues HTTP ${res.status}`); return res.json(); }),
        fetch("data/learning-manifest.json", { cache: 'no-store' }).then(res => { if (!res.ok) throw new Error(`manifest HTTP ${res.status}`); return res.json(); }),
    ])
        .then(([data, manifest]) => {
            if (!Array.isArray(data) || data.length === 0) throw new Error("dialogues.json empty/invalid");
            if (manifest?.schemaVersion !== 1 || manifest?.siteKey !== SITE_KEY || manifest?.itemCount !== data.length) {
                throw new Error("learning-manifest.json mismatch");
            }
            learningManifest = manifest;
            allChapters = data;
            groupChapters();
            renderChapterMenu();
            displayInitialRandomAnalect();
            if (btnYangEl) btnYangEl.disabled = true;
            updateProgressDisplay();
            // 菜單渲染完成後，從用戶系統拉一次遠端進度並合併，失敗靜默降級
            hydrateReadProgressFromIdentity();
        })
        .catch(err => {
            console.error("Init Error:", err);
            if (messagesEl) {
                messagesEl.innerHTML = '';
                addMessage(`錯誤：無法載入論語數據。\n(${err.message})`, 'system', true);
            }
            disableInteractionButtons(true);
        });
}

function displayInitialRandomAnalect() {
    const chapters = displayCatalogue?.chapters || [];
    if (chapters.length === 0) return;
    const randomIndex = Math.floor(Math.random() * chapters.length);
    const randomChapter = chapters[randomIndex];
    if (!randomChapter) return;

    const title = randomChapter.title;
    const text = randomChapter.text;
    const translation = randomChapter.translation || "（暫無譯文）";
    const annotations = randomChapter.annotations || "（暫無注釋）";
    captureLearningOperation('chapter.exposure', { text, translation, annotations }, { actor:'system', contentOrigin:'source_text' }, { ...learningContext(), chapterId:randomChapter.id, chapterTitle:title });

    if (messagesEl) {
        messagesEl.innerHTML = ''; // Clear first
        addMessage(`**隨機章節：${title}**\n\n${text}\n\n**譯文：**\n${translation}\n\n**注釋：**\n${annotations}`, 'initial');
        addMessage("或者，請你自己從左側目錄選擇章節研讀。", 'system');
    }
}

function groupChapters() {
    displayCatalogue = buildDisplayCatalogue(allChapters, learningManifest);
    groupedChapters = {};
    displayCatalogue.chapters.forEach(item => {
        if (!groupedChapters[item.major]) groupedChapters[item.major] = { name: item.title.split(' ')[0], chapters: [] };
        groupedChapters[item.major].chapters.push(item);
    });
}

function renderChapterMenu() {
    if (!chapterMenuEl) return;
    chapterMenuEl.innerHTML = "";
    const sortedMajors = Object.keys(groupedChapters).map(Number).sort((a, b) => a - b);
    sortedMajors.forEach(major => {
        const chapterData = groupedChapters[major];
        const container = document.createElement('div'); container.className = 'major-chapter-container';
        const btn = document.createElement("button");
        btn.textContent = chapterData.name ? `${chapterData.name} (第 ${major} 章)` : `第 ${major} 章`;
        btn.classList.add('ghibli-button', 'major-chapter-btn'); btn.dataset.major = major;
        btn.onclick = (e) => { e.preventDefault(); toggleSubChapterMenu(major, container, btn); };
        container.appendChild(btn); chapterMenuEl.appendChild(container);
    });
}

function toggleSubChapterMenu(major, container, button) {
    if (activeSubMenu && activeSubMenu.container !== container) {
        if (activeSubMenu.container.contains(activeSubMenu.element)) { activeSubMenu.container.removeChild(activeSubMenu.element); }
        activeSubMenu.button.classList.remove('active'); activeSubMenu = null;
    }
    const existingSubMenu = container.querySelector('.sub-menu-container');
    if (existingSubMenu) { container.removeChild(existingSubMenu); button.classList.remove('active'); activeSubMenu = null; }
    else { renderSubChapterMenu(major, container); button.classList.add('active'); }
}

function renderSubChapterMenu(major, container) {
    const subChapters = groupedChapters[major]?.chapters;
    if (!subChapters || subChapters.length === 0) return;
    const subMenuContainer = document.createElement("div"); subMenuContainer.className = "sub-menu-container";
    subChapters.forEach(item => {
        const a = document.createElement("a"); a.href = "#"; a.textContent = `${item.major}.${item.minor}`;
        a.classList.add('ghibli-button', 'sub-chapter-link');
        a.dataset.chapterId = String(item.id);
        a.onclick = (e) => {
            e.preventDefault(); displayChapter(item.id);
            if (window.innerWidth <= 768 && chapterMenuEl && chapterMenuEl.style.display !== 'none') { toggleMenu(); }
        };
        subMenuContainer.appendChild(a);
    });
    container.appendChild(subMenuContainer);
    activeSubMenu = { element: subMenuContainer, container: container, button: container.querySelector('.major-chapter-btn') };
    updateChapterMenuReadStatus();
}


// 顯示指定 ID 的論語內容到對話框
function displayChapter(id) {
    const chapter = allChapters.find(ch => ch.id == id);
    if (!chapter) {
        console.error("Chapter not found:", id);
        addMessage(`錯誤：找不到 ID 為 ${id} 的章節。`, 'system', true);
        return;
    }
    clearReadingNotices();
    currentAnalect = chapter;

    resetInteractionState(); // Clear messages, history, reset button states
    captureLearningOperation('chapter.open', { text: chapter.text, translationAvailable: Boolean(chapter.translation), annotationsAvailable: Boolean(chapter.annotations) }, { contentOrigin: 'source_text' });

    // Add the chapter title/text with a specific class for styling
    const chapterMessage = addMessage(`**${chapter.title}**\n\n${chapter.text}`, 'system');
    if (chapterMessage) {
        chapterMessage.classList.add('chapter-display'); // Add class
    }

    // Enable the Yang button and show its area
    if (btnYangEl) btnYangEl.disabled = false;
    if (inputAreaEl) inputAreaEl.style.display = 'flex';

    restoreCompletionRetry(chapter);
}

// 重置對話狀態
function resetInteractionState() {
    conversationHistory = []; currentInteractionType = null; isWaitingForAI = false; resetConversationSession();
    removeLoadingMessage();
    if (messagesEl) messagesEl.innerHTML = ""; // Always clear messages
    if (userInputAreaEl) userInputAreaEl.style.display = "none";
    if (userInputEl) userInputEl.value = "";
    if (btnYangEl) btnYangEl.textContent = "楊伯峻「論語譯註」";
    if (inputAreaEl) inputAreaEl.style.display = 'flex';
    if (btnYangEl) btnYangEl.disabled = !currentAnalect;
    if (sendInputBtnEl) sendInputBtnEl.disabled = false;
}

// Enable/Disable Buttons
function enableInteractionButtons() {
    if (currentAnalect && btnYangEl) btnYangEl.disabled = false;
    if (sendInputBtnEl) sendInputBtnEl.disabled = false;
    isWaitingForAI = false;
}
function disableInteractionButtons(permanently = false) {
    if (btnYangEl) btnYangEl.disabled = true;
    if (sendInputBtnEl) sendInputBtnEl.disabled = true;
    if (!permanently) { isWaitingForAI = true; }
}

/* ========== AI 互動相關函式 ========== */

// Format Text Helper
// Escape HTML to prevent injection
function escapeHtml(str) {
    return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function formatMessageText(text) {
    if (!text) return "";
    // Sanitize HTML first
    text = escapeHtml(text);
    // Bold markdown-like syntax
    text = text.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    // Replace double newlines with paragraph breaks, single newlines with <br>
    const paragraphs = text.split(/\n\s*\n+/);
    return paragraphs.map(para => `<p>${para.replace(/\n/g, '<br>')}</p>`).join('');
}

// Add Message Helper
function addMessage(messageText, sender = "system", isError = false, recordOptions = {}) {
    if (!messagesEl) return;
    const messageContainer = document.createElement("div");
    messageContainer.classList.add("message-container", sender);
    if (isError) messageContainer.style.color = 'red'; // Simple error indication

    if (sender === 'loading') {
        messageContainer.classList.add('loading-message');
        messageContainer.innerHTML = `<p>${messageText}</p>`;
        currentLoadingElement = messageContainer; // Track loading message
    } else if (sender === 'ai' || sender === 'confucius' || sender === 'user') {
        const messageContentId = `message-content-${Date.now()}-${Math.random().toString(36).substring(2, 15)}`;
        const contentSpan = document.createElement('span');
        contentSpan.id = messageContentId;
        contentSpan.innerHTML = formatMessageText(messageText);

        messageContainer.innerHTML = ''; // Clear existing content
        messageContainer.appendChild(contentSpan);

        const copyButton = document.createElement('button');
        copyButton.className = 'copy-btn';
        copyButton.dataset.target = messageContentId;
        copyButton.title = '複製';
        copyButton.textContent = '複製';
        messageContainer.appendChild(copyButton);
    }
    else {
        // Apply strong tag styling within the formatted HTML
        messageContainer.innerHTML = formatMessageText(messageText);
    }

    messagesEl.appendChild(messageContainer);
    // Scroll to bottom
    messagesEl.scrollTop = messagesEl.scrollHeight;

    // Add to history only if it's user or AI/Confucius response
    // Make sure to push the original messageText, not the HTML content
    if (sender === 'user' || sender === 'ai' || sender === 'confucius') {
        const message = { captureScope:Object.prototype.hasOwnProperty.call(recordOptions,'captureScope')?recordOptions.captureScope:window.KzLearningRecords?.scope||null, id: recordOptions.operationId || window.KzLearningRecords?.id?.() || createOpaqueEventId(currentAnalect), role: sender, content: messageText, createdAt: recordOptions.occurredAt || new Date().toISOString() };
        conversationHistory.push(message);
        if (!recordOptions.alreadyRecorded) {
            const recordContext = { ...learningContext(), captureScope: message.captureScope };
            const captured = captureLearningOperation(sender === 'user' ? 'answer.submit' : recordOptions.action || 'assistant.reply', { text: messageText }, { operationId: message.id, occurredAt: message.createdAt, actor: sender === 'user' ? 'student' : recordOptions.contentOrigin === 'source_text' ? 'system' : 'assistant', status:'succeeded', parentOperationId: sender === 'user' ? lastLearningDraftId : lastStudentOperationId, contentOrigin: recordOptions.contentOrigin || (sender === 'user' ? 'student' : 'ai_reply') }, recordContext);
            if (sender === 'user' && captured) lastStudentOperationId = captured.operation.operationId;
            // An owner resolved after the wait also owns this message in the conversation archive.
            if (!message.captureScope && captured) captured.saved.then(() => { message.captureScope = recordContext.captureScope; }, () => {});
        }
        syncConversationArchive(sender === 'user' ? 'user-message' : 'assistant-message');
    }
    return messageContainer;
}


// Remove Loading Message Helper
function removeLoadingMessage() {
    if (currentLoadingElement && messagesEl && messagesEl.contains(currentLoadingElement)) {
        messagesEl.removeChild(currentLoadingElement);
    }
    currentLoadingElement = null;
}

// Format History for AI Helper
// APIS payload contract 2026-10-15.v1 for kz.bdfz.net: at most 256 KiB of request text (UTF-8 JSON). The history
// sent keeps the newest whole messages within KZ_HISTORY_BUDGET_BYTES (the latest one always) and tells the model
// how many earlier messages were left out; no message is cut.
const KZ_HISTORY_BUDGET_BYTES = 160 * 1024;
function formatHistoryForAI(history) {
    const lines = history.map(msg => {
        let roleName = msg.role;
        if (roleName === 'confucius' || roleName === 'ai') roleName = '孔子';
        else if (roleName === 'user') roleName = '用戶';
        else return null; // Exclude system, initial, loading messages
        return `${roleName}：\n${msg.content}`;
    }).filter(Boolean); // Filter out nulls
    const encoder = new TextEncoder();
    const kept = [];
    let used = 0;
    for (let i = lines.length - 1; i >= 0; i--) {
        const bytes = encoder.encode(JSON.stringify(lines[i])).length + 4;
        if (kept.length && used + bytes > KZ_HISTORY_BUDGET_BYTES) break;
        kept.unshift(lines[i]);
        used += bytes;
    }
    const omitted = lines.length - kept.length;
    return (omitted ? `（更早的 ${omitted} 条对话因篇幅省略）\n\n` : '') + kept.join('\n\n');
}


// Ask Gemini Helper with Retry
async function askGemini(prompt, callback, retryCount = 0, requestContext = learningContext()) {
    const MAX_RETRIES = 2;
    if (requestContext.sessionKey !== conversationSessionKey) return;
    requestContext = { ...requestContext, parentOperationId: requestContext.parentOperationId ?? lastStudentOperationId };

    if (isWaitingForAI && retryCount === 0) {
        console.warn("AI processing...");
        return;
    }
    if (retryCount === 0) disableInteractionButtons();

    const attempt = captureLearningOperation('ai.request', { prompt, attemptNumber: retryCount + 1 }, { actor:'system', status:'pending', parentOperationId:requestContext.parentOperationId, contentOrigin:'request_context' }, requestContext);
    // Persist the exact attempt before any provider request. Recording failures must
    // never enter the provider retry path (which could issue an unrecorded request).
    try {
        if (!attempt) throw new Error('LEARNING_RECORDER_NOT_READY');
        await attempt.saved;
    } catch {
        if (requestContext.sessionKey === conversationSessionKey) {
            removeLoadingMessage();
            enableInteractionButtons();
            callback('學習記錄尚未可靠保存，請保留此頁，登入或恢復記錄服務後再試。', true);
        }
        return;
    }
    if (requestContext.sessionKey !== conversationSessionKey) return;
    // Bounded wait (the gateway answers a credit-lane request inside 60 s, the site function inside 65 s); the captured attempt id travels with the call so the
    // gateway and ledger correlate the same logical request across its bounded attempts.
    return fetch(CLOUD_FLARE_WORKER_URL, {
        method: "POST",
        signal: AbortSignal.timeout(KZ_AI_TIMEOUT_MS),
        headers: { "Content-Type": "application/json", "X-Request-ID": String(attempt.operation.operationId) },
        body: JSON.stringify({ prompt: prompt })
    })
        .then(async response => {
            if (!response.ok) {
                const body = await response.json().catch(() => ({}));
                throw Object.assign(new Error(`AI請求失敗 (${response.status})`), { status: response.status, code: typeof body?.error_code === 'string' ? body.error_code : '', retryable: body?.retryable,
                    providerAttemptCount: Number.isSafeInteger(body?.provider_attempt_count) ? body.provider_attempt_count : null });
            }
            return response.json();
        })
        .then(async data => {
            const reply = captureLearningOperation('assistant.reply', { text: data.answer || '' }, { actor:'assistant', status:typeof data.answer === 'string' && data.answer ? 'succeeded' : 'failed', parentOperationId:attempt?.operation.operationId || '', contentOrigin:'ai_reply', assessment:{ reportedModel: typeof data.model === 'string' ? data.model : null, modelProvenance: typeof data.model === 'string' ? 'response_declared' : 'not_reported' } }, requestContext);
            // A storage error must not retry the provider or discard its completed reply.
            try { if (!reply) throw new Error('LEARNING_RECORDER_NOT_READY'); await reply.saved; }
            catch { showLearningRecordState({status:'storage_error'}); }
            if (requestContext.sessionKey !== conversationSessionKey) return;
            removeLoadingMessage();
            enableInteractionButtons();
            callback(data.answer || "AI 未能提供有效回答。", !data.answer, { alreadyRecorded:true, captureScope:requestContext.captureScope, operationId:reply?.operation.operationId, occurredAt:reply?.operation.occurredAt });
        })
        .catch(error => {
            captureLearningOperation('ai.failure', { errorClass:error.name || 'Error', httpStatus:error.status || null, attemptNumber:retryCount + 1 }, { actor:'system', status:'failed', parentOperationId:attempt?.operation.operationId || '', contentOrigin:'transport_result' }, requestContext);
            if (requestContext.sessionKey !== conversationSessionKey) return;

            // 重試機制：只重試暫時性故障；被拒絕或過大的請求不原樣重送（APIS 2026-10-15）
            if (retryCount < MAX_RETRIES && isTransientAiFailure(error)) {
                console.log(`Retrying... attempt ${retryCount + 1}`);
                setTimeout(() => {
                    askGemini(prompt, callback, retryCount + 1, requestContext);
                }, 1000 * (retryCount + 1)); // 指數退避
                return;
            }

            removeLoadingMessage();
            enableInteractionButtons();

            // 更友好的錯誤訊息
            let displayError = `唉，思緒略有阻塞，未能回應。`;
            if (error.message.includes("429")) displayError += " (似乎請求過於頻繁，請稍後再試)";
            else if (error.code === 'PAYLOAD_TOO_LARGE' || error.status === 413) displayError += " (這次對話內容過長，請開啟新的對話再問)";
            else if (error.code === 'UPSTREAM_OUTPUT_TOO_LARGE') displayError += " (回答異常過長，已停止自動重試，請稍後再問)";
            else if (error.name === 'TimeoutError' || error.name === 'AbortError') displayError += " (等待逾時，結果未確認；沒有自動重問，再問會重新呼叫 AI)";
            else if (error.status >= 500 && error.providerAttemptCount !== 0) displayError += " (上游未確認結果；沒有自動重問，再問會重新呼叫 AI)";
            else if (error.message.includes("502") || error.message.includes("503")) displayError += " (後端服務暫時無法連接)";
            else if (error.message.includes("network") || error.message.includes("Failed to fetch")) displayError += " (網絡連接問題，請檢查網絡)";
            else displayError += ` (${error.message})`;

            callback(displayError, true);
        });
}

// Transient (safe to retry automatically): a typed 5xx APIS refusal that proves zero provider dispatch
// (provider_attempt_count 0) and is not marked final. A timeout, network failure, unreadable reply or a 5xx
// without that proof leaves the first request's outcome unknown and is never resent automatically. 4xx (413
// and 429 included), PAYLOAD_TOO_LARGE, UPSTREAM_OUTPUT_TOO_LARGE (also as an older 503) and retryable:false never are.
const KZ_AI_TIMEOUT_MS = 70000;
function isTransientAiFailure(error) {
    if (error.code === 'PAYLOAD_TOO_LARGE' || error.code === 'UPSTREAM_OUTPUT_TOO_LARGE' || error.retryable === false) return false;
    if (error.providerAttemptCount !== 0) return false;
    return [500, 502, 503, 504].includes(error.status);
}

// AI 導師指令：避免角色扮演誘發文言腔，優先保證可讀性與語義準確。
const confuciusPersonaInstruction = "你是 AI论语的现代语文阅读导师，陪读者一起研读《论语》。不要扮演孔子本人，也不要模拟古人口吻。请一律用现代白话文回答，语言要平实、清楚、准确，让今天的中学生一读就懂：禁止使用文言或半文半白的腔调，避免堆砌生僻典故，避免为了仿古而产生歧义或误读。可以保持温和、耐心、循循善诱的老师风格，亲切地称呼提问者为“你”。讲解要立足《论语》原文和杨伯峻译注，并可吸收历代注疏（如集解、正义、集注等）的可靠观点，但都要用今天的话把意思和道理说明白。先讲结论，再分点展开；遇到不确定或多种解释时要明确说明，不要编造。篇幅适中，不啰嗦。请使用简体中文。";


/* ========== 按鈕點擊處理 ========== */

// Handle Yang Annotation Click
function handleYangAnnotationClick() {
    if (!currentAnalect || isWaitingForAI) return;

    // Clear history, set type, KEEP initial chapter message
    conversationHistory = []; currentInteractionType = 'yang';
    const firstMessage = messagesEl.querySelector('.message-container.chapter-display');
    messagesEl.innerHTML = '';
    if (firstMessage) messagesEl.appendChild(firstMessage);

    const translation = currentAnalect.translation || "（暫無譯文）";
    const annotations = currentAnalect.annotations || "（暫無注釋）";

    // 1. Add translation and annotations
    addMessage(`**譯文**\n${translation}`, 'confucius', false, { contentOrigin:'source_text', action:'translation.reveal' });
    addMessage(`**注釋**\n${annotations}`, 'confucius', false, { contentOrigin:'source_text', action:'annotations.reveal' });

    // 顯式查看譯文與注釋才是本產品的學習完成動作；選章、導航與自動隨機展示均不計完成。
    clearReadingNotices();
    const revision = readerRevision;
    const revealedChapter = currentAnalect;
    syncCompletedChapter(revealedChapter)
        .then((result) => {
            if (revision !== readerRevision) return;
            if (result?.status === 'synced' || result?.status === 'partial') markAsRead(revealedChapter.id);
            if (result?.status === 'partial') showCompletionRetry(revealedChapter, null);
        })
        .catch((error) => { if (revision === readerRevision) showCompletionRetry(revealedChapter, error); });

    // 2. ADD specific loading message
    addMessage("AI 正在和你一起分析這則內容⋯耐個心吧 🐶⋯", 'loading');

    // 3. Build Prompt
    const prompt = `${confuciusPersonaInstruction}\n\n本章 (${currentAnalect.title}):\n原文：${currentAnalect.text}\n譯文：${translation}\n註疏：${annotations}\n\n请结合《论语》全文思想和历代注疏，用现代白话把这一章的意思和道理讲清楚、讲透彻，帮助读者真正读懂。`;

    // 4. Call AI
    askGemini(prompt, (aiAnswer, isError, recordOptions) => {
        // Loading message removed inside askGemini
        if (!isError) {
            addMessage(aiAnswer, 'confucius', false, recordOptions);
            // 5. Hide button area, show input area
            if (inputAreaEl) inputAreaEl.style.display = "none";
            if (userInputAreaEl) userInputAreaEl.style.display = "flex";
            if (userInputEl) userInputEl.focus();
        } else {
            addMessage(aiAnswer, 'system', true);
            resetInteractionState(); // Reset on initial error
            // Re-add chapter text if reset happened
            if (currentAnalect) {
                const chapterMessage = addMessage(`**${currentAnalect.title}**\n\n${currentAnalect.text}`, 'system');
                if (chapterMessage) chapterMessage.classList.add('chapter-display');
            }
        }
    });
}

// Handle User Input
function handleUserInput() {
    if (!userInputEl || isWaitingForAI) return;
    const userText = userInputEl.value.trim();
    if (!userText) return;
    if (!currentInteractionType) { console.error("Interaction type not set!"); return; }

    // 1. Add user message
    addMessage(userText, 'user');
    userInputEl.value = "";
    trackDialogue(currentAnalect, userText);

    // 2. ADD specific animal loading message
    const randomAnimal = animals[Math.floor(Math.random() * animals.length)];
    addMessage(`AI 正在和你一起分析這則內容⋯耐個心吧 ${randomAnimal}⋯`, 'loading');

    // 3. Build Prompt
    const historyString = formatHistoryForAI(conversationHistory); // History now includes user/ai msgs
    let contextInfo = `當前討論之章節 (${currentAnalect.title}):\n原文：${currentAnalect.text}\n譯文與注釋已閱。`;
    const prompt = `${confuciusPersonaInstruction}\n\n${contextInfo}\n\n--- 對話歷史 ---\n${historyString}\n\n--- 请针对用户最新的提问继续作答，保持现代白话、清楚准确，不要改成文言腔 ---`;

    // 4. Call AI
    askGemini(prompt, (aiAnswer, isError, recordOptions) => {
        // Loading message removed inside askGemini
        addMessage(aiAnswer, isError ? 'system' : 'confucius', isError, recordOptions);
        if (userInputEl && !isError) userInputEl.focus();
    });
}


/* ========== 其他功能 ========== */

// Toggle Menu Visibility
function toggleMenu() {
    if (!chapterMenuEl || !toggleMenuBtnEl) return;
    const isHidden = chapterMenuEl.style.display === "none";
    chapterMenuEl.style.display = isHidden ? "flex" : "none"; // Use flex display
    toggleMenuBtnEl.textContent = isHidden ? "隱藏目錄" : "顯示目錄";
    // 更新 aria-expanded 屬性
    toggleMenuBtnEl.setAttribute('aria-expanded', isHidden ? 'true' : 'false');
    // Close any open sub-menu when hiding the main menu
    if (!isHidden && activeSubMenu) {
        if (activeSubMenu.container.contains(activeSubMenu.element)) {
            activeSubMenu.container.removeChild(activeSubMenu.element);
        }
        activeSubMenu.button.classList.remove('active');
        activeSubMenu = null;
    }
}

// Toggle Dark Mode
function toggleDarkMode() {
    document.body.classList.toggle("dark-mode");
    localStorage.setItem(STORAGE_KEYS.DARK_MODE, document.body.classList.contains("dark-mode") ? "enabled" : "disabled");
}

// Apply Dark Mode Preference on Load
function applyDarkModePreference() {
    if (localStorage.getItem(STORAGE_KEYS.DARK_MODE) === "enabled") {
        document.body.classList.add("dark-mode");
    }
}

/* ========== 進度記錄功能 ========== */

// 獲取已讀章節列表
function getReadProgress() {
    if (!reader) return [];
    try {
        const progress = localStorage.getItem(progressKey());
        const parsed = progress ? JSON.parse(progress) : [];
        const localIds = Array.isArray(parsed) ? parsed.map(id => String(id)) : [];
        return Array.from(new Set([...localIds, ...hydratedReadProgressCache]));
    } catch (e) {
        console.error("Error reading progress:", e);
        return hydratedReadProgressCache.slice();
    }
}

// 標記章節為已讀
function markAsRead(chapterId) {
    if (!reader) return;
    try {
        const progress = getReadProgress();
        const normalizedId = String(chapterId);
        if (!progress.includes(normalizedId)) {
            progress.push(normalizedId);
            hydratedReadProgressCache = progress;
            try { localStorage.setItem(progressKey(), JSON.stringify(progress)); } catch {}
            updateProgressDisplay();
            updateChapterMenuReadStatus();
        }
    } catch (e) {
        console.error("Error saving progress:", e);
    }
}

// 更新進度顯示
function projectDisplayChapterIds(rawIds) {
    if (!displayCatalogue || !Array.isArray(rawIds)) return [];
    return Array.from(new Set(rawIds.map(id => {
        if (typeof id !== 'number' && typeof id !== 'string') return null;
        return displayCatalogue.displayIds.get(String(id)) || null;
    }).filter(Boolean)));
}

function updateProgressDisplay() {
    const progress = projectDisplayChapterIds(getReadProgress());
    const total = displayCatalogue?.chapters.length || 0;
    const readCount = progress.length;

    // 更新頁面標題顯示進度
    const baseTitle = "AI論語";
    document.title = readCount > 0 && total > 0 ? `${baseTitle} (已讀 ${readCount}/${total})` : baseTitle;
}

// 更新目錄中已讀狀態
function updateChapterMenuReadStatus() {
    const progress = new Set(projectDisplayChapterIds(getReadProgress()));
    const inProgress = new Set(projectDisplayChapterIds(getInProgressChapters()));
    const subLinks = document.querySelectorAll('.sub-chapter-link');
    subLinks.forEach(link => {
        const chapterId = displayCatalogue?.displayIds.get(link.dataset.chapterId);
        if (!chapterId) {
            link.classList.remove('read', 'reading');
            return;
        }
        if (progress.has(chapterId)) {
            link.classList.add('read');
            link.classList.remove('reading');
        } else if (inProgress.has(chapterId)) {
            link.classList.add('reading');
            link.classList.remove('read');
        } else {
            link.classList.remove('read');
            link.classList.remove('reading');
        }
    });
}

// 進行中章節（僅記憶體緩存，server 為 source of truth）
let inProgressChapterCache = [];
function getInProgressChapters() {
    return inProgressChapterCache.slice();
}

// Never adopt unowned v1 history or retries. The UC scope is opaque and stable across logins.
async function hydrateReadProgressFromIdentity() {
    forgetReader();
    const pending = signoutPending();
    const revision = readerRevision;
    const identity = getIdentity();
    const evidence = window.KzLearningEvidence;
    if (signingOut || !identity?.api || !evidence?.readerScope || document.hidden) return;
    let payload;
    identifyingReader = (async () => {
        const scope = await evidence.readerScope(identity);
        if (revision !== readerRevision || signoutPending() !== pending) return null;
        if (!scope) {
            if (pending) await confirmSignout(pending);
            return null;
        }
        const headers = { 'X-KZ-Scope': scope };
        const previous = pending.split('.')[0];
        if (pending) {
            if (!/^[a-f0-9]{64}$/.test(previous)) return null;
            headers['X-KZ-Signout'] = previous;
        }
        try {
            const response = await fetch('/api/learning/progress', { headers, cache: 'no-store', redirect: 'error' });
            if (revision !== readerRevision || [401, 403, 409].includes(response.status)) return null;
            if (response.ok) payload = await response.json();
        } catch { /* Verified same-reader local fallback only when there is no signout hold. */ }
        if (revision !== readerRevision || await evidence.readerScope(identity) !== scope
            || revision !== readerRevision || signoutPending() !== pending) return null;
        const label = /^[a-f0-9]{64}$/.test(payload?.session) ? payload.session : '';
        if (pending) {
            if (!label || label === previous) return null;
            releaseReading(pending);
            if (signoutPending()) return null;
        }
        reader = { scope };
        updateProgressDisplay();
        updateChapterMenuReadStatus();
        restoreCompletionRetry(currentAnalect);
        return reader;
    })();
    const ticket = await identifyingReader;
    if (!ticket || reader !== ticket) return;
    try {
        const items = Array.isArray(payload?.items) ? payload.items : [];
        if (!items.length) return;

        const localDone = new Set(getReadProgress());
        const serverDone = [];
        const serverInProgress = [];

        const manifestKeys = new Set((learningManifest?.items || []).map(item => item.resourceKey));
        items.forEach(item => {
            const key = String(item?.itemKey || '');
            const meta = item?.meta && typeof item.meta === 'object' && !Array.isArray(item.meta) ? item.meta : {};
            if (item?.siteKey !== SITE_KEY || item?.itemType !== 'chapter'
                || !manifestKeys.has(key)
                || meta.evidenceSchema !== 'kz-learning-evidence-v1'
                || meta.manifestVersion !== learningManifest?.manifestVersion
                || meta.resourceKeySha256 !== learningManifest?.resourceKeySha256
                || meta.resourceKey !== key
                || meta.completionKind !== 'annotation_revealed'
                || meta.result !== 'completed') return;
            const chapterId = key.slice('chapter-'.length);
            // Current User Center listProgress returns the normalized percentage in meta.
            const progressPercent = meta.progressPercent ?? item.progressPercent;
            if (['done', 'completed'].includes(String(item.state || '').toLowerCase())
                && Number.isFinite(progressPercent) && progressPercent === 100) {
                serverDone.push(chapterId);
            }
        });

        // 合併：server done ∪ local done
        // Preserve only validated remote IDs in memory when localStorage is unavailable.
        hydratedReadProgressCache = Array.from(new Set(serverDone));
        const merged = Array.from(new Set([...localDone, ...serverDone]));
        try {
            localStorage.setItem(progressKey(), JSON.stringify(merged));
        } catch (e) { /* quota or private mode */ }

        inProgressChapterCache = serverInProgress.filter(id => !merged.includes(id));

        updateProgressDisplay();
        updateChapterMenuReadStatus();
    } catch (e) {
        // A failed progress read leaves only the already verified reader's history.
    }
}

/* ========== 書籤功能 ========== */

// 獲取書籤列表
function getBookmarks() {
    try {
        const bookmarks = localStorage.getItem(STORAGE_KEYS.BOOKMARKS);
        return bookmarks ? JSON.parse(bookmarks) : [];
    } catch (e) {
        console.error("Error reading bookmarks:", e);
        return [];
    }
}

// 切換書籤狀態
function toggleBookmark(chapterId) {
    try {
        const bookmarks = getBookmarks();
        const index = bookmarks.indexOf(chapterId);
        if (index === -1) {
            bookmarks.push(chapterId);
        } else {
            bookmarks.splice(index, 1);
        }
        localStorage.setItem(STORAGE_KEYS.BOOKMARKS, JSON.stringify(bookmarks));
        const chapter = allChapters.find(item => String(item.id) === String(chapterId));
        captureLearningOperation(index === -1 ? 'bookmark.add' : 'bookmark.remove', { chapterId }, { status:'succeeded' }, { ...learningContext(), chapterId, chapterTitle:chapter?.title || '' });
        return index === -1; // 返回是否添加了書籤
    } catch (e) {
        console.error("Error toggling bookmark:", e);
        return false;
    }
}

// 檢查是否已收藏
function isBookmarked(chapterId) {
    return getBookmarks().includes(chapterId);
}

// 獲取統計信息
function getStats() {
    const progress = projectDisplayChapterIds(getReadProgress());
    const bookmarks = projectDisplayChapterIds(getBookmarks());
    const total = displayCatalogue?.chapters.length || 0;
    return {
        readCount: progress.length,
        bookmarkCount: bookmarks.length,
        totalChapters: total,
        readPercentage: total > 0 ? Math.round((progress.length / total) * 100) : 0
    };
}
