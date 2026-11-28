"use strict";

// Session-only settings: never written to localStorage, cookies, or Cache API.
function localTodayISO() {
    const date = new Date();
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}
const DEFAULT_SETTINGS = Object.freeze({
    startDate: localTodayISO(),
    daysPerSet: 7,
    wordsPerSet: 35
});
let settings = { ...DEFAULT_SETTINGS };
const TABLE_PAGE_SIZE = 50;
const $ = id => document.getElementById(id);

const categories = [
    { id: "General & Daily Life", name: "General & Daily Life", emoji: "🌎" },
    { id: "People & Society", name: "People & Society", emoji: "🧠" },
    { id: "Action & Adventure", name: "Action & Adventure", emoji: "⚔️" },
    { id: "Science & Nature", name: "Science & Nature", emoji: "🔬" },
    { id: "World & Civilization", name: "World & Civilization", emoji: "🏛️" },
    { id: "Fantasy & Mystery", name: "Fantasy & Mystery", emoji: "✨" }
];

let words = [];
let deck = [];
let originalDeck = [];
let fullRoundDeck = [];
let fullRoundDirections = [];
let focusedStudyActive = false;
const focusSelection = new Set();
function clearFocusSelection() { focusSelection.clear(); }
let summaryReturnPage = "game";
let cursor = 0;
let gameMode = "new";
let selectedMode = "new";
let selectedCount = "35";
let selectedDirection = "mixed";
let selectedPractice = "flashcard";
let typingChecked = false;
let typingCorrect = false;
let typingResults = [];
let cardDirections = [];
let scheduledWords = [];
let tablePage = 0;
let wordTableFilter = "all";
const norm = value => String(value ?? "").trim();
const truth = value => ["true", "1", "yes", "y"].includes(norm(value).toLowerCase());

function parseCSV(source) {
    const rows = [];
    let row = [], field = "", quoted = false;
    for (let i = 0; i < source.length; i++) {
        const char = source[i];
        if (char === '"') {
            if (quoted && source[i + 1] === '"') { field += '"'; i++; }
            else quoted = !quoted;
        } else if (char === "," && !quoted) {
            row.push(field); field = "";
        } else if ((char === "\n" || char === "\r") && !quoted) {
            if (char === "\r" && source[i + 1] === "\n") i++;
            row.push(field);
            if (row.some(value => value.trim())) rows.push(row);
            row = []; field = "";
        } else field += char;
    }
    row.push(field);
    if (row.some(value => value.trim())) rows.push(row);
    const headers = (rows.shift() || []).map(value => value.replace(/^\uFEFF/, "").trim());
    return rows.map(values => Object.fromEntries(headers.map((key, i) => [key, norm(values[i])])));
}

function shuffle(items) {
    for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
}

function currentSetIndex(date = new Date()) {
    // Compare local calendar dates as UTC day numbers, avoiding DST/time-of-day drift.
    const todayDay = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    const [year, month, day] = settings.startDate.split("-").map(Number);
    const startDay = Date.UTC(year, month - 1, day);
    return Math.max(0, Math.floor((todayDay - startDay) / 86400000 / settings.daysPerSet));
}

// The CSV is the sole source of truth. No browser persistence.
const learningState = word => truth(word.known) ? "known" : "learning";

// Preserve CSV row order within each category; interleave categories fairly.
function orderedLearningWords() {
    const available = words.filter(w => truth(w.enabled));
    const buckets = categories.map(cat => available.filter(w => w.category === cat.id));
    const other = available.filter(w => !categories.some(cat => cat.id === w.category));
    if (other.length) buckets.push(other);
    const ordered = [];
    let remaining = true;
    while (remaining) {
        remaining = false;
        for (const bucket of buckets) {
            if (bucket.length) { ordered.push(bucket.shift()); remaining = true; }
        }
    }
    return ordered;
}

function getWordSchedule() {
    // Dynamic queue: filter known FIRST, then partition by configured sets.
    // Every enabled unknown word is in exactly one of: Review, New, Upcoming.
    const ordered = scheduledWords.filter(w => !truth(w.known));
    const index = currentSetIndex();
    const start = index * settings.wordsPerSet;
    const end = start + settings.wordsPerSet;
    return {
        ordered, current: ordered.slice(start, end), older: ordered.slice(0, start),
        upcoming: ordered.slice(end), start, end
    };
}

function getNewWords() { return shuffle([...getWordSchedule().current]); }
function getReviewWords(count = 25) {
    const older = shuffle([...getWordSchedule().older]);
    return count === "all" ? older : older.slice(0, Number(count));
}
function getKnownWords(count = 25) {
    const known = shuffle(words.filter(w => truth(w.enabled) && truth(w.known)));
    return count === "all" ? known : known.slice(0, Number(count));
}

