/* =============================================================================
   Neatness assessment - handwriting quality scoring from image OCR/analysis.
   Extracted from 00-storage-sync-patches.js (decompose-20261016). Classic script;
   global names unchanged, loaded before 00-storage-sync-patches.js.
   ============================================================================= */

async function assessNeatnessFromImage(imageDataUrl, model) {
    // Use the active/cropped image that the user chose for this assessment.
    // Do not silently switch back to the uncropped original, because that can reintroduce
    // margins, clutter, or typed/printed material the user intentionally removed.
    var assessmentImageUrl = imageDataUrl;

    var prompt = `Look at the image of this student writing sample.

FIRST, classify the source before scoring. This is a required safety check.
Use exactly one source type:
- HANDWRITTEN = mostly handwritten student writing, with enough handwriting to judge fairly.
- TYPED_OR_PRINTED = mostly typed, computer-generated, printed, or worksheet text rather than student handwriting.
- MIXED = both typed/printed text and student handwriting are visible, and there is enough student handwriting to judge fairly.
- NOT_SCORABLE = too blurry, cropped, dark, blocked, or there is not enough student handwriting to judge fairly.

Compare repeated instances of letters and words across the page. Look closely at curves, joins, widths and spacing. Identical shapes that repeat even on a slanted or uneven baseline are evidence of a handwriting font. Ruled lines, slanted letters or a paper background alone do not prove handwriting.
Classify simulated handwriting and handwriting fonts as TYPED_OR_PRINTED. If you cannot tell whether there is enough genuine handwriting, use NOT_SCORABLE. Give one visible reason for your choice.

If the source type is TYPED_OR_PRINTED, do not score neatness. Handwriting neatness is not assessed for typed or printed work.
If the source type is NOT_SCORABLE, do not score neatness. Use Missing rather than guessing.
If the source type is MIXED, score only the student's handwriting. Ignore typed instructions, typed prompts, printed worksheets, and computer-generated text.
Do not give low handwriting scores to typed or printed text. Typed or printed work must be marked Missing for neatness, not 2/10.

If the source type is HANDWRITTEN or MIXED with enough student handwriting, score the neatness of the visible student handwriting using the exact 1-5 rubric below.

Score each sub-criterion using only these values: 5, 4, 3, 2, 1 (or "Missing" if you cannot tell from the image). Do not give a score based on effort, writing quality, spelling, punctuation, or story content. Only judge what is visible in the handwriting image.

RUBRIC LEVELS:
5 = Exceptional
4 = Proficient
3 = Developing
2 = Emerging
1 = Beginning

SUB-CRITERIA, WEIGHTS, AND SCORE DESCRIPTORS:

1. Letter Formation (20%)
5 - Letters are clear, complete, and easy to recognize. Most letters are formed carefully.
4 - Most letters are clear and easy to read, with only a few unclear or rushed letters.
3 - Some letters are clear, but several are hard to recognize or are not fully formed.
2 - Many letters are hard to read because they are incomplete, rushed, or poorly shaped.
1 - Most letters are very hard to recognize, making the writing difficult to read.

2. Spacing (15%)
5 - Spaces between words and letters are clear and consistent. The writing is easy to follow.
4 - Most spacing is clear, with only a few places where words or letters are too close together.
3 - Spacing is uneven. Some words are crowded or too far apart.
2 - Many words or letters are crowded together, making the writing harder to read.
1 - Spacing is very unclear, and it is hard to tell where words begin and end.

3. Staying on the Line (15%)
5 - Writing stays neatly on the lines throughout the page.
4 - Writing mostly stays on the lines, with only a few small slips.
3 - Writing sometimes drifts above or below the lines.
2 - Writing often moves off the lines, making the page look messy.
1 - Writing does not follow the lines well and is difficult to read.

4. Size Consistency (15%)
5 - Letter size is consistent and fits the notebook lines well.
4 - Letter size is mostly consistent, with only a few letters that are much bigger or smaller.
3 - Letter size changes noticeably in some places.
2 - Letter size changes often, making the writing harder to read.
1 - Letter size is very uneven and makes the writing difficult to follow.

5. Pen Control and Marks (15%)
5 - Lines are clean and controlled. There are no distracting smudges, scribbles, or messy marks.
4 - There are only a few small smudges, eraser marks, or stray marks.
3 - There are some smudges, cross-outs, or messy corrections that distract from the writing.
2 - There are many messy marks, heavy pressure marks, or corrections that make the page harder to read.
1 - Smudges, scribbles, tears, or messy marks make the writing very difficult to read.

6. Page Layout and Paragraphs (20%)
5 - The page is well organized. Paragraphs are clear, writing starts near the margin, and the student uses the lines and space neatly.
4 - The page is mostly organized. Paragraphs are mostly clear, writing usually lines up with the margin, and most lines are used well.
3 - Page layout is uneven. Paragraphs may be unclear, some writing may not line up with the margin, or some lines may leave awkward empty space.
2 - Page layout makes the writing harder to follow. Paragraphs are missing or confusing, many lines do not line up well, or the space on the page is not used well.
1 - The page is very disorganized. It is hard to tell where paragraphs start or end, the writing does not follow the margin or lines well, or the layout makes the story difficult to read.

After scoring the six sub-criteria, calculate the weighted final neatness score on a 1-5 scale:
Final 1-5 = (Letter Formation x 0.20) + (Spacing x 0.15) + (Staying on the Line x 0.15) + (Size Consistency x 0.15) + (Pen Control and Marks x 0.15) + (Page Layout and Paragraphs x 0.20)
Round the weighted 1-5 score to the nearest whole number, then convert it to the app's 10-point scale by multiplying by 2.
Examples: 5/5 = 10/10, 4/5 = 8/10, 3/5 = 6/10, 2/5 = 4/10, 1/5 = 2/10.

The Source Type Reason is for the teacher only. Explain the visible evidence for your classification.
For HANDWRITTEN or MIXED work you can score, write a Teacher Comment and a Growth Tip in plain American English directly to the child.
Point to a specific word, letter or location on the page and explain how it helps or affects reading. Give one practical action tied to that observation.
Reread every comment. Cut stock praise, filler, technical terms and repeated points. Keep each response on its own line. Never copy the bracketed instructions.
For TYPED_OR_PRINTED, NOT_SCORABLE or insufficient evidence, write Missing for the scores and leave Teacher Comment and Growth Tip empty. Do not give feedback about handwriting.

Use exactly this format:
**Source Type:** [HANDWRITTEN, TYPED_OR_PRINTED, MIXED, or NOT_SCORABLE]
**Source Type Reason:** [one short sentence explaining the classification]

**Sub-scores:**
- Letter Formation: [score]/5 - [level name]
- Spacing: [score]/5 - [level name]
- Staying on the Line: [score]/5 - [level name]
- Size Consistency: [score]/5 - [level name]
- Pen Control and Marks: [score]/5 - [level name]
- Page Layout and Paragraphs: [score]/5 - [level name]

**Quick Rubric:**
- Neatness: [converted final score]/10
**Teacher Comment:** [specific observation for the child, or blank]
**Growth Tip:** [specific next step for the child, or blank]`;

    try {
        var response = await callOpenRouterImage(model, prompt, assessmentImageUrl);
        return parseNeatnessAssessmentResponse(response);
    } catch (e) {
        if (typeof activeAnalysisContext !== 'undefined' && activeAnalysisContext?.steps) throw e;
        wftDebugError('Neatness assessment failed:', e);
    }
    return null;
}

