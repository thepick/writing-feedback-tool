// Assessment decisions for one captured attempt. Stored reports are never rescored.
function computeOverallScore(categoryScores, optGradeProfile, details, includeNeatness, weights) {
    var weightedSum = 0;
    var totalWeight = 0;
    var gradeProfile = optGradeProfile || getGradeProfile();
    var neatnessActive = categoryScores && categoryScores["Neatness"] != null && includeNeatness !== false;
    var neatnessWeight = neatnessActive ? getNeatnessWeight(gradeProfile) : 0;
    var nonNeatScale = 1 - neatnessWeight;
    for (var key in categoryScores) {
        if (!Object.prototype.hasOwnProperty.call(categoryScores, key)) continue;
        var rubric = String(categoryScores[key]);
        if (!SCORE_MAP.hasOwnProperty(rubric)) continue;
        var weight = key === "Neatness" ? neatnessWeight : getCategoryWeight(key, gradeProfile) * nonNeatScale;
        if (weight <= 0) continue;
        if (weights) weights[key] = Number((weight * 100).toFixed(6));
        if (details) details.push(key + ' ' + SCORE_MAP[rubric] + ' × ' + Number((weight * 100).toFixed(6)));
        weightedSum += SCORE_MAP[rubric] * weight;
        totalWeight += weight;
    }
    if (details) details.total = Number((totalWeight * 100).toFixed(6));
    if (!totalWeight) return null;
    return Math.round(weightedSum / totalWeight);
}

function applyWordCountToIdeas(step1Parsed, detailedParsed, actualWords, targetWords, optGradeProfile) {
    var baseQuick = step1Parsed.quickRubric["Ideas & Details"] ? step1Parsed.quickRubric["Ideas & Details"].score : null;
    var baseDetailed = getNumericAssessmentScore(detailedParsed.categories["Ideas & Details"] ? detailedParsed.categories["Ideas & Details"].score : baseQuick);
    if (baseDetailed == null) {
        return {
            adjustedScore: null,
            shortfallRatio: 0,
            multiplier: 1,
            penaltyRubricPoints: 0,
            note: "Ideas & Details was left unscored because there was not enough clear evidence."
        };
    }
    var adjustment = calculateWordCountAdjustment(baseDetailed, actualWords, targetWords, optGradeProfile);

    // Word count changes the score only. Keep the provider's feedback intact.
    var key = "Ideas & Details";
    step1Parsed.quickRubric[key] ??= { score: null, reason: "" };
    step1Parsed.quickRubric[key].score = adjustment.adjustedScore;
    detailedParsed.categories[key] ??= emptyAssessmentCategory(null);
    detailedParsed.categories[key].score = adjustment.adjustedScore;

    return adjustment;
}


function flowScoreCap(flowData) {
    if (!flowData || !flowData.flowRating) return 10;
    if (flowData.flowRating === "Very Good") return 10;
    if (flowData.flowRating === "Good") return 8;
    if (flowData.flowRating === "Developing") return 6;
    if (flowData.flowRating === "Needs Improvement") return 4;
    return 10;
}

function emptyAssessmentCategory(score) {
    return {
        score, evidence: "", teacherComment: "", noticeRows: [], growthTip: "",
        contentOrganization: "", sentenceVariety: "", flowPattern: "", rawBody: ""
    };
}

function applyComputedFlowToFlow(step1Parsed, detailedParsed, flowData) {
    var cap = flowScoreCap(flowData);
    var quick = step1Parsed.quickRubric.Flow ??= { score: null, reason: "" };
    var detail = detailedParsed.categories.Flow ??= emptyAssessmentCategory(quick.score);
    for (var item of [quick, detail]) {
        var score = getNumericAssessmentScore(item.score);
        item.score = score == null ? null : Math.min(score, cap);
    }
}

function applyOrganizationFallback(step1Parsed, detailedParsed, eligibility) {
    var score = eligibility.Organization ? getNumericAssessmentScore(step1Parsed.quickRubric.Organization?.score) : null;
    detailedParsed.categories.Organization ??= emptyAssessmentCategory(score);
}