function show(id) {
    ["home", "setup", "game", "complete", "all-words", "dialogue-list", "round-summary"].forEach(page => {
        $(page).classList.toggle("hidden", page !== id);
    });
    if (id === "home") clearFocusSelection();
    window.scrollTo(0, 0);
}

function stopSpeech() {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
}

function speakText(text) {
    if (!text) return;
    if (!("speechSynthesis" in window)) {
        alert("อุปกรณ์นี้ไม่รองรับเสียงอ่านผ่าน Browser");
        return;
    }
    stopSpeech();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-US";
    utterance.rate = 0.85;
    const voice = window.speechSynthesis.getVoices().find(v => v.lang.toLowerCase() === "en-us");
    if (voice) utterance.voice = voice;
    window.speechSynthesis.speak(utterance);
}

function refreshHome() {
    const setIndex = currentSetIndex();
    const { current, older, upcoming } = getWordSchedule();
    $("hero-learning-description").textContent = `เรียนคำใหม่ ${settings.wordsPerSet} คำทุก ${settings.daysPerSet} วัน และกลับมาทบทวนคำเก่าได้ทุกเมื่อ ♡`;
    $("new-set-label").textContent = `Set ${setIndex + 1} · ${current.length}/${settings.wordsPerSet} คำ · ${settings.daysPerSet} วัน`;
    $("date-summary").textContent = `Set ${setIndex + 1} · New ${current.length}/${settings.wordsPerSet} คำ · Review ${older.length} คำ · รอเรียน ${upcoming.length} คำ · เริ่ม ${settings.startDate} · ทุก ${settings.daysPerSet} วัน`;
}

function syncSettingsInputs() {
    $("setting-start-date").value = settings.startDate;
    $("setting-days").value = String(settings.daysPerSet);
    $("setting-words").value = String(settings.wordsPerSet);
}

function validCalendarDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function applyLearningSettings(event) {
    event.preventDefault();
    const startDate = $("setting-start-date").value;
    const daysPerSet = Number($("setting-days").value);
    const wordsPerSet = Number($("setting-words").value);
    const feedback = $("settings-feedback");

    if (!validCalendarDate(startDate) ||
        !Number.isSafeInteger(daysPerSet) || daysPerSet < 1 || daysPerSet > 365 ||
        !Number.isSafeInteger(wordsPerSet) || wordsPerSet < 1 || wordsPerSet > 1000) {
        feedback.textContent = "กรุณาใส่วันที่จริง จำนวนวัน 1–365 และจำนวนคำ 1–1000";
        return;
    }

    settings = { startDate, daysPerSet, wordsPerSet };
    refreshHome();
    feedback.textContent = "✓ Apply สำเร็จ · อัปเดต Set แล้ว (ใช้เฉพาะหน้าที่เปิดอยู่)";
}

function resetLearningSettings() {
    settings = { ...DEFAULT_SETTINGS };
    syncSettingsInputs();
    refreshHome();
    $("settings-feedback").textContent = "↻ คืนค่า Default แล้ว";
}

function openSetup(mode) {
    stopSpeech();
    selectedMode = mode;
    selectedCount = "35";
    selectedDirection = "mixed";
    selectedPractice = "flashcard";
    $("setup-title").textContent = mode === "new" ? "📖 New Words" : mode === "review" ? "🔁 Review" : "⭐ Practice Known";
    $("setup-count-wrap").classList.toggle("hidden", mode === "new");
    $("setup-description").textContent = mode === "new"
        ? `${settings.wordsPerSet} คำต่อ Set · ${settings.daysPerSet} วันต่อ Set (อาจน้อยลงเมื่อคำศัพท์ใกล้หมด)`
        : mode === "review" ? "สุ่มคำที่ยังจำไม่ได้จาก Set ก่อนหน้า" : "สุ่มคำที่ทำเครื่องหมาย known = TRUE";
    updateSetupButtons();
    updatePracticeUI();
    show("setup");
}

function updateSetupButtons() {
    document.querySelectorAll("[data-count]").forEach(button => {
        const active = button.dataset.count === selectedCount;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
    });
    document.querySelectorAll("[data-direction]").forEach(button => {
        const active = button.dataset.direction === selectedDirection;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
    });
}

