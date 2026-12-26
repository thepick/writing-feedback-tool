/* =============================================================================
   OpenRouter client - single-model retries/timeouts, response parsing,
   text/image request wrappers. Extracted from 10-main-app.js (decompose-20261016).
   Classic script; global names unchanged, loaded before 10-main-app.js.
   ============================================================================= */

function sleepMs(ms) {
    return new Promise(function(resolve) { setTimeout(resolve, ms); });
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

function parseOpenRouterResponse(res, rawText) {
    if (!res.ok) {
        var statusMessage = summarizeOpenRouterFailure(res.status, rawText);
        throw openRouterFailure("OpenRouter error " + res.status + ": " + statusMessage, res);
    }

    var data;
    try {
        data = JSON.parse(rawText);
    } catch (e) {
        throw new Error("OpenRouter returned non-JSON");
    }

    if (!data || typeof data !== "object") throw new Error("Unexpected OpenRouter response shape");
    if (data.error) {
        var status = Number(data.error.code) || 0;
        throw openRouterFailure("OpenRouter payload error " + status, { status: status });
    }

    if (!Array.isArray(data.choices) || !data.choices.length) {
        throw new Error("OpenRouter returned no choices");
    }

    var choice = data.choices[0];
    if (choice && (choice.error || (choice.message && choice.message.refusal) ||
        (choice.finish_reason != null && choice.finish_reason !== 'stop'))) {
        throw openRouterFailure("Incomplete provider response", {kind: 'incomplete'});
    }
    if (!choice || !choice.message || typeof data.choices[0].message.content !== "string") {
        throw new Error("Unexpected OpenRouter response shape");
    }
    if (!data.choices[0].message.content.trim()) {
        throw new Error("OpenRouter returned empty content");
    }

    return data.choices[0].message.content;
}

// Stop waiting even when a browser or network wrapper ignores the abort signal.
async function readOpenRouterReply(payload, signal) {
    var abort;
    var stopped = new Promise(function(resolve, reject) {
        abort = function() { reject(Object.assign(new Error('Request stopped'), {name:'AbortError'})); };
        signal.addEventListener('abort', abort, {once:true});
    });
    try {
        var request = fetch("https://openrouter.ai/api/v1/chat/completions", {
            method: "POST",
            headers: {
                "Authorization": "Bearer " + API_KEY,
                "Content-Type": "application/json",
                "HTTP-Referer": window.location.href,
                "X-OpenRouter-Title": "Writing Feedback Tool"
            },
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

async function requestOpenRouterWithFallback(primaryModel, payloadBuilder, options) {
    var requestContext = typeof activeAnalysisContext !== "undefined" ? activeAnalysisContext : null;
    if (cancelAnalysis) throw new Error("Analysis cancelled by user.");
    if (!analysisAbortController) analysisAbortController = new AbortController();

    options = options || {};
    var models = buildFallbackModelList(primaryModel, !!options.isImageRequest);
    var attempts = [];
    var lastError = null;
    var maxRetriesPerModel = options.maxRetriesPerModel == null ? 2 : options.maxRetriesPerModel;

    function parseCurrentOpenRouterResponse(res, rawText) {
        if (requestContext) assertCurrentAnalysisContext(requestContext);
        return parseOpenRouterResponse(res, rawText);
    }

    function prepareOpenRouterRetry(e) {
        if (requestContext) assertCurrentAnalysisContext(requestContext);
        if (e && e.name === "AbortError") {
            if (cancelAnalysis) {
                throw new Error("Analysis cancelled by user.");
            }
            // Timeout-based abort uses the same controller. Recreate it so retries are possible.
            analysisAbortController = new AbortController();
            lastError = openRouterFailure("OpenRouter request timed out after 90 seconds.", { status: 408, kind: "timeout" });
        } else {
            lastError = e;
        }

        if (cancelAnalysis) throw new Error("Analysis cancelled by user.");

        checkOpenRouterRetry();
    }

    function checkOpenRouterRetry() {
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

    for (var m = 0, attempt = 0; m < models.length;) {
        var model = models[m];
        if (!(attempt <= maxRetriesPerModel)) {
            m++;
            attempt = 0;
            continue;
        }
        if (requestContext) assertCurrentAnalysisContext(requestContext);
        if (cancelAnalysis) throw new Error("Analysis cancelled by user.");
        if (refreshApiKeyRuntimeValue() === false) throw getWftApiKeyStorageError();
        if (!API_KEY) {
            throw new Error('No API key found. Open Settings and paste your OpenRouter API key.');
        }
        const requestController = analysisAbortController;
        const timeoutMs = 90000;
        const stopProgress = requestContext?.trackRequest?.(requestContext.phase, attempt > 0, timeoutMs);
        const timeoutId = setTimeout(() => requestController.abort(), timeoutMs);
        try {
            const reply = await readOpenRouterReply(payloadBuilder(model), requestController.signal);
            return parseCurrentOpenRouterResponse(reply.response, reply.text);
        } catch (e) {
            prepareOpenRouterRetry(e);
        } finally {
            clearTimeout(timeoutId);
            if (stopProgress) stopProgress();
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
