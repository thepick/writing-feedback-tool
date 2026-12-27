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

    if (!step1Parsed.quickRubric["Ideas & Details"]) {
        step1Parsed.quickRubric["Ideas & Details"] = {
            score: null,
            reason: getEvidenceNote("Ideas & Details")
        };
    }

    step1Parsed.quickRubric["Ideas & Details"].score = adjustment.adjustedScore;
    if (targetWords && actualWords < targetWords) {
        if (actualWords < targetWords * 0.8) {
            step1Parsed.quickRubric["Ideas & Details"].reason += " Since the piece is noticeably shorter than the target word count, adding more detail would help it feel fuller.";
        } else {
            step1Parsed.quickRubric["Ideas & Details"].reason += " Getting a little closer to the target word count would create more room for details.";
        }
    } else if (targetWords && adjustment.goingBeyond) {
        // Going Beyond feedback
        step1Parsed.quickRubric["Ideas & Details"].reason = adjustment.goingBeyondNote + " " + step1Parsed.quickRubric["Ideas & Details"].reason;
    }

    if (!detailedParsed.categories["Ideas & Details"]) {
        detailedParsed.categories["Ideas & Details"] = {
            score: adjustment.adjustedScore,
            evidence: "The writing shares a clear main idea.",
            growthTip: "Add one or two more specific details to help the reader picture the moment.",
            contentOrganization: "",
            sentenceVariety: ""
        };
    } else {
        detailedParsed.categories["Ideas & Details"].score = adjustment.adjustedScore;
        if (targetWords && actualWords < targetWords) {
            if (actualWords < targetWords * 0.8) {
                detailedParsed.categories["Ideas & Details"].growthTip += " Also, the piece is significantly shorter than the target word count, so adding more detail would strengthen this category.";
            } else {
                detailedParsed.categories["Ideas & Details"].growthTip += " Reaching the target word count would also give you more space to develop details.";
            }
        } else if (targetWords && adjustment.goingBeyond) {
            // Going Beyond feedback for detailed rubric
            detailedParsed.categories["Ideas & Details"].evidence = adjustment.goingBeyondNote + " " + detailedParsed.categories["Ideas & Details"].evidence;
        }
    }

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

function applyComputedFlowToFlow(step1Parsed, detailedParsed, flowData) {
    var key = "Flow";
    var cap = flowScoreCap(flowData);
    var quickItem = step1Parsed.quickRubric[key] || { score: null, reason: getEvidenceNote(key) };
    var detailedItem = detailedParsed.categories[key];

    var quickScore = getNumericAssessmentScore(quickItem.score);
    quickItem.score = quickScore == null ? null : Math.min(quickScore, cap);
    if (flowData && flowData.flowRating && flowData.flowRating !== "Very Good") {
        var baseFlowReason = sanitizeFlowCommentForData(quickItem.reason.replace(/\s*Flow:.*$/i, "").trim(), flowData);
        var computedFlowNote = buildComputedFlowQuickNote(flowData);
        quickItem.reason = baseFlowReason ? baseFlowReason + " " + computedFlowNote : computedFlowNote;
    }
    step1Parsed.quickRubric[key] = quickItem;

    if (!detailedItem) {
        detailedItem = {
            score: quickItem.score,
            evidence: "The sentence patterns in this writing contribute to the overall rhythm.",
            growthTip: buildComputedFlowTip(flowData),
            localTipReason: "missing Flow section",
            contentOrganization: "",
            sentenceVariety: "",
            flowPattern: flowData ? buildFlowPatternSummary(flowData) : "",
            patternNotes: flowData ? buildFlowPatternNotes(flowData) : [],
            rawBody: ""
        };
        detailedParsed.categories[key] = detailedItem;
    }

    var detailedScore = getNumericAssessmentScore(detailedItem.score);
    detailedItem.score = detailedScore == null ? null : Math.min(detailedScore, cap);
    if (flowData) {
        detailedItem.evidence = sanitizeFlowCommentForData(detailedItem.evidence, flowData);
        detailedItem.growthTip = sanitizeFlowCommentForData(detailedItem.growthTip, flowData);
        detailedItem.sentenceVariety = "";
        detailedItem.flowPattern = buildFlowPatternSummary(flowData);
        detailedItem.patternNotes = buildFlowPatternNotes(flowData);
        if (!detailedItem.evidence) {
            detailedItem.evidence = buildFlowEvidenceFromData(detailedItem.score, flowData) || detailedItem.flowPattern;
        }
        if (!detailedItem.growthTip || detailedItem.growthTip === "No growth tip extracted.") {
            detailedItem.localTipReason = detailedItem.rawBody?.includes("Growth Tip:") ? "unsupported sentence pattern" : "missing Flow tip";
            detailedItem.growthTip = buildComputedFlowTip(flowData);
        }
    }
}

function applyOrganizationFallback(step1Parsed, detailedParsed, eligibility) {
    var key = "Organization";
    if (!detailedParsed.categories[key]) {
        var quickItem = step1Parsed.quickRubric[key] || { score: null, reason: getEvidenceNote(key) };
        var score = eligibility[key] ? getNumericAssessmentScore(quickItem.score) : null;
        detailedParsed.categories[key] = {
            score: score,
            evidence: score == null ? getEvidenceNote(key) : "The writing presents ideas in a sequence the reader can follow.",
            growthTip: "",
            contentOrganization: score == null ? "" : "The events stay in a clear, logical order.",
            sentenceVariety: "",
            rawBody: ""
        };
    }
}