function updatePracticeUI() {
    document.querySelectorAll("[data-practice]").forEach(button => {
        const active = button.dataset.practice === selectedPractice;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
    });
    $("direction-wrap").classList.toggle("hidden", selectedPractice === "typing");
    $("practice-description").textContent = selectedPractice === "typing"
        ? "เริ่มฝึกพิมพ์คำอังกฤษจากคำแปลไทยทันที (ไม่สนตัวพิมพ์ใหญ่เล็ก)"
        : "ดูคำศัพท์และกดเฉลยตามปกติ";
}

function normalizeAnswer(value) {
    return norm(value).normalize("NFKC").toLocaleLowerCase("en-US").replace(/\s+/g, " ");
}

function checkTyping(skip = false) {
    if (selectedPractice !== "typing" || typingChecked) return;
    const input = $("typing-input");
    if (!skip && !input.value.trim()) {
        $("typing-feedback").textContent = "ลองพิมพ์คำตอบก่อน หรือกดดูเฉลย ♡";
        return;
    }
    typingCorrect = !skip && normalizeAnswer(input.value) === normalizeAnswer(deck[cursor].word);
    typingChecked = true;
    typingResults[cursor] = typingCorrect;
    input.disabled = true;
    $("next").focus({ preventScroll: true });
    $("typing-feedback").textContent = typingCorrect
        ? `✓ ถูกต้อง! ${deck[cursor].word} ♡`
        : `✦ คำตอบที่ถูกต้อง: ${deck[cursor].word}`;
    $("typing-feedback").classList.toggle("correct", typingCorrect);
    $("answer").classList.remove("hidden");
    $("speak").classList.remove("hidden");
    txt("ipa", deck[cursor].ipa_us);
    txt("part", deck[cursor].pos);
    $("typing-skip").classList.add("hidden");
    txt("next", cursor === deck.length - 1 ? "Finish round ✨" : "Next word ➜");
    speakText(deck[cursor].word);
}

function start(mode = selectedMode) {
    stopSpeech();
    gameMode = mode;
    deck = mode === "review" ? getReviewWords(selectedCount)
        : mode === "known" ? getKnownWords(selectedCount) : getNewWords();
    originalDeck = [...deck];
    fullRoundDeck = [];
    fullRoundDirections = [];
    focusedStudyActive = false;
    clearFocusSelection();
    if (!deck.length) {
        $("home-message").textContent = mode === "known"
            ? "ยังไม่มีคำศัพท์ที่ทำเครื่องหมายว่าจำได้ ♡"
            : mode === "review" ? "ยังไม่มีคำศัพท์เก่าที่ต้องทบทวน ♡"
            : "ไม่มีคำศัพท์ที่ต้องเรียนใน Set นี้แล้ว ♡";
        show("home");
        return;
    }
    // Mixed is balanced per session, but randomly assigned per card.
    cardDirections = selectedDirection === "mixed"
        ? shuffle(deck.map((_, i) => i % 2 === 0 ? "en" : "th"))
        : deck.map(() => selectedDirection);
    $("home-message").textContent = "";
    cursor = 0;
    typingResults = [];
    show("game");
    renderCard();
}

function txt(id, value) { $(id).textContent = value || ""; }