function parseNeatnessSubScore(label, responseText) {
    var heading = new RegExp('^[ \\t]*-[ \\t]*' + label + '[ \\t]*:', 'im');
    var lines = responseText.split(/\r?\n/).filter(line => line.match(heading));
    if (lines.length !== 1) return null;
    var value = lines[0].replace(heading, '').trim();
    var match = value.match(/^([1-5])[ \t]*\/5(?:[.,]?(?:[ \t]+(.*))?)?$/);
    if (!match || /[\d/]|(?:^|\W)Missing\b/i.test(match[2] || '')) return null;
    const levels = ["Beginning", "Emerging", "Developing", "Proficient", "Exceptional"];
    const score = Number(match[1]);
    const labelText = (match[2] || '').replace(/[*.-]/g, '').trim().toLowerCase();
    if (levels.some((level,i) => labelText === level.toLowerCase() && score !== i + 1)) return null;
    return score;
}

function parseNeatnessSourceType(responseText) {
    var text = String(responseText || '').replace(/\*\*/g, '');
    if ((text.match(/^[ \t]*Source[ \t]*Type[ \t]*:/gim) || []).length > 1) return 'NOT_SCORABLE';
    var sourceMatch = text.match(/^[ \t]*Source[ \t]*Type[ \t]*:\s*(.*)/im);
    if (sourceMatch) {
        // An unknown label must not fall through to the legacy numeric-only handwriting format.
        var type = sourceMatch[1].trim().replace(/\.$/, '').toUpperCase();
        return ['HANDWRITTEN', 'TYPED_OR_PRINTED', 'MIXED', 'NOT_SCORABLE'].includes(type) ? type : 'NOT_SCORABLE';
    }
    if (/\b(TYPED_OR_PRINTED|typed\s+or\s+printed|typed\s+work|printed\s+work|appears\s+to\s+be\s+typed|mostly\s+typed|computer\s+typed)\b/i.test(text)) return 'TYPED_OR_PRINTED';
    if (/\b(NOT_SCORABLE|not\s+scorable|cannot\s+score|not\s+enough\s+handwriting|does\s+not\s+show\s+enough\s+handwriting)\b/i.test(text)) return 'NOT_SCORABLE';
    return '';
}