function applyComputedGrammarAssessment(parsed1, detailed, text, eligibility, actualWords, targetWords, gradeProfile, strictness) {
    var correctedText = parsed1.correctedStory || text;
    var correctedWordCount = countWords((parsed1.correctedStory || "").replace(/\*\*/g, ""));
    if (!correctedWordCount) correctedWordCount = countWords(text);
    var totalErrors = parsed1.corrections.groups.length;
    var errorDensity = correctedWordCount ? (totalErrors / correctedWordCount) * 100 : 0;
    var grammarScore = parsed1.corrections.review ? null : grammarDensityBand(errorDensity, gradeProfile, strictness);

    parsed1.quickRubric["Grammar"] = parsed1.quickRubric["Grammar"] || { score: grammarScore, reason: softFallback("Grammar", actualWords, targetWords) };
    parsed1.quickRubric["Grammar"].score = eligibility["Grammar"] ? grammarScore : null;

    if (!detailed.categories["Grammar"]) {
        detailed.categories["Grammar"] = {
            score: eligibility["Grammar"] ? grammarScore : null,
            evidence: "Grammar patterns in the piece still need support.",
            growthTip: "",
            contentOrganization: "",
            sentenceVariety: ""
        };
    } else {
        detailed.categories["Grammar"].score = eligibility["Grammar"] ? grammarScore : null;
    }
    if (detailed.categories["Grammar"]) {
        detailed.categories["Grammar"].scoreBasis = buildGrammarScoreBasis(totalErrors, correctedWordCount, errorDensity);
        detailed.categories["Grammar"].totalErrors = totalErrors;
        detailed.categories["Grammar"].wordCount = correctedWordCount;
        detailed.categories["Grammar"].errorDensity = errorDensity;
        detailed.categories["Grammar"].patternNotes = buildGrammarPatternNotes(grammarScore, text, parsed1.correctedStory || correctedText || text);
    }
    return { totalErrors: totalErrors, correctedWordCount: correctedWordCount, errorDensity: errorDensity, grammarScore: grammarScore };
}

function reconcileDetailedAnalysis(parsed1, detailed, text, flowData, eligibility) {
    // Use dynamic category keys to include Neatness if present
    var activeKeys = Object.keys(parsed1.quickRubric);
    for (var inheritIndex = 0; inheritIndex < activeKeys.length; inheritIndex++) {
        var inheritKey = activeKeys[inheritIndex];
        if (!detailed.categories[inheritKey] && parsed1.quickRubric[inheritKey]) {
            var qr = parsed1.quickRubric[inheritKey];
            detailed.categories[inheritKey] = buildInheritedCategory(inheritKey, qr);
        }
    }

    // Inherit absent categories before eligibility creates unscored display placeholders.
    applyEligibilityToDetailed(detailed, eligibility);
    polishFeedback(parsed1.quickRubric, detailed, text, parsed1.correctedStory, flowData);

    fillQuickRubricReasons();

    detailed.categories["Flow"].sentenceVariety = "";
    detailed.categories["Flow"].flowPattern = detailed.categories["Flow"].flowPattern || buildFlowPatternSummary(flowData);
    detailed.categories["Flow"].patternNotes = detailed.categories["Flow"].patternNotes || buildFlowPatternNotes(flowData);
    if (!detailed.categories["Flow"].growthTip) detailed.categories["Flow"].growthTip = parsed1.flowTip;

    function buildInheritedCategory(inheritKey, qr) {
        if (inheritKey === "Neatness") {
            return buildInheritedNeatnessCategory(qr);
        } else {
            return {
                score: qr.score,
                evidence: "",
                growthTip: "",
                contentOrganization: "",
                sentenceVariety: "",
                rawBody: ""
            };
        }
    }

    function buildInheritedNeatnessCategory(qr) {
        // For Neatness the quick rubric 'reason' is an observation (evidence),
        // and 'growthTip' is the separate actionable tip from the image prompt.
        return {
            score: qr.score,
            evidence: qr.reason || "",
            growthTip: qr.growthTip || "",
            contentOrganization: "",
            sentenceVariety: "",
            rawBody: "",
            subScores: qr.subScores || null,
            sourceType: qr.sourceType || "",
            notAssessedReason: qr.notAssessedReason || "",
            scoreBasis: qr.scoreBasis || ""
        };
    }

    function fillQuickRubricReasons() {
        for (var i = 0; i < CATEGORY_KEYS.length; i++) {
            var key = CATEGORY_KEYS[i];
            if (!parsed1.quickRubric[key] || !parsed1.quickRubric[key].reason) {
                var dKey = detailed.categories[key];
                parsed1.quickRubric[key] = {
                    score: dKey ? dKey.score : null,
                    reason: dKey && dKey.growthTip ? dKey.growthTip : getEvidenceNote(key)
                };
            }
        }
    }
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
    var grammarAudit = applyComputedGrammarAssessment(parsed1, detailed, text, eligibility, actualWords, policy.targetWords, policy.gradeProfile, policy.grammarStrictness);
    reconcileDetailedAnalysis(parsed1, detailed, text, flowData, eligibility);
    var changes = parsed1.corrections;
    basis.Grammar = {source:changes.review ? 'review' : 'corrections',score:grammarAudit.grammarScore};
    if (changes.review) {
        detailed.categories.Grammar = {score:null, review:true, evidence:changes.review, scoreBasis:changes.review, growthTip:'Review the changes with your teacher.'};
        parsed1.quickRubric.Grammar = {score:null, reason:changes.review};
    }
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
    var goalPlan = getGoalPlan({ categoryScores: categoryScores, detailed: detailed });
    detailed.growGoal = goalPlan.growGoal;
    detailed.nextTime = goalPlan.nextTime;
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