function renderCard() {
    const word = deck[cursor];
    $("card-memory").textContent = learningState(word) === "known" ? "✓ จำได้" : "↻ ยังจำไม่ได้";
    txt("progress-label", `${gameMode === "review" ? "Review" : gameMode === "known" ? "Practice Known" : "New Words"} · ${cursor + 1} / ${deck.length}`);
    $("progress-fill").style.width = `${100 * (cursor + 1) / deck.length}%`;
    const category = categories.find(item => item.id === word.category);
    txt("card-decor", category?.emoji || "☁️");
    txt("card-category", category?.name || word.category);
    const thaiFirst = selectedPractice === "typing" || cardDirections[cursor] === "th";
    txt("word", thaiFirst ? word.meaning_th : word.word);
    txt("ipa", thaiFirst ? "" : word.ipa_us);
    txt("part", thaiFirst ? "" : word.pos);
    txt("meaning", thaiFirst ? word.word : word.meaning_th);
    txt("answer-divider", thaiFirst ? "✧ English answer ✧" : "✧ meaning ✧");
    $("speak").classList.toggle("hidden", thaiFirst);
    $("card-direction").textContent = thaiFirst ? "ไทย → อังกฤษ" : "English → Thai";
    $("answer").classList.add("hidden");
    $("examples-panel").classList.add("hidden");
    $("reveal").classList.toggle("hidden", selectedPractice === "typing");
    $("typing-panel").classList.toggle("hidden", selectedPractice !== "typing");
    $("keyboard-hint").textContent = selectedPractice === "typing" ? "⌨️ Enter = Check / Next · Space / → = Next after check" : "⌨️ Space / Enter / → = Reveal / Next";
    if (selectedPractice === "typing") {
        typingChecked = false;
        typingCorrect = false;
        $("typing-input").value = "";
        $("typing-input").disabled = false;
        $("typing-feedback").textContent = "";
        $("typing-feedback").classList.remove("correct");
        $("typing-skip").classList.remove("hidden");
        txt("meaning", word.word);
        txt("answer-divider", "✧ English answer ✧");
        if (window.matchMedia("(pointer: fine)").matches) {
            $("typing-input").focus({ preventScroll: true });
        }
    }

    const forms = [word.v1, word.v2, word.v3, word.future];
    $("verb-forms").classList.toggle("hidden", !forms.some(Boolean));
    txt("verb-forms", forms.some(Boolean)
        ? `V1: ${word.v1 || "—"} · V2: ${word.v2 || "—"} · V3: ${word.v3 || "—"} · Future: ${word.future || "—"}`
        : "");

    $("examples").replaceChildren();
    for (let i = 1; i <= 3; i++) {
        const english = word[`example_${i}`];
        if (!english) continue;
        const box = document.createElement("div");
        box.className = "example";
        const line = document.createElement("div");
        line.className = "example-line";
        const sentence = document.createElement("strong");
        sentence.textContent = `${i}. ${english}`;
        const audio = document.createElement("button");
        audio.className = "example-sound";
        audio.type = "button";
        audio.textContent = "🔊";
        audio.title = `ฟังประโยคตัวอย่างที่ ${i}`;
        audio.setAttribute("aria-label", `ฟังประโยคตัวอย่างที่ ${i}`);
        audio.addEventListener("click", () => speakText(english));
        line.append(sentence, audio);
        const translation = document.createElement("p");
        translation.textContent = word[`example_${i}_th`] || "";
        box.append(line, translation);
        $("examples").append(box);
    }
    txt("next", selectedPractice === "typing" ? "Check answer ♡" : "Reveal answer ♡");
    if (!thaiFirst) speakText(word.word);
}

function revealAnswer() {
    if (!$("answer").classList.contains("hidden")) return;
    $("answer").classList.remove("hidden");
    $("examples-panel").classList.remove("hidden");
    $("reveal").classList.add("hidden");
    txt("next", cursor === deck.length - 1 ? "Finish round ✨" : "Next word ➜");
    if (cardDirections[cursor] === "th") {
        txt("ipa", deck[cursor].ipa_us);
        txt("part", deck[cursor].pos);
        $("speak").classList.remove("hidden");
        speakText(deck[cursor].word);
    }
}

function next() {
    if (selectedPractice === "typing" && !typingChecked) { checkTyping(); return; }
    if ($("answer").classList.contains("hidden")) {
        revealAnswer();
        return;
    }
    stopSpeech();
    if (cursor + 1 >= deck.length) {
        const correct = typingResults.filter(Boolean).length;
        txt("finish-text", selectedPractice === "typing"
            ? `ฝึกครบ ${deck.length} คำ · ตอบถูก ${correct} · ยังต้องฝึก ${deck.length - correct} คำ ♡`
            : `คุณเรียนครบ ${deck.length} คำแล้ว! กลับมาทบทวนได้ทุกเมื่อ ♡`);
        show("complete");
    } else {
        cursor++;
        renderCard();
    }
}

function getFilteredWords() {
    const search = $("word-search").value.trim().toLocaleLowerCase();
    const schedule = getWordSchedule();
    const newRows = new Set(schedule.current.map(w => w.rowNumber));
    const oldRows = new Set(schedule.older.map(w => w.rowNumber));
    return words.filter(word => {
        const inSet = wordTableFilter === "all" ||
            (wordTableFilter === "known" && learningState(word) === "known") ||
            (wordTableFilter === "learning" && learningState(word) === "learning") ||
            (wordTableFilter === "new" && newRows.has(word.rowNumber)) ||
            (wordTableFilter === "old" && oldRows.has(word.rowNumber));
        return inSet && truth(word.enabled) &&
            [word.word, word.pos, word.meaning_th].some(value => norm(value).toLocaleLowerCase().includes(search));
    });
}

