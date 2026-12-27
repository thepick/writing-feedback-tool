/* =============================================================================
   Diff / correction engine - tokenize, LCS diff, markdown helpers, corrected render.
   Extracted from 10-main-app.js (decompose-20261016). Classic script; global
   names unchanged, loaded before 10-main-app.js.
   ============================================================================= */

function cleanFeedbackDisplay(text) {
    return String(text ?? '').replace(/\x60+([^\x60\n]+)\x60+/g, '$1');
}

function renderMarkdownBold(s) {
    // Convert **text** into <strong>text</strong> after escaping HTML
    var escaped = escapeHtml(cleanFeedbackDisplay(s));
    return escaped.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

function normalizeDiffToken(token) {
    return String(token || "").normalize("NFC").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').toLowerCase();
}

function buildLcsMatrix(a, b) {
    var normalizedA = a.map(normalizeDiffToken);
    var normalizedB = b.map(normalizeDiffToken);
    var rows = a.length + 1;
    var cols = b.length + 1;
    // shortcut: the full LCS matrix still uses quadratic space, revisit if longer essays remain slow.
    var dp = [];
    for (var i = 0; i < rows; i++) {
        dp[i] = new Array(cols).fill(0);
    }
    for (var ai = a.length - 1; ai >= 0; ai--) {
        for (var bi = b.length - 1; bi >= 0; bi--) {
            if (normalizedA[ai] === normalizedB[bi]) dp[ai][bi] = dp[ai + 1][bi + 1] + 1;
            else dp[ai][bi] = Math.max(dp[ai + 1][bi], dp[ai][bi + 1]);
        }
    }
    return dp;
}

// All ranges are half-open UTF-16 offsets into the two untouched strings.
function diffTokens(text) {
    return Array.from(text.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’‘‑‐-][\p{L}\p{M}\p{N}]+)*|[^\s]/gu));
}

function tokenizeForDiff(text) {
    return diffTokens(String(text || "")).map(function(t) { return t[0]; });
}

// Keep the two sides of a repair linked only when the verb itself survives.
function sameCorrectionVerb(before, after) {
    if (!/^[a-z]+$/.test(before) || !/^[a-z]+$/.test(after)) return false;
    const base = before.replace(/([^aeiou])ies$/, '$1y').replace(/(go|do)es$/, '$1').replace(/(?<!s)s$/, '');
    const past = { come:'came', do:'did', fly:'flew', get:'got', go:'went', know:'knew',
        make:'made', run:'ran', say:'said', see:'saw', take:'took', think:'thought', write:'wrote' };
    const pastTense = past[base] || base.replace(/e$/, '').replace(/([^aeiou])y$/, '$1i') + 'ed';
    return after === base || after === pastTense;
}

function indirectQuestionLead(source, target, from, start) {
    const lead = /\b(ask|wonder)(?:s|ed)? (where|when|why|how) $/i;
    const question = source.slice(Math.max(0, from - 24), from).match(lead);
    const corrected = target.slice(Math.max(0, start - 24), start).match(lead);
    return question && corrected && question[1] === corrected[1] && question[2] === corrected[2];
}

function pairedGrammarRepair(source, target, prior, from, start, before, after) {
    const subject = source.slice(prior.to, from).trim();
    if (subject.toLowerCase() !== target.slice(prior.start, start).trim().toLowerCase()) return false;
    // A modifier can move after its noun in a relative clause. Both words must survive.
    if (!before && /^\p{L}+$/u.test(subject) && /^\p{L}+$/u.test(prior.before)) {
        const modifier = after.match(/^(?:that|which) (?:is|are) (?:the )?(\p{L}+)$/u);
        if (modifier && modifier[1] === prior.before) return true;
    }
    // Coordinated subject with corrected pronoun case and agreement or tense.
    if (/^me and$/i.test(prior.before) && /^my \p{L}+$/iu.test(subject) && /^and I /.test(after)) {
        return sameCorrectionVerb(before, after.slice(6));
    }
    // The auxiliary in an indirect question moves into the verb's inflection.
    if (/^(?:do|does|did)$/.test(prior.before) && /^(?:the \p{L}+|I|we|you|he|she|they|it)$/u.test(subject)) {
        return indirectQuestionLead(source, target, prior.from, prior.start) && sameCorrectionVerb(before, after);
    }
    // A single exclamation can move behind its speaker and reporting verb.
    const speech = after.match(/^([a-z]+), (?:"(\p{L}+)!"|“(\p{L}+)!”)$/u);
    const verb = before.replace(/[.!]$/, '');
    return speech && (speech[2] || speech[3]) === prior.before && /^(?:ouch|wow|oh|hey|help|hooray|oops|yikes|aha|yay)$/i.test(prior.before)
        && /(?:^|[.!?])\s*$/.test(source.slice(0, prior.from)) && /^(?:I|we|you|he|she|they)$/i.test(subject)
        && /^(?:shout|yell|cry|say|call|whisper)$/.test(verb) && sameCorrectionVerb(verb, speech[1]);
}

