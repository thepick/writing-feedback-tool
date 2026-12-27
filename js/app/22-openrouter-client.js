/* =============================================================================
   Chat Completions client - OpenAI first, OpenRouter as backup,
   text/image request wrappers. Extracted from 10-main-app.js (decompose-20261016).
   Classic script; global names unchanged, loaded before 10-main-app.js.
   ============================================================================= */

function sleepMs(ms) {
    return new Promise(function(resolve) { setTimeout(resolve, ms); });
}

var OPENAI_MODEL = 'gpt-6.1-terra';

function getOpenAiKey() {
    return window.document?.getElementById('openAiKeyInput')?.value.trim() || '';
}

function looksLikeOpenAiKey(key) {
    // Also catch pasted shell assignments and Authorization headers.
    return /(?:^|[^a-z0-9_-])sk-(?!or-)/i.test(key);
}

function validOpenAiFormat(key) {
    return /^sk-(?!or-)[A-Za-z0-9_-]+$/.test(key);
}

function buildFallbackModelList() {
    return [DEFAULT_MODEL];
}

function isRetryableOpenRouterStatus(status) {
    // Only an explicit rate-limit rejection is safe to replay automatically.
    return status === 429;
}

function summarizeOpenRouterFailure(status, rawText) {
    var text = String(rawText || "");
    if (status === 401) return "Authentication failed. The API key may be invalid, expired, revoked, or rejected by the selected provider.";
    if (status === 402) return "The account or API key may not have enough credits.";
    var upstreamStatus = status === 502 || status === 503 || status === 504;
    var upstreamText = /Upstream Response Error|Provider returned error|Decode transfer failed|KVTransferError/i.test(text);
    if (upstreamStatus || upstreamText) {
        return "The model provider had a temporary upstream failure.";
    }
    if (status === 429) return "The request was rate-limited by the provider.";
    if (status === 408) return "The request timed out.";
    if (!status && /Failed to fetch|NetworkError|network/i.test(text)) return "A network error interrupted the request.";
    return "The provider returned an unexpected error.";
}

function openRouterFailure(message, cause) {
    var error = new Error(message);
    error.status = Number(cause && cause.status) || 0;
    error.kind = cause && cause.kind || (error.status ? 'provider'
        : /Failed to fetch|NetworkError|network|Load failed/i.test(cause && cause.message) ? 'network' : 'response');
    return error;
}

function normalizeOpenRouterError(prefix, err) {
    if (err.message === "Analysis cancelled by user.") return err;
    return openRouterFailure(prefix + ": " + err.message, err);
}

function parseOpenRouterResponse(res, rawText, provider = 'OpenRouter') {
    if (!res.ok) {
        var statusMessage = summarizeOpenRouterFailure(res.status, rawText);
        throw openRouterFailure(provider + " error " + res.status + ": " + statusMessage, res);
    }

    var data;
    try {
        data = JSON.parse(rawText);
    } catch (e) {
        throw new Error(provider + " returned non-JSON");
    }

    if (!data || typeof data !== "object") throw new Error("Unexpected " + provider + " response shape");
    if (data.error) {
        var status = Number(data.error.code) || 0;
        throw openRouterFailure(provider + " payload error " + status, { status: status });
    }

    if (!Array.isArray(data.choices) || !data.choices.length) {
        throw new Error(provider + " returned no choices");
    }

    var choice = data.choices[0];
    if (choice && (choice.error || (choice.message && choice.message.refusal) ||
        (choice.finish_reason != null && choice.finish_reason !== 'stop'))) {
        throw openRouterFailure("Incomplete provider response", {kind: 'incomplete'});
    }
    if (!choice || !choice.message || typeof data.choices[0].message.content !== "string") {
        throw new Error("Unexpected " + provider + " response shape");
    }
    if (!data.choices[0].message.content.trim()) {
        throw new Error(provider + " returned empty content");
    }

    return data.choices[0].message.content;
}