function renderTable() {
    const matches = getFilteredWords();
    const pages = Math.max(1, Math.ceil(matches.length / TABLE_PAGE_SIZE));
    tablePage = Math.min(tablePage, pages - 1);
    const pageWords = matches.slice(tablePage * TABLE_PAGE_SIZE, (tablePage + 1) * TABLE_PAGE_SIZE);
    const body = $("word-rows");
    body.replaceChildren();
    const schedule = getWordSchedule();
    const newRows = new Set(schedule.current.map(w => w.rowNumber));
    const oldRows = new Set(schedule.older.map(w => w.rowNumber));
    for (const word of pageWords) {
        const tr = document.createElement("tr");
        for (const value of [word.word, word.pos, word.meaning_th]) {
            const td = document.createElement("td");
            td.textContent = value || "—";
            tr.append(td);
        }
        const statusCell = document.createElement("td");
        const status = document.createElement("span");
        const isNew = newRows.has(word.rowNumber);
        const isOld = oldRows.has(word.rowNumber);
        status.className = `word-status ${isNew ? "status-new" : isOld ? "status-old" : "status-upcoming"}`;
        status.textContent = learningState(word) === "known" ? "⭐ Known" : isNew ? "🌱 New" : isOld ? "🔁 Old" : "🔒 Upcoming";
        statusCell.append(status);
        tr.append(statusCell);
        const memoryCell = document.createElement("td");
        const memoryBadge = document.createElement("span");
        memoryBadge.className = `memory-select ${learningState(word) === "known" ? "memory-known" : "memory-learning"}`;
        memoryBadge.textContent = learningState(word) === "known" ? "✓ จำได้" : "↻ ยังจำไม่ได้";
        memoryCell.append(memoryBadge);
        tr.append(memoryCell);
        const soundCell = document.createElement("td");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "table-sound";
        button.textContent = "🔊";
        button.setAttribute("aria-label", `ฟังคำว่า ${word.word}`);
        button.addEventListener("click", () => speakText(word.word));
        soundCell.append(button);
        tr.append(soundCell);
        body.append(tr);
    }
    txt("all-count", `พบ ${matches.length} คำ · จำได้ ${words.filter(w => learningState(w) === "known").length} · ยังจำไม่ได้ ${words.filter(w => learningState(w) === "learning").length}`);
    txt("page-label", `${tablePage + 1} / ${pages}`);
    $("page-prev").disabled = tablePage === 0;
    $("page-next").disabled = tablePage >= pages - 1;
}

async function load() {
    try {
        const response = await fetch("vocabulary.csv", { cache: "no-cache" });
        if (!response.ok) throw Error(`HTTP ${response.status}`);
        words = parseCSV(await response.text()).map((word, index) => ({ ...word, rowNumber: index + 1 }));
        if (!words.length) throw Error("CSV is empty");
        if (!("known" in words[0])) throw Error("ไม่พบคอลัมน์ known ใน vocabulary.csv");
        const ids = words.map(w => w.id).filter(Boolean);
        if (new Set(ids).size !== ids.length) throw Error("พบ id ซ้ำใน vocabulary.csv");
        scheduledWords = orderedLearningWords();
        refreshHome();
    } catch (error) {
        $("home-message").textContent = `อ่าน vocabulary.csv ไม่สำเร็จ: ${error.message} (ต้องเปิดผ่านเว็บเซิร์ฟเวอร์)`;
        ["open-new", "open-review", "open-known", "open-all"].forEach(id => $(id).disabled = true);
    }
}

$("learning-settings-form").addEventListener("submit", applyLearningSettings);
$("settings-reset").addEventListener("click", resetLearningSettings);
syncSettingsInputs();

$("open-new").addEventListener("click", () => openSetup("new"));
$("open-review").addEventListener("click", () => openSetup("review"));
$("open-known").addEventListener("click", () => openSetup("known"));
$("setup-home").addEventListener("click", () => show("home"));
$("setup-start").addEventListener("click", () => start(selectedMode));
$("setup-practices").addEventListener("click", event => {
    const button = event.target.closest("[data-practice]");
    if (!button) return;
    selectedPractice = button.dataset.practice;
    updatePracticeUI();
    if (selectedPractice === "typing") start(selectedMode);
});
$("typing-input").addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.isComposing && !event.repeat) {
        event.preventDefault();
        next();
    }
});
$("typing-skip").addEventListener("click", () => checkTyping(true));
$("setup-counts").addEventListener("click", event => {
    const button = event.target.closest("[data-count]");
    if (!button) return;
    selectedCount = button.dataset.count;
    updateSetupButtons();
});
$("setup-directions").addEventListener("click", event => {
    const button = event.target.closest("[data-direction]");
    if (!button) return;
    selectedDirection = button.dataset.direction;
    updateSetupButtons();
});
$("open-all").addEventListener("click", () => { stopSpeech(); tablePage = 0; renderTable(); show("all-words"); });
$("go-home").addEventListener("click", () => { stopSpeech(); refreshHome(); show("home"); });
$("all-home").addEventListener("click", () => { stopSpeech(); refreshHome(); show("home"); });
$("finish-home").addEventListener("click", () => { refreshHome(); show("home"); });
$("restart").addEventListener("click", () => start(gameMode));
$("again").addEventListener("click", () => start(gameMode));
$("next").addEventListener("click", next);