function correctionEdits(source, target) {
    source = String(source || ""); target = String(target || "");
    var a = diffTokens(source), b = diffTokens(target);
    var left = a.map(function(t) { return t[0]; }), right = b.map(function(t) { return t[0]; });
    var i = 0, j = 0, m = a.length, n = b.length, edits = [];
    function same(x, y) { return normalizeDiffToken(left[x]) === normalizeDiffToken(right[y]); }
    function span(tokens, first, last, text) {
        var start = first < tokens.length ? tokens[first].index : text.length;
        return [start, first === last ? start : tokens[last - 1].index + tokens[last - 1][0].length];
    }
    function record(x, y, tooLarge) {
        var [from, to] = span(a, x, i, source), [start, end] = span(b, y, j, target);
        var before = source.slice(from, to), after = target.slice(start, end);
        var removed = writingWords(before), added = writingWords(after);
        var type = !removed.length && !added.length ? 'punctuation' : 'grammar';
        if (removed.length && !added.length) {
            var word = normalizeDiffToken(removed[0]);
            var duplicate = removed.length === 1 && (normalizeDiffToken(left[x-1]) === word || normalizeDiffToken(left[i]) === word);
            // In an indirect question the auxiliary may be the only edit.
            const indirect = /^(?:do|does|did)$/.test(before) && !after &&
                indirectQuestionLead(source, target, from, start) &&
                /^(?:the \p{L}+|I|we|you|he|she|they|it) \p{L}+\b/u.test(target.slice(start, start + 80)) &&
                source.slice(to).trimStart() === target.slice(start);
            if (!duplicate && !indirect) type = 'review';
        }
        if (removed.length && added.length) {
            var letters = function(value) { return normalizeDiffToken(value).replace(/[^\p{L}\p{M}\p{N}]/gu, ''); };
            if (letters(before) === letters(after)) type = 'punctuation';
            else if (Math.abs(removed.length-added.length) >= 2) type = 'review';
        }
        if (tooLarge || Math.max(removed.length, added.length) > 4) type = 'review';
        // Moving the subject to the start of a sentence may also capitalize it.
        const index = edits.length - (edits.at(-1)?.type === 'capitalization' ? 2 : 1);
        const prior = edits[index];
        if (!tooLarge && prior?.type === 'review' && !prior.after &&
            pairedGrammarRepair(source, target, prior, from, start, before, after)) {
            edits.splice(index, edits.length - index, {from:prior.from, to, start:prior.start, end,
                before:source.slice(prior.from,to), after:target.slice(prior.start,end), type:'grammar'});
            return;
        }
        edits.push({from, to, start, end, before, after, type});
    }
    function match(x,y) {
        if (left[x] === right[y]) return;
        var from=a[x].index, start=b[y].index;
        var type=left[x].toLowerCase() === right[y].toLowerCase() ? 'capitalization' : 'punctuation';
        edits.push({from,to:from+left[x].length,start,end:start+right[y].length,before:left[x],after:right[y],type});
    }
    // Long essays often differ in a single short passage. Bound the matrix to that passage.
    while (i < m && j < n && same(i,j)) { match(i,j); i++; j++; }
    while (m > i && n > j && same(m-1,n-1)) { m--; n--; }
    var offset = i;
    if ((m-i)*(n-j) > 4000000) {
        i=m; j=n; record(offset,offset,true);
        return edits;
    }
    var matrix = buildLcsMatrix(left.slice(i,m), right.slice(j,n));
    while (i < m || j < n) {
        if (i < m && j < n && same(i,j)) { match(i,j); i++; j++; continue; }
        var x=i, y=j;
        while (i < m || j < n) {
            if (i < m && j < n && same(i,j)) break;
            if (j === n || (i < m && matrix[i-offset+1][j-offset] >= matrix[i-offset][j-offset+1])) i++;
            else j++;
        }
        record(x,y,false);
    }
    while (m < a.length) match(m++,n++);
    return edits;
}

