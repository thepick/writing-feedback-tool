// Teacher audit and display helpers. Only render observations supplied by the model.
function buildGrammarScoreBasis(totalErrors, wordCount, errorDensity) {
    var words = Number(wordCount) || 0;
    var errors = Number(totalErrors) || 0;
    var density = Number(errorDensity) || 0;
    return "Grammar score is based mainly on error density: " + errors + " grammar issue" + (errors === 1 ? "" : "s") + " in " + words + " words, about " + density.toFixed(1) + " issue" + (Math.abs(density - 1) < 0.05 ? "" : "s") + " per 100 words.";
}

function renderNoticeTable(rows) {
    if (!rows || !rows.length) return "";
    var html = '<div class="assessment-sub"><strong>What I noticed:</strong></div>';
    html += '<table class="notice-table"><thead><tr><th>Area</th><th>Comment</th></tr></thead><tbody>';
    for (var i = 0; i < rows.length; i++) {
        html += '<tr><td>' + escapeHtml(rows[i].area || "Overall") + '</td><td>' + renderMarkdownBold(rows[i].comment) + '</td></tr>';
    }
    html += '</tbody></table>';
    return html;
}