// Keyboard shortcuts for both practice modes.
document.addEventListener("keydown", event => {
    if ($("game").classList.contains("hidden") || event.defaultPrevented) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.repeat || event.isComposing) return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable ||
        ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
    const space = event.code === "Space" || event.key === " ";
    const enter = event.key === "Enter";
    const right = event.key === "ArrowRight";
    if (!space && !enter && !right) return;
    if (selectedPractice === "typing" && !typingChecked && !enter) return;
    event.preventDefault();
    next();
});
$("reveal").addEventListener("click", revealAnswer);
$("speak").addEventListener("click", () => speakText(deck[cursor]?.word));
$("word-filter").addEventListener("click", event => {
    const button = event.target.closest("[data-word-filter]");
    if (!button) return;
    wordTableFilter = button.dataset.wordFilter;
    $("word-filter").querySelectorAll("[data-word-filter]").forEach(item => {
        const active = item === button;
        item.classList.toggle("active", active);
        item.setAttribute("aria-pressed", String(active));
    });
    tablePage = 0;
    renderTable();
});
$("word-search").addEventListener("input", () => { tablePage = 0; renderTable(); });
$("page-prev").addEventListener("click", () => { tablePage--; renderTable(); });
$("page-next").addEventListener("click", () => { tablePage++; renderTable(); });


// Session-only ordering. No localStorage, sessionStorage, IndexedDB, or cache writes.
function openRoundSummary(fromPage = "game") {
    if (!deck.length) return;
    stopSpeech();
    summaryReturnPage = fromPage;
    // Summary always displays the complete original round, not the focused subset.
    if (focusedStudyActive) {
        deck = [...fullRoundDeck];
        cardDirections = [...fullRoundDirections];
    }
    renderRoundSummary();
    show("round-summary");
}

function makeSummaryCell(row, value) {
    const cell = document.createElement("td");
    cell.textContent = value || "—";
    row.append(cell);
    return cell;
}

function summaryDragHandle(index, word) {
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "summary-drag-handle";
    handle.textContent = "⠿";
    handle.title = `ลากเพื่อจัดลำดับ ${word.word}`;
    handle.setAttribute("aria-label", handle.title);
    handle.addEventListener("pointerdown", event => {
        if (event.button !== 0 && event.pointerType === "mouse") return;
        event.preventDefault();
        const source = handle.closest(".summary-word-card");
        source.classList.add("dragging");
        handle.setPointerCapture(event.pointerId);
        let targetIndex = index;
        const onMove = moveEvent => {
            const target = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY)?.closest(".summary-word-card");
            document.querySelectorAll(".summary-word-card.drag-target").forEach(el => el.classList.remove("drag-target"));
            if (target && target.dataset.index !== undefined) {
                targetIndex = Number(target.dataset.index);
                if (target !== source) target.classList.add("drag-target");
            }
        };
        const onEnd = () => {
            handle.removeEventListener("pointermove", onMove);
            handle.removeEventListener("pointerup", onEnd);
            handle.removeEventListener("pointercancel", onCancel);
            source.classList.remove("dragging");
            document.querySelectorAll(".summary-word-card.drag-target").forEach(el => el.classList.remove("drag-target"));
            moveSummaryWord(index, targetIndex);
        };
        const onCancel = () => { targetIndex = index; onEnd(); };
        handle.addEventListener("pointermove", onMove);
        handle.addEventListener("pointerup", onEnd);
        handle.addEventListener("pointercancel", onCancel);
    });
    return handle;
}

function moveSummaryWord(from, to) {
    if (from === to || from < 0 || to < 0 || to >= deck.length) return;
    const [word] = deck.splice(from, 1);
    const [direction] = cardDirections.splice(from, 1);
    deck.splice(to, 0, word);
    cardDirections.splice(to, 0, direction);
    renderRoundSummary();
}