function compareCorrection(original, reply) {
    var plain = stripCorrectionMarkdown(reply);
    var edits = correctionEdits(original, plain);
    var groups = [], review = [];
    // A reporting verb and the direct quotation that follows form one teaching unit.
    var quotes = Array.from(plain.matchAll(/(?:(?:said|asked|replied|told|answered|called|shouted|whispered|cried|yelled|says|wrote)\s*[,:]?\s*)?(?:"[^"]+"|“[^”]+”|‘[^’]+’|(?<!\p{L})'[^']+'(?!\p{L}))/giu));
    for (var edit of edits) {
        if (edit.type === 'review') {
            review.push(edit.before ? 'Removed “' + edit.before + '”' + (edit.after ? ' and substituted “' + edit.after + '”' : '') + '.' : 'Check the added passage.');
            continue;
        }
        if (edit.type !== 'grammar') continue;
        var quote = quotes.find(function(q) {
            return edit.start < q.index + q[0].length && edit.end >= q.index;
        });
        var start = quote ? Math.min(edit.start,quote.index) : edit.start;
        var end = quote ? Math.max(edit.end,quote.index+quote[0].length) : edit.end;
        var previous = groups[groups.length-1];
        if (previous && (start < previous.end || !plain.slice(previous.end,start).trim())) {
            previous.end = Math.max(previous.end,end);
        } else groups.push({start,end});
        edit.group = groups.length;
    }
    var cursor = 0, markup = '';
    for (var group of groups) {
        if (group.start === group.end) continue;
        markup += plain.slice(cursor,group.start) + '**' + plain.slice(group.start,group.end) + '**';
        cursor = group.end;
    }
    return {edits, groups, markup:markup + plain.slice(cursor),
        review:review.length ? review.join(' ') + ' Check the original before grading. Grammar and the overall grade are withheld.' : ''};
}

function getDiffOperations(originalText, correctedText) {
    return correctionEdits(originalText, stripCorrectionMarkdown(correctedText)).filter(function(e) {
        return e.type !== 'capitalization';
    }).map(function(e) {
        return {removed:tokenizeForDiff(e.before), added:tokenizeForDiff(e.after)};
    });
}

function normalizeCorrectionMarkup(text) {
    return String(text || "")
        .replace(/\r\n?/g, "\n")
        .trim();
}

function plainTextToStoryHtml(text) {
    return escapeHtml(text).replace(/\n/g, "<br>");
}

function splitStoryTitleAndBody(text) {
    var normalized = normalizeCorrectionMarkup(text || "");
    if (!normalized) return { title: "", body: "" };
    return extractWritingTitleParts(normalized);
}

function buildStoryHtmlWithTitle(text) {
    var parts = splitStoryTitleAndBody(text);
    if (!parts.title && !parts.body) return "";
    if (!parts.title) return plainTextToStoryHtml(parts.body);
    return '<span class="story-title-line">' + escapeHtml(parts.title) + '</span>' + plainTextToStoryHtml(parts.body);
}

function renderSimpleMarkdown(text) {
    var normalized = String(text || "").replace(/\r\n?/g, "\n");
    if (!normalized) return "";
    var safe = escapeHtml(normalized);
    safe = safe.replace(/\*\*([^*\n][\s\S]*?)\*\*/g, '<strong>$1</strong>');
    safe = safe.replace(/\n\n+/g, '<br><br>');
    safe = safe.replace(/\n/g, '<br>');
    return safe;
}

function renderCorrectionInline(text) {
    var segments = String(text || "").split(/(\*\*[\s\S]+?\*\*)/g);
    var html = [];
    for (var i = 0; i < segments.length; i++) {
        var segment = segments[i];
        if (!segment) continue;
        if (/^\*\*[\s\S]+\*\*$/.test(segment)) {
            html.push('<span class="corrected-highlight" title="Grammar correction">' + escapeHtml(segment.slice(2, -2)) + '</span>');
        } else {
            html.push(escapeHtml(segment));
        }
    }
    return html.join("");
}

function renderCorrectionMarkdown(text) {
    var normalized = normalizeCorrectionMarkup(text);
    if (!normalized) return "";
    var parts = splitStoryTitleAndBody(normalized);
    var bodyHtml = renderCorrectionInline(String(parts.body || "")).replace(/\n/g, "<br>");
    if (!parts.title) return bodyHtml;
    return '<span class="story-title-line">' + renderCorrectionInline(parts.title) + '</span>' + bodyHtml;
}

function buildMinimalCorrectionMarkup(originalText, correctedText) {
    return compareCorrection(originalText, correctedText).markup;
}

function renderCorrected(originalText, correctedText) {
    return renderCorrectionMarkdown(buildMinimalCorrectionMarkup(originalText, correctedText));
}

function correctionNote(report) {
    if (!report) return '';
    if (report.review) return report.review;
    return report.edits.filter(function(e) { return e.before && !e.after; })
        .map(function(e) { return 'Removed “' + e.before + '”.'; }).join(' ');
}