// Stop waiting even when a browser or network wrapper ignores the abort signal.
async function readProviderReply(payload, signal, openAiKey) {
    var abort;
    var stopped = new Promise(function(resolve, reject) {
        abort = function() { reject(Object.assign(new Error('Request stopped'), {name:'AbortError'})); };
        signal.addEventListener('abort', abort, {once:true});
    });
    try {
        var url = openAiKey ? "https://api.openai.com/v1/chat/completions" : "https://openrouter.ai/api/v1/chat/completions";
        var headers = { "Authorization": "Bearer " + (openAiKey || API_KEY), "Content-Type": "application/json" };
        if (openAiKey) {
            payload.store = false;
            payload.reasoning_effort = 'low';
            delete payload.temperature;
        } else {
            headers["HTTP-Referer"] = window.location.href;
            headers["X-OpenRouter-Title"] = "Writing Feedback Tool";
        }
        var request = fetch(url, {
            method: "POST",
            headers: headers,
            redirect: "error",
            referrerPolicy: "no-referrer",
            body: JSON.stringify(payload),
            signal: signal
        });
        var response = await Promise.race([request, stopped]);
        var text = await Promise.race([response.text(), stopped]);
        return {response, text};
    } finally {
        signal.removeEventListener('abort', abort);
    }
}

function openAiRejection(reply) {
    var status = reply.response.status;
    if (status === 429) {
        var error;
        try { error = JSON.parse(reply.text)?.error; } catch (_) {}
        if (error?.code === 'credit_balance_exhausted' || error?.code === 'insufficient_quota' || error?.type === 'insufficient_quota') status = 402;
    }
    if (status === 401) return openRouterFailure('OpenAI rejected your API key.', {status});
    if (status === 402) return openRouterFailure('Check your OpenAI credit balance.', {status});
    if (status === 429) return openRouterFailure('OpenAI reached a rate limit.', {status});
    return null;
}

