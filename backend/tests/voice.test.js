const test = require("node:test");
const assert = require("node:assert/strict");

const {
  detectTextLanguage,
  formatForSpeech,
  segmentMixedLanguageText,
  buildMultilingualSsml,
  hasTeluguScript,
} = require("../src/utils/speechFormatter");
const {
  createVoiceSession,
  stopVoiceSession,
} = require("../src/services/voiceService");
const { routeQueryDeterministic } = require("../src/services/queryRouter");

test("detectTextLanguage detects English, Telugu, and mixed code-switching", () => {
  const en = detectTextLanguage("Explain the RAG architecture inside my uploaded PDF.");
  assert.equal(en.languageCode, "en-IN");
  assert.equal(en.scriptMix, "english");
  assert.equal(en.hasTelugu, false);

  const te = detectTextLanguage("నా పీడీఎఫ్ లో ఉన్న డేటా గురించి వివరించు");
  assert.equal(te.languageCode, "te-IN");
  assert.equal(te.scriptMix, "telugu");
  assert.equal(te.hasTelugu, true);

  const mixed = detectTextLanguage("నా uploaded PDF లో ఉన్న RAG architecture గురించి explain చేయి.");
  assert.equal(mixed.languageCode, "te-IN");
  assert.equal(mixed.scriptMix, "mixed");
  assert.equal(mixed.hasTelugu, true);
  assert.equal(hasTeluguScript("న్యూరల్ నెట్‌వర్క్ అంటే ఏమిటి?"), true);
});

test("formatForSpeech strips Markdown, code blocks, tables, HTML, and citations cleanly", () => {
  const md = `## Introduction\n\n**Node.js** is a \`JavaScript\` runtime. [Doc 1] (Page 3)\n\n\`\`\`javascript\nconsole.log('Hello');\n\`\`\`\n\n| Key | Value |\n| --- | --- |\n| Port | 5001 |\n\nVisit [Docs](https://example.com) <b>now</b>.`;
  const spoken = formatForSpeech(md, { languageCode: "en-IN" });

  assert.match(spoken, /Introduction\./);
  assert.match(spoken, /Node\.js is a JavaScript runtime\./);
  assert.match(spoken, /code example is displayed on your screen/i);
  assert.doesNotMatch(spoken, /console\.log/);
  assert.doesNotMatch(spoken, /\[Doc 1\]/);
  assert.doesNotMatch(spoken, /https:\/\/example\.com/);
  assert.doesNotMatch(spoken, /<b>/);
  assert.doesNotMatch(spoken, /##|\*\*|```|\| --- \|/);

  const teSpoken = formatForSpeech("```py\nprint(1)\n```", { languageCode: "te-IN" });
  assert.match(teSpoken, /కోడ్ ఉదాహరణ/);
});

test("segmentMixedLanguageText preserves English technical terms inside Telugu sentences", () => {
  const runs = segmentMixedLanguageText("Node.js అనేది JavaScript runtime environment.", "te-IN");
  assert.equal(runs.length, 3);
  assert.deepEqual(runs[0], { lang: "en-IN", text: "Node.js" });
  assert.deepEqual(runs[1], { lang: "te-IN", text: "అనేది" });
  assert.deepEqual(runs[2], { lang: "en-IN", text: "JavaScript runtime environment." });
});

test("buildMultilingualSsml escapes XML and switches voices cleanly", () => {
  const ssml = buildMultilingualSsml({
    text: "API & React అనేది fast.",
    defaultLang: "te-IN",
    voiceEn: "en-IN-AashiNeural",
    voiceTe: "te-IN-ShrutiNeural",
    speed: 1.25,
  });
  assert.match(ssml, /<voice name="en-IN-AashiNeural"><prosody rate="\+25%">API &amp; React<\/prosody><\/voice>/);
  assert.match(ssml, /<voice name="te-IN-ShrutiNeural"><prosody rate="\+25%">అనేది<\/prosody><\/voice>/);
  assert.match(ssml, /<voice name="en-IN-AashiNeural"><prosody rate="\+25%">fast\.<\/prosody><\/voice>/);
});

test("voice query routing handles Telugu document and knowledge base intent", () => {
  const docRoute = routeQueryDeterministic({
    question: "నా పీడీఎఫ్ లో ఉన్న చాప్టర్ గురించి చెప్పు",
    requestedMode: "auto",
    hasAttachedDocs: true,
    hasAnyKnowledge: false,
  });
  assert.equal(docRoute.route, "document");

  const kbRoute = routeQueryDeterministic({
    question: "నా నాలెడ్జ్ బేస్ లో సేవ్ చేసిన Azure వివరాలు",
    requestedMode: "auto",
    hasAttachedDocs: false,
    hasAnyKnowledge: true,
  });
  assert.equal(kbRoute.route, "knowledge");
});

test("voice sessions enforce strict multi-user ownership isolation", () => {
  const session = createVoiceSession({
    userId: "11111111-1111-1111-1111-111111111111",
    inputLanguage: "te-IN",
    outputLanguage: "auto",
  });
  assert.equal(session.status, "active");

  // Another user must NOT be allowed to stop User A's voice session
  assert.throws(
    () => stopVoiceSession(session.id, "22222222-2222-2222-2222-222222222222"),
    /not found/i
  );

  // Owner can stop cleanly
  const stopped = stopVoiceSession(session.id, "11111111-1111-1111-1111-111111111111");
  assert.equal(stopped.status, "stopped");
});