function renderRoundSummary() {
    const body = $("summary-rows");
    body.replaceChildren();
    const unknown = deck.filter(word => learningState(word) === "learning").length;
    txt("summary-count", `${deck.length} คำ · ยังจำไม่ได้ ${unknown} · จำได้ ${deck.length - unknown} · Focus ${focusSelection.size}/${deck.length}`);
    txt("summary-focus-count", `✓ Selected ${focusSelection.size} / ${deck.length} · ${focusSelection.size ? "สุ่มเฉพาะการ์ดสีเขียว" : "ยังไม่เลือก = เรียนทุกคำตามลำดับ"}`);

    deck.forEach((word, index) => {
        const card = document.createElement("article");
        card.className = "summary-word-card";
        card.classList.toggle("is-focused", focusSelection.has(word));
        card.dataset.index = String(index);
        const handle = summaryDragHandle(index, word);
        const number = document.createElement("span");
        number.className = "summary-card-number";
        number.textContent = String(index + 1).padStart(2, "0");
        const wordButton = document.createElement("button");
        wordButton.type = "button";
        wordButton.className = "summary-card-word";
        wordButton.textContent = word.word;
        wordButton.title = `ฟังเสียง ${word.word}`;
        wordButton.addEventListener("click", () => speakText(word.word));
        const speaker = document.createElement("button");
        speaker.type = "button";
        speaker.className = "summary-row-sound";
        speaker.textContent = "🔊";
        speaker.setAttribute("aria-label", `ฟังเสียง ${word.word}`);
        speaker.addEventListener("click", () => speakText(word.word));
        const ipa = document.createElement("span");
        ipa.className = "summary-row-ipa";
        ipa.textContent = word.ipa_us || "—";
        const pos = document.createElement("span");
        pos.className = "summary-row-pos";
        pos.textContent = word.pos || "—";
        const memory = document.createElement("span");
        memory.className = `summary-card-memory ${learningState(word) === "known" ? "is-known" : ""}`;
        memory.textContent = learningState(word) === "known" ? "✓ จำได้" : "♡ ยังจำไม่ได้";
        const meaning = document.createElement("span");
        meaning.className = "summary-card-meaning";
        meaning.textContent = word.meaning_th || "—";
        const top = document.createElement("button");
        top.type = "button";
        top.className = "summary-row-top";
        top.textContent = "⤒ Top";
        top.disabled = index === 0;
        top.title = `ย้าย ${word.word} ขึ้นเป็นอันดับแรก`;
        top.setAttribute("aria-label", top.title);
        top.addEventListener("click", () => {
            // Keep the viewport stable so the next unfamiliar word can be scanned.
            const oldY = window.scrollY;
            moveSummaryWord(index, 0);
            window.scrollTo({ top: oldY, behavior: "instant" });
        });
        const focus = document.createElement("button");
        focus.type = "button";
        focus.className = "summary-focus-button";
        const selected = focusSelection.has(word);
        focus.textContent = selected ? "✓ Selected" : "♡ Focus";
        focus.setAttribute("aria-pressed", String(selected));
        focus.setAttribute("aria-label", `${selected ? "ยกเลิก Focus" : "เลือก Focus"} ${word.word}`);
        focus.addEventListener("click", () => {
            if (focusSelection.has(word)) focusSelection.delete(word);
            else focusSelection.add(word);
            renderRoundSummary();
        });
        card.append(top, handle, number, wordButton, speaker, ipa, pos, meaning, memory, focus);
        body.append(card);
    });
}

$("open-summary").addEventListener("click", () => openRoundSummary("game"));
$("finish-summary").addEventListener("click", () => openRoundSummary("complete"));
$("summary-back").addEventListener("click", () => {
    stopSpeech();
    if (focusedStudyActive) {
        fullRoundDeck = [...deck];
        fullRoundDirections = [...cardDirections];
        const paired = fullRoundDeck.map((word, index) => ({ word, direction: fullRoundDirections[index] }))
            .filter(item => focusSelection.has(item.word));
        deck = paired.map(item => item.word);
        cardDirections = paired.map(item => item.direction);
        if (!deck.length) {
            deck = [...fullRoundDeck];
            cardDirections = [...fullRoundDirections];
            focusedStudyActive = false;
        }
    }
    show(summaryReturnPage);
    if (summaryReturnPage === "game") {
        cursor = Math.min(cursor, deck.length - 1);
        renderCard();
    }
});
$("summary-study").addEventListener("click", () => {
    stopSpeech();
    // Keep a separate complete list. Studying a subset must never delete
    // the other cards from Word Summary.
    fullRoundDeck = [...deck];
    fullRoundDirections = [...cardDirections];
    focusedStudyActive = focusSelection.size > 0;
    if (focusedStudyActive) {
        fullRoundDeck = [...deck];
        fullRoundDirections = [...cardDirections];
        const paired = fullRoundDeck.map((word, index) => ({ word, direction: fullRoundDirections[index] }))
            .filter(item => focusSelection.has(item.word));
        shuffle(paired);
        deck = paired.map(item => item.word);
        cardDirections = paired.map(item => item.direction);
    }
    cursor = 0;
    show("game");
    renderCard();
});
$("summary-reset").addEventListener("click", () => {
    const directions = new Map(deck.map((word, index) => [word, cardDirections[index]]));
    deck = [...originalDeck];
    cardDirections = deck.map(word => directions.get(word));
    renderRoundSummary();
});
$("summary-unknown").addEventListener("click", () => {
    const paired = deck.map((word, index) => ({ word, direction: cardDirections[index] }));
    paired.sort((a, b) => Number(learningState(a.word) === "known") - Number(learningState(b.word) === "known"));
    deck = paired.map(item => item.word);
    cardDirections = paired.map(item => item.direction);
    renderRoundSummary();
});