async function requestOpenRouterWithFallback(primaryModel, payloadBuilder, options) {
    var requestContext = typeof activeAnalysisContext !== "undefined" ? activeAnalysisContext : null;
    if (cancelAnalysis) throw new Error("Analysis cancelled by user.");
    if (!analysisAbortController) analysisAbortController = new AbortController();

    options = options || {};
    var models = buildFallbackModelList(primaryModel, !!options.isImageRequest);
    var attempts = [];
    var lastError = null;
    var maxRetriesPerModel = options.maxRetriesPerModel == null ? 2 : options.maxRetriesPerModel;

    async function send(model, retrying, openAiKey) {
        const controller = analysisAbortController;
        const timeoutMs = 90000;
        const stopProgress = requestContext?.trackRequest?.(requestContext.phase, retrying, timeoutMs);
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            return await readProviderReply(payloadBuilder(model), controller.signal, openAiKey);
        } catch (e) {
            if (cancelAnalysis) throw new Error("Analysis cancelled by user.");
            if (e.name !== 'AbortError') throw e;
            analysisAbortController = new AbortController();
            throw openRouterFailure((openAiKey ? 'OpenAI' : 'OpenRouter') + " request timed out after 90 seconds.", { status: 408, kind: "timeout" });
        } finally {
            clearTimeout(timer);
            if (stopProgress) stopProgress();
        }
    }

    function checkCurrent() {
        if (requestContext) assertCurrentAnalysisContext(requestContext);
        if (cancelAnalysis) throw new Error("Analysis cancelled by user.");
    }

    function result(reply, model, provider) {
        var content = parseOpenRouterResponse(reply.response, reply.text, provider);
        if (requestContext) {
            var used = requestContext.usedModels ||= {};
            var phase = requestContext.phase || 'text extraction';
            used[phase === 'text extraction' ? 'page ' + requestContext.extractionPage : phase] = model;
        }
        return content;
    }

    function prepareOpenRouterRetry(e) {
        checkCurrent();
        lastError = e;
        var status = lastError && lastError.status ? Number(lastError.status) : 0;
        var summary = summarizeOpenRouterFailure(status, lastError && lastError.message ? lastError.message : "");
        attempts.push(model + " attempt " + (attempt + 1) + ": " + summary);

        var retryable = isRetryableOpenRouterStatus(status);
        var hasAnotherAttemptSameModel = attempt < maxRetriesPerModel;
        var hasAnotherModel = m < models.length - 1;

        if (!(retryable && (hasAnotherAttemptSameModel || hasAnotherModel))) {
            throw openRouterFailure("OpenRouter request failed: " + (lastError.message || String(lastError)), lastError);
        }
    }

    checkCurrent();
    const openAiKey = getOpenAiKey();
    if (!openAiKey && window.wftOpenAiReadFailed) {
        throw openRouterFailure('Could not read your saved OpenAI key. Check Settings.', {kind:'key-read'});
    }
    if (openAiKey && !requestContext?.backupReason) {
        if (!validOpenAiFormat(openAiKey)) {
            throw openRouterFailure('Check the OpenAI API key in Settings.', {status:401});
        }
        const reply = await send(OPENAI_MODEL, false, openAiKey);
        checkCurrent();
        if (getOpenAiKey() !== openAiKey) throw new Error('OpenAI key changed. Try again.');
        // Only explicit HTTP rejections may cross providers. Never replay uncertain work.
        const rejection = openAiRejection(reply);
        if (!rejection) return result(reply, OPENAI_MODEL, 'OpenAI');
        if (!getApiKeyInputValue() || looksLikeOpenAiKey(getApiKeyInputValue())) throw rejection;
        if (requestContext) requestContext.backupReason = rejection.message;
        showAiBackup(rejection.message);
    }

    for (var m = 0, attempt = 0; m < models.length;) {
        var model = models[m];
        if (!(attempt <= maxRetriesPerModel)) {
            m++;
            attempt = 0;
            continue;
        }
        checkCurrent();
        if (refreshApiKeyRuntimeValue() === false) throw getWftApiKeyStorageError();
        if (!API_KEY) {
            throw new Error('No API key found. Add an OpenAI or OpenRouter key in Settings.');
        }
        if (looksLikeOpenAiKey(API_KEY)) throw openRouterFailure('Check the OpenRouter API key in Settings.', {status:401});
        try {
            const reply = await send(model, attempt > 0, '');
            checkCurrent();
            return result(reply, model, 'OpenRouter');
        } catch (e) {
            prepareOpenRouterRetry(e);
        }
        await sleepMs(Math.min(1200 * (attempt + 1), 3000));
        attempt++;
    }

    throw new Error("OpenRouter request failed: " + (lastError && lastError.message ? lastError.message : "Unknown error") + (attempts.length ? " Attempts: " + attempts.join(" | ") : ""));
}

async function callOpenRouter(model, prompt) {
    try {
        return await requestOpenRouterWithFallback(model, function(activeModel) {
            return {
                model: activeModel,
                temperature: 0.2,
                messages: [
                    { role: "user", content: prompt }
                ]
            };
        }, { isImageRequest: false, maxRetriesPerModel: 1 });
    } catch (e) {
        throw normalizeOpenRouterError("Writing analysis failed", e);
    }
}


async function callOpenRouterImage(model, prompt, imageDataUrl) {
    try {
        return await requestOpenRouterWithFallback(model, function(activeModel) {
            return {
                model: activeModel,
                temperature: 0,
                messages: [
                    {
                        role: "user",
                        content: [
                            { type: "text", text: prompt },
                            { type: "image_url", image_url: { url: imageDataUrl } }
                        ]
                    }
                ]
            };
        }, { isImageRequest: true, maxRetriesPerModel: 1 });
    } catch (e) {
        throw normalizeOpenRouterError("Image extraction failed", e);
    }
}