function applyComputedGrammarAssessment(parsed1, detailed, text, eligibility, gradeProfile, strictness) {
    var correctedWordCount = countWords((parsed1.correctedStory || "").replace(/\*\*/g, "")) || countWords(text);
    var totalErrors = parsed1.corrections.groups.length;
    var errorDensity = correctedWordCount ? (totalErrors / correctedWordCount) * 100 : 0;
    var grammarScore = parsed1.corrections.review ? null : grammarDensityBand(errorDensity, gradeProfile, strictness);
    var score = eligibility.Grammar ? grammarScore : null;

    parsed1.quickRubric.Grammar ??= { reason: "" };
    parsed1.quickRubric.Grammar.score = score;
    var item = detailed.categories.Grammar ??= emptyAssessmentCategory(score);
    item.score = score;
    item.scoreBasis = parsed1.corrections.review || buildGrammarScoreBasis(totalErrors, correctedWordCount, errorDensity);
    if (parsed1.corrections.review) item.review = true;
    item.totalErrors = totalErrors;
    item.wordCount = correctedWordCount;
    item.errorDensity = errorDensity;
    return { totalErrors, correctedWordCount, errorDensity, grammarScore };
}

function reconcileDetailedAnalysis(parsed1, detailed, eligibility) {
    // Inherit only a missing category's score. A present Missing score stays unscored.
    for (var key of CATEGORY_KEYS) {
        var quick = parsed1.quickRubric[key] ??= { score: detailed.categories[key]?.score ?? null, reason: "" };
        detailed.categories[key] ??= emptyAssessmentCategory(quick.score);
    }
    if (!detailed.categories.Neatness && parsed1.quickRubric.Neatness) {
        detailed.categories.Neatness = buildPendingNeatnessDetail({ quickRubric: parsed1.quickRubric.Neatness });
    }
    applyEligibilityToDetailed(detailed, eligibility);
}

function buildAnalysisCategoryScores(parsed1, detailed, eligibility, grammarScore, includeNeatness) {
    var scores = {};
    for (var i = 0; i < CATEGORY_KEYS.length; i++) {
        var key = CATEGORY_KEYS[i];
        if (!eligibility[key]) {
            scores[key] = null;
        } else if (detailed.categories[key]) {
            // A present category with a Missing score must not inherit a scored quick item.
            scores[key] = detailed.categories[key].score;
        } else if (key === "Grammar") {
            scores[key] = grammarScore;
        } else {
            scores[key] = parsed1.quickRubric[key] ? parsed1.quickRubric[key].score : null;
        }
    }
    if (includeNeatness) {
        scores["Neatness"] = detailed.categories["Neatness"] ? detailed.categories["Neatness"].score : (parsed1.quickRubric["Neatness"] ? parsed1.quickRubric["Neatness"].score : null);
    }
    return scores;
}

function reconcileScoredAssessment(parsed1, detailed, text, flowData, eligibility, actualWords, policy) {
    // Capture sources before display wording, inheritance or local adjustments.
    var basis = {};
    CATEGORY_KEYS.forEach(function(key) {
        var item = detailed.categories[key], quick = parsed1.quickRubric[key];
        var supplied = item || quick;
        var value = supplied ? parseRubricScore(supplied.score) : null;
        basis[key] = {source: !eligibility[key] ? 'ineligible' : value == null ? 'missing' : item ? 'detail' : 'quick', score:value};
    });
    if (policy.neatnessActive) {
        var neatness = detailed.categories.Neatness || parsed1.quickRubric.Neatness;
        basis.Neatness = {source:'photo',score:neatness?.score ?? null};
    }
    var adjustment = applyWordCountToIdeas(parsed1, detailed, actualWords, policy.targetWords, policy.gradeProfile);
    applyComputedFlowToFlow(parsed1, detailed, flowData);
    applyOrganizationFallback(parsed1, detailed, eligibility);
    var grammarAudit = applyComputedGrammarAssessment(parsed1, detailed, text, eligibility, policy.gradeProfile, policy.grammarStrictness);
    reconcileDetailedAnalysis(parsed1, detailed, eligibility);
    var changes = parsed1.corrections;
    basis.Grammar = {source:changes.review ? 'review' : 'corrections',score:grammarAudit.grammarScore};
    var categoryScores = buildAnalysisCategoryScores(parsed1, detailed, eligibility, grammarAudit.grammarScore, policy.neatnessActive);
    var terms = [], weights = {};
    var missing = CATEGORY_KEYS.filter(function(key) {
        return eligibility[key] && parseRubricScore(categoryScores[key]) == null;
    });
    var overall = missing.length ? null : computeOverallScore(categoryScores, policy.gradeProfile, terms, policy.neatnessActive, weights);
    grammarAudit.weightedCalculation = terms.total
        ? 'Weighted score = (' + terms.join(' + ') + ') ÷ ' + terms.total
            + ' (sum of included weights). Skip unscored categories. Round once to ' + overall + '%.'
        : 'Partial feedback. No overall grade. Missing ' + missing.join(', ') + '.';
    return {
        overall: overall,
        categoryScores: categoryScores,
        quickRubric: parsed1.quickRubric,
        detailed: detailed,
        correctedStory: parsed1.correctedStory || text,
        flowData: flowData,
        wordCountAdjustment: adjustment,
        categoryEligibility: eligibility,
        basis, weights, missing, changes,
        grammarAudit: grammarAudit
    };
}