function parseNeatnessSourceReason(responseText) {
    return readFeedbackLine(String(responseText || ''), 'Source[ \\t]*Type[ \\t]*Reason');
}

function buildUnscoredNeatnessResult(sourceType, reason) {
    sourceType = sourceType || 'NOT_SCORABLE';
    return {
        quickRubric: {
            score: null,
            reason: '',
            growthTip: '',
            sourceReason: reason || '',
            subScores: {
                letterFormation: null,
                spacing: null,
                stayingOnLine: null,
                sizeConsistency: null,
                penControl: null,
                pageLayoutParagraphs: null
            },
            neatnessScoreFive: null,
            neatnessWeightedFive: null,
            sourceType: sourceType,
            notAssessedReason: reason || '',
            scoreBasis: 'Skipped before scoring because the image source type was ' + sourceType + '.'
        }
    };
}

function calculateWeightedNeatnessFive(subScores) {
    if (!subScores) return null;
    var values = [
        subScores.letterFormation,
        subScores.spacing,
        subScores.stayingOnLine,
        subScores.sizeConsistency,
        subScores.penControl,
        subScores.pageLayoutParagraphs
    ];
    for (var i = 0; i < values.length; i++) {
        if (!Number.isInteger(values[i]) || values[i] < 1 || values[i] > 5) return null;
    }
    // Integer weights in twentieths keep exact half-band results on the rounding boundary.
    return values.reduce((sum, value, i) => sum + value * (i === 0 || i === 5 ? 4 : 3), 0) / 20;
}

function convertNeatnessFiveToTen(scoreFive) {
    var n = Number(scoreFive);
    if (!isFinite(n)) return null;
    if (n < 1) n = 1;
    if (n > 5) n = 5;
    return Math.round(n) * 2;
}

function buildNeatnessScoreMetrics(subScores) {
    var weightedFive = calculateWeightedNeatnessFive(subScores);
    var roundedFive = weightedFive != null ? Math.round(weightedFive) : null;
    var computedTen = roundedFive != null ? convertNeatnessFiveToTen(roundedFive) : null;
    return { subScores: subScores, weightedFive: weightedFive, roundedFive: roundedFive, computedTen: computedTen };
}

function parseNeatnessAssessmentResponse(response) {
    var sourceType = parseNeatnessSourceType(response);
    var sourceReason = parseNeatnessSourceReason(response);

    if (!sourceType) return null;
    if (sourceType === 'TYPED_OR_PRINTED' || sourceType === 'NOT_SCORABLE') {
        return buildUnscoredNeatnessResult(sourceType, sourceReason);
    }

    // Parse the 1-5 sub-scores from the image rubric.
    var subScores = {
        letterFormation:  parseNeatnessSubScore('Letter Formation', response),
        spacing:          parseNeatnessSubScore('Spacing', response),
        stayingOnLine:    parseNeatnessSubScore('Staying on the Line', response),
        sizeConsistency:  parseNeatnessSubScore('Size Consistency', response),
        penControl:       parseNeatnessSubScore('Pen Control and Marks', response),
        pageLayoutParagraphs: parseNeatnessSubScore('Page Layout and Paragraphs', response)
    };

    var metrics = buildNeatnessScoreMetrics(subScores);

    // Only the six measured criteria count. An overall number is never a substitute.
    if (metrics.computedTen == null) {
        var incomplete = buildUnscoredNeatnessResult(sourceType, sourceReason);
        incomplete.quickRubric.subScores = subScores;
        incomplete.quickRubric.notAssessedReason = 'The handwriting rubric needs six valid ratings.';
        incomplete.quickRubric.scoreBasis = 'Incomplete handwriting rubric. No grade was assigned.';
        return incomplete;
    }
    var score = metrics.computedTen;
    var match = response.match(/^[ \t]*-[ \t]*Neatness:[ \t]*(10|8|6|4|2)[ \t]*\/10[ \t]*-[ \t]*(.*)$/im);
    var comment = readFeedbackLine(response, '(?:Neatness )?Teacher Comment', feedbackFieldValue(match?.[2]));
    return {
        quickRubric: {
            score,
            reason: comment,
            growthTip: readFeedbackLine(response, '(?:Neatness )?Growth Tip'),
            subScores: metrics.subScores,
            neatnessScoreFive: metrics.roundedFive,
            neatnessWeightedFive: metrics.weightedFive,
            sourceType,
            sourceReason,
            scoreBasis: 'Computed from handwriting sub-scores.'
        }
    };
}
