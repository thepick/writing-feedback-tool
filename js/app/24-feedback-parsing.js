/* =============================================================================
   Parse the three-step assessment response without composing feedback. Extracted from 10-main-app.js (decompose-20261016). Classic
   script; global names unchanged, loaded before 10-main-app.js.
   ============================================================================= */

// Validate provider scores before local adjustments.
function incompleteAssessment() {
    return openRouterFailure('Incomplete assessment response', {kind: 'incomplete'});
}

function requireCorrection(reply, original) {
    var text = String(reply || '').replace(/^#\s*Corrected Story\s*/i, '').replace(/\*\*/g, '').trim();
    if (text === original.trim()) return;
    // A returned prefix is especially dangerous when the provider omits finish_reason.
    if (original.startsWith(text) && /[\p{L}\p{N}]/u.test(original.slice(text.length))) throw incompleteAssessment();
    var remaining = new Map();
    var input = original.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
    input.forEach(function(word) { remaining.set(word, (remaining.get(word) || 0) + 1); });
    var words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
    var shared = 0;
    words.forEach(function(word) {
        if (remaining.get(word)) { shared++; remaining.set(word, remaining.get(word) - 1); }
    });
    // This is a conservative admission check for a minimal correction, never a grading rule.
    if (!words.length || 2 * shared < Math.max(input.length, words.length)) throw incompleteAssessment();
}

function requireRubric(reply, categories) {
    var recognized = false;
    CATEGORY_KEYS.forEach(function(key) {
        var item = categories[key];
        if (item && parseRubricScore(item.score) != null) recognized = true;
        // A malformed score is not an absent heading. Never inherit through it.
        var label = key.replace(' & ', ' (?:&|and) ');
        var heading = new RegExp('^\\s*[-#*\\d. \\t]*(?:Clear )?' + label + '(?:\\*\\*)?\\s*[:\\-]', 'im');
        if (!heading.test(reply)) return;
        if (!item || (item.score != null && parseRubricScore(item.score) == null)) throw incompleteAssessment();
        if (item.score == null && !new RegExp(heading.source + '[*\\s]*(?:\\(?score[ \\t]*[:\\-]?[ \\t]*)?Missing\\b', 'im').test(reply)) throw incompleteAssessment();
        if (reply.match(new RegExp(heading.source, 'gim')).length !== 1) throw incompleteAssessment();
        if (item.score != null && (!/\p{L}/u.test(item.reason) ||
            /^(?:\d+\s*\/\s*10\b|(?:or\s+)?\d+\s*$|missing\b)/i.test(item.reason))) throw incompleteAssessment();
    });
    if (!recognized) throw incompleteAssessment();
}

function parseStep1(step1Text, originalText, targetWords) {
    var result = {
        correctedStory: "",
        errorCounts: { grammar: 0, punctuation: 0, spelling: 0 },
        sentenceCount: null,
        wordsPerSentence: "",
        varietyScore: null,
        flowRating: "",
        flowTip: "",
        quickRubric: {}
    };

    var correctedMatch = step1Text.match(/#\s*Corrected Story\s*([\s\S]*)$/i);
    if (correctedMatch) result.correctedStory = correctedMatch[1].trim();
    if (!result.correctedStory) {
        result.correctedStory = String(step1Text || "").replace(/^```[a-zA-Z]*\n?/, "").replace(/```$/, "").trim();
    }

    result.corrections = compareCorrection(originalText, result.correctedStory);
    result.correctedStory = result.corrections.markup;
    result.errorCounts.grammar = result.corrections.groups.length;
    result.errorCounts.punctuation = result.corrections.edits.filter(function(edit) { return edit.type === 'punctuation'; }).length;
    return result;
}

// Read one labeled line only. An empty field must never consume the next label.
function feedbackFieldValue(value) {
    var text = cleanFeedbackDisplay(value).trim();
    var marker = text.replace(/^(?:\*\*|["“])|(?:\*\*|["”])$/g, "").trim();
    if (!marker || /^(?:\[[^\]]*\]|N\/A|Missing|None|null|undefined|Not (?:applicable|assessed|available)|No (?:assessment note available yet|growth tip extracted)|[-–—.]+)\.?$/i.test(marker)) return "";
    return text;
}

function readFeedbackLine(text, label, absent = "") {
    var line = new RegExp("^[ \\t]*(?:-[ \\t]*)?(?:\\*\\*)?" + label +
        "(?:\\*\\*:|:(?:\\*\\*)?|\\*\\*(?=[ \\t]|$))[ \\t]*(.*)$", "im");
    var match = text.match(line);
    if (!match) return absent;
    const value = feedbackFieldValue(match[1]);
    // A label followed by a mark is still not a comment. Keep prose that uses numbers.
    if (/^(?:Teacher Comment|Growth Tip|Your Writing Strength|Your Grow Goal)$/i.test(label) &&
        /^(?:score\s*:?\s*)?\d+(?:\.\d+)?(?:\s*(?:\/|out of)\s*\d+|\s*%)?\.?$/i.test(value.replaceAll('**', '').trim())) return "";
    return value;
}

function parseStep2QuickRubric(step2Text, originalText, targetWords) {
    var rubric = {};
    var section = step2Text.match(/\*\*Quick Rubric:?\*\*([\s\S]*)$/i)?.[1] ?? step2Text;
    // Neatness is scored separately from the image.
    for (var key of CATEGORY_KEYS) {
        var label = key.replace(/ /g, "[ \\t]*");
        var line = new RegExp("^[ \\t]*-[ \\t]*" + label + "[ \\t]*:[ \\t]*(10|[4-9]|Missing)"
            + "(?:[ \\t]*/[ \\t]*" + RUBRIC_MAX + ")?(?:[ \\t]+-[ \\t]+(.*))?[ \\t]*$", "im");
        var match = section.match(line);
        rubric[key] = {
            score: match ? parseRubricScore(match[1]) : null,
            reason: feedbackFieldValue(match?.[2])
        };
    }
    return rubric;
}

function extractScoreNearLabel(text, labelVariants) {
    var i;
    for (i = 0; i < labelVariants.length; i++) {
        var label = labelVariants[i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        // Only the header's score slot (or its immediate Score line) is evidence of a score.
        var pattern = new RegExp("(?:^|\\n)[ \\t]*(?:[-#]+[ \\t]*)?(?:\\*\\*)?(?:\\d+\\.[ \\t]*)?" + label
            + "(?:\\*\\*)?[ \\t]*[:\\-]?[ \\t]*(?:\\*\\*)?[ \\t]*(?:\\r?\\n[ \\t]*)?(?:\\(?score[ \\t]*[:\\-]?[ \\t]*)?"
            + "((?:10|[4-9])|Missing)(?!\\w|\\.\\d)(?:[ \\t]*\\/[ \\t]*" + RUBRIC_MAX + "(?!\\d|\\.\\d))?(?![ \\t]*\\/)", "i");
        var m = text.match(pattern);
        if (m) return /missing/i.test(m[1]) ? null : parseRubricScore(m[1]);
    }
    return null;
}

function parseWhatINoticedRowsFromBody(body) {
    var rows = [];
    var lines = String(body || "").split(/\r?\n/);
    var start = lines.findIndex(line => /^\s*-\s*(?:\*\*)?What I Noticed:?(?:\*\*)?\s*$/i.test(line));
    if (start < 0) return rows;
    for (var i = start + 1; i < lines.length; i++) {
        var line = lines[i].trim();
        if (!line) continue;
        var pair = line.match(/^-\s*(?:\*\*)?([^:\n]+):(?:\*\*)?\s*(.*)$/);
        if (!pair || /^(?:Growth Tip|Teacher Comment|Evidence|Content Organization|Flow Pattern|Sentence Variety|What I Noticed)$/i.test(pair[1])) break;
        var area = feedbackFieldValue(pair[1]);
        var comment = feedbackFieldValue(pair[2]);
        if (/^Area$/i.test(area)) {
            area = comment;
            comment = readFeedbackLine(lines[i + 1] || "", "Comment", null);
            if (comment != null) i++;
        }
        if (area && comment && !/^Comment$/i.test(area)) rows.push({ area, comment });
    }
    return rows;
}

function parseDetailedAssessment(step3Text, originalText, optGenreInfo, feedbackOnly = false) {
    var result = {
        categories: {},
        strength: "",
        growGoal: "",
        nextTime: "",
        keepWriting: "",
        titleSuggestion: ""
    };

    function captureCategory(label) {
        var labelSafe = label.replace(/^\d+\. /, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/^Clear /, "(?:Clear )?").replace(/ & /g, " (?:&|and) ");
        // Any following category/section ends this body, including reordered or duplicate labels.
        var nextLabelRegex = "(?=\\r?\\n[ \\t]*(?:#{1,6}[ \\t]+|(?:-[ \\t]*)?(?:\\*\\*)?(?:\\d+\\.[ \\t]*)?"
            + "(?:(?:Clear )?Ideas (?:&|and) Details|Grammar|Word Choice|Organization|Flow|Spelling (?:&|and) Punctuation)(?:\\*\\*)?[ \\t]*[:\\-]"
            + "|(?:\\*\\*)?(?:Your Writing Strength:|Your Grow Goal:|Try This Next Time:|Keep Writing|Writing Title:)"
            + "|(?:Grow Goal Selection|Notebook Guide Candidate JSON|What I Noticed)[ \\t]*(?:\\r?\\n|$))|$)";
        var pattern = new RegExp("(?:^|\\n)[ \\t]*(?:[-#]+[ \\t]*)?(?:\\*\\*)?(?:\\d+\\.[ \\t]*)?" + labelSafe
            + "(?:\\*\\*)?[ \\t]*[:\\-][ \\t]*(?:\\*\\*)?[ \\t]*(?:\\r?\\n[ \\t]*)?(?:\\(?score[ \\t]*[:\\-]?[ \\t]*)?"
            + "((?:10|[4-9])|Missing)(?!\\w|\\.\\d)(?:[ \\t]*\\/[ \\t]*" + RUBRIC_MAX + "(?!\\d|\\.\\d))?(?![ \\t]*\\/)([\\s\\S]*?)" + nextLabelRegex, "i");
        // New feedback headings have no number after the colon. Keep reading older scored replies.
        var m = step3Text.match(pattern) || feedbackOnly && step3Text.match(new RegExp(
            "(?:^|\\n)[ \\t]*(?:\\*\\*)?(?:\\d+\\.[ \\t]*)?" + labelSafe
            + "(?:\\*\\*)?:[ \\t]*(?:\\*\\*)?[ \\t]*()(?=\\r?\\n|$)([\\s\\S]*?)" + nextLabelRegex, "i"));
        if (!m) return null;
        var body = (m[2] || "").trim();

        return {
            score: parseRubricScore(m[1]),
            evidence: readFeedbackLine(body, "Evidence"),
            teacherComment: readFeedbackLine(body, "Teacher Comment"),
            noticeRows: parseWhatINoticedRowsFromBody(body),
            growthTip: readFeedbackLine(body, "Growth Tip"),
            contentOrganization: label === "4. Organization" ? readFeedbackLine(body, "Content Organization") : "",
            sentenceVariety: label === "5. Flow" ? readFeedbackLine(body, "Sentence Variety") : "",
            flowPattern: label === "5. Flow" ? readFeedbackLine(body, "Flow Pattern") : "",
            rawBody: body
        };
    }

    function storeCapturedCategory(name, category) {
        if (category) result.categories[name] = category;
    }

    function fillMissingCategory(name, captured, aliases) {
        if (captured) return;
        var score = extractScoreNearLabel(step3Text, aliases);
        if (score != null) {
            result.categories[name] = {
                score: score,
                evidence: "",
                growthTip: "",
                contentOrganization: "",
                sentenceVariety: "",
                rawBody: ""
            };
        }
    }

    var c1 = captureCategory("1. Clear Ideas & Details");
    var c2 = captureCategory("2. Grammar");
    var c3 = captureCategory("3. Word Choice");
    var c4 = captureCategory("4. Organization");
    var c5_flow = captureCategory("5. Flow");
    var c5 = captureCategory("6. Spelling & Punctuation");

    storeCapturedCategory("Ideas & Details", c1);
    storeCapturedCategory("Grammar", c2);
    storeCapturedCategory("Word Choice", c3);
    storeCapturedCategory("Organization", c4);
    storeCapturedCategory("Flow", c5_flow);
    storeCapturedCategory("Spelling & Punctuation", c5);

    // Neatness comes only from the separate image response.

    fillMissingCategory("Ideas & Details", c1, [
        "1. Clear Ideas & Details",
        "Clear Ideas & Details",
        "Ideas & Details",
        "Clear Ideas and Details"
    ]);

    fillMissingCategory("Grammar", c2, [
        "2. Grammar",
        "Grammar"
    ]);

    fillMissingCategory("Word Choice", c3, [
        "3. Word Choice",
        "Word Choice"
    ]);

    fillMissingCategory("Organization", c4, [
        "4. Organization",
        "Organization"
    ]);

    fillMissingCategory("Flow", c5_flow, [
        "5. Flow",
        "Flow"
    ]);

    fillMissingCategory("Spelling & Punctuation", c5, [
        "6. Spelling & Punctuation",
        "5. Spelling & Punctuation",
        "Spelling & Punctuation",
        "Spelling and Punctuation"
    ]);

    result.strength = readFeedbackLine(step3Text, "Your Writing Strength");
    result.growGoal = readFeedbackLine(step3Text, "Your Grow Goal");
    result.nextTime = readFeedbackLine(step3Text, "Try This Next Time");
    result.keepWriting = readFeedbackLine(step3Text, "Keep Writing!?");
    result.titleSuggestion = readFeedbackLine(step3Text, "Writing Title");

    result.notebookGuideCandidates = parseNotebookGuideCandidatesFromStep3Text(step3Text, originalText, optGenreInfo);
    return result;
}