function buildAnalysisResult(context, text, actualWords, writingGenreInfo, sampleStatus, assessment) {
    var policy = context.policy;
    if (context.usedModels && Object.keys(context.usedModels).length) {
        var scoring = new Set(), extraction = new Set();
        for (var [step, model] of Object.entries(context.usedModels)) {
            (step.startsWith('page ') ? extraction : scoring).add(model);
        }
        policy = { ...policy, modelsByStep: { ...context.usedModels },
            model: [...scoring].join(' + ') || policy.model,
            ocrModel: [...extraction].join(' + ') || null };
    }
    var gradeProfile = policy.gradeProfile;
    var data = {
        inputContext: context.input,
        assessmentPolicy: policy,
        overall: assessment.overall,
        gradeLevel: gradeProfile.grade,
        gradeLabel: gradeProfile.gradeLabel || gradeProfile.label,
        gradeTier: gradeProfile.tier,
        gradeProfileVersion: policy.gradeProfileVersion,
        actualWords: actualWords,
        targetWords: policy.targetWords,
        categoryScores: assessment.categoryScores,
        quickRubric: assessment.quickRubric,
        detailed: assessment.detailed,
        correctedStory: assessment.correctedStory || text,
        writingGenre: writingGenreInfo,
        sampleStatus: sampleStatus,
        flowData: assessment.flowData || null,
        wordCountAdjustment: assessment.wordCountAdjustment || null,
        categoryEligibility: assessment.categoryEligibility || null
    };
    if (sampleStatus.status === "scorable") {
        data.grammarAudit = assessment.grammarAudit;
        if (data.overall == null) {
            data.sampleStatus = Object.assign({}, sampleStatus, {label: 'Partial feedback', reason: data.grammarAudit.weightedCalculation});
        }
    }
    var changes = assessment.changes;
    var status = !changes ? 'practice' : data.overall == null ? 'partial' : 'complete';
    // Small, serializable audit record. The fields above remain available to previous readers.
    data.assessment = {
        version:1, status, overall:data.overall, categories:data.categoryScores,
        counts:{words:actualWords, sentences:sampleStatus.sentenceCount,
            correctedWords:assessment.grammarAudit?.correctedWordCount ?? actualWords,
            grammarGroups:changes ? changes.groups.length : null},
        edits:changes?.edits || [], review:changes?.review || '',
        basis:assessment.basis || {}, omissions:assessment.missing || [],
        adjustments:changes ? {ideas:assessment.wordCountAdjustment, flowLimit:flowScoreCap(data.flowData),
            grammarDensity:assessment.grammarAudit.errorDensity} : {},
        weights:assessment.weights || {}, reason:data.overall == null ? changes?.review || data.sampleStatus.reason : '',
        feedback:{strength:data.detailed.strength || '',goal:data.detailed.growGoal || '',next:data.detailed.nextTime || ''}
    };
    if (status === 'complete' && context.steps?.quick) {
        // The correction itself is already stored as correctedMarkup.
        data.assessment.scoringInputs = {quick:context.steps.quick, neatness:context.steps.neatness ?? null};
    }
    return data;
}

// A null total in a versioned report is deliberate. Never fall back to a stale percentage.
function reportOverall(session) {
    return session?.assessment?.version === 1 ? session.assessment.overall : session?.overall;
}

function reportCategories(session) {
    return session?.assessment?.version === 1 ? session.assessment.categories : session?.categoryScores;
}

function reportedWords(session) {
    return session.assessment?.counts?.words ?? session.actualWords ?? countWords(getSessionOriginalText(session));
}