refreshHome();
load();
// v18: No app-managed persistent storage. Unregister older workers and
// delete only caches belonging to Cloud Candy (never other projects).
if ("serviceWorker" in navigator) {
    window.addEventListener("load", async () => {
        try {
            const registrations = await navigator.serviceWorker.getRegistrations();
            const scope = new URL("./", location.href).href;
            await Promise.all(registrations.filter(r => r.scope === scope).map(r => r.unregister()));
            if ("caches" in window) {
                const keys = await caches.keys();
                await Promise.all(keys.filter(k => k.startsWith("cloud-candy-vocab-")).map(k => caches.delete(k)));
            }
        } catch (error) { console.warn("Legacy cache cleanup:", error); }
    });
}


// Standalone game-dialogue table. Existing vocabulary and learning logic unchanged.
let dialogueRows = [];
let dialoguePage = 0;
const DIALOGUE_PAGE_SIZE = 50;
let dialogueLoaded = false;
async function openDialogues() {
    stopSpeech();
    show("dialogue-list");
    if (!dialogueLoaded) {
        try {
            const response = await fetch("localization_en_th.csv", { cache: "no-cache" });
            if (!response.ok) throw Error(`HTTP ${response.status}`);
            dialogueRows = parseCSV(await response.text()).filter(row => row.english.includes(":"));
            dialogueLoaded = true;
        } catch (error) {
            $("dialogue-count").textContent = `โหลดบทสนทนาไม่สำเร็จ: ${error.message}`;
            return;
        }
    }
    dialoguePage = 0;
    renderDialogues();
}
function renderDialogues() {
    const query = $("dialogue-search").value.trim().toLocaleLowerCase();
    const matches = dialogueRows.filter(row =>
        [row.english, row.thai].some(value => norm(value).toLocaleLowerCase().includes(query)));
    const pages = Math.max(1, Math.ceil(matches.length / DIALOGUE_PAGE_SIZE));
    dialoguePage = Math.max(0, Math.min(dialoguePage, pages - 1));
    const tbody = $("dialogue-rows");
    tbody.replaceChildren();
    for (const row of matches.slice(dialoguePage * DIALOGUE_PAGE_SIZE, (dialoguePage + 1) * DIALOGUE_PAGE_SIZE)) {
        const tr = document.createElement("tr");
        for (const value of [row.english, row.thai]) {
            const td = document.createElement("td");
            td.textContent = value || "—";
            tr.append(td);
        }
        const td = document.createElement("td");
        const sound = document.createElement("button");
        sound.type = "button";
        sound.className = "table-sound";
        sound.textContent = "🔊";
        sound.setAttribute("aria-label", `ฟัง ${row.english}`);
        sound.addEventListener("click", () => speakText(row.english));
        td.append(sound);
        tr.append(td);
        tbody.append(tr);
    }
    $("dialogue-count").textContent = `พบ ${matches.length.toLocaleString()} บรรทัด (เฉพาะ English ที่มี :)`;
    $("dialogue-page-label").textContent = `${dialoguePage + 1} / ${pages}`;
    $("dialogue-prev").disabled = dialoguePage === 0;
    $("dialogue-next").disabled = dialoguePage >= pages - 1;
}
$("open-dialogue").addEventListener("click", openDialogues);
$("dialogue-home").addEventListener("click", () => { stopSpeech(); refreshHome(); show("home"); });
$("dialogue-search").addEventListener("input", () => { dialoguePage = 0; renderDialogues(); });
$("dialogue-prev").addEventListener("click", () => { dialoguePage--; renderDialogues(); });
$("dialogue-next").addEventListener("click", () => { dialoguePage++; renderDialogues(); });
