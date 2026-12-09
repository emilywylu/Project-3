const socket = io();

// SOUND AND MOTIF ----------
const NOTE = "A5";
const MY_NOTE = "E5";
const END_NOTE = "A3";
const MOTIF_NOTES = ["A3", "E4", "D4", "A4"];
const MOTIF_OFFSETS = [0, 0.6, 1.2, 1.8];

let soundOn = false;
let synth = null;
let motifSynth = null;
let lastT = 0;
let lastMotifKey = null;
let endMotifTimer = null;
let endMotifScheduled = false;

async function unlockAudio() {
if (soundOn) return;
try {
if (typeof Tone === "undefined") return;
await Tone.start();
if (!synth) {
synth = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: "sine" },
    envelope: { attack: 0.005, decay: 0.06, sustain: 0.07, release: 1.75 },
}).toDestination();
}
if (!motifSynth){
motifSynth = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: "sine" },
    envelope: { attack: 0.005, decay: 0.06, sustain: 0.07, release: 1.75 },
}).toDestination();
}
soundOn = true;
} catch (err) {
console.error(err);
}
}

// Unlock audio on the user's first tap so mobile browsers allow playback
window.addEventListener("pointerdown", () => {
  if (!soundOn) unlockAudio();
});

function blip(payload ={}) {
if (!soundOn || !synth) return;
const isMine = Boolean(socket.id && payload && payload.senderId === socket.id);
const note = isMine ? MY_NOTE : NOTE;
const t = Math.max(Tone.now(), lastT + 0.03);
lastT = t;
synth.triggerAttackRelease(note, "16n", t);
}
socket.on("blip", blip);

function playMotif() {
if (!soundOn || !motifSynth) return;
const now = Tone.now() + 0.02;
MOTIF_NOTES.forEach((n, idx) => {
motifSynth.triggerAttackRelease(n, "16n", now + MOTIF_OFFSETS[idx]);
});
}

function maybeTriggerRoundMotif(s) {
if (!s || s.phase !== "waiting") return;
const key = `waiting-${s.round}-${s.prompt}`;
if (key === lastMotifKey) return;
lastMotifKey = key;

if (s.prompt === "VOTE AGAIN." || s.prompt === "VOTE ONE LAST TIME.") {
playMotif();
}
}

const app = document.getElementById("app");
let state = null;
let myVote = null;
let amReady = false;
let answer = null;        // "yes" | "no" | null.
let finalBuilt = false;

socket.on("state", (s) => {
if (!state || s.round !== state.round || s.phase === "waiting") myVote = null;
if (s.phase !== "waiting") amReady = false;
if (s.phase !== "done") {
finalBuilt = false;
answer = null;
endMotifScheduled = false;
}
if (s.phase === "waiting" && s.round === 0) {
lastMotifKey = null; //reset on host reset
}
state = s;
maybeTriggerRoundMotif(s);
render();
});
socket.on("myVote", (id) => { myVote = id; render(); });
socket.on("myReady", (r) => { amReady = r; render(); });

function renderSquares(total, hasMine) {
const safeTotal = Math.max(0, total || 0);
const mineCount = hasMine && safeTotal > 0 ? 1 : 0;
const otherCount = safeTotal - mineCount;
return '<i class="sq"></i>'.repeat(otherCount) + '<i class="sq mine"></i>'.repeat(mineCount);
}

function render() {
if (!state) return;
const { phase, prompt, options, counts, readyCount, secondsLeft, winnerId } = state;
app.classList.toggle("final", phase === "done");

// holding page: prompt + "I'M READY" + one square per ready person
if (phase === "waiting") {
app.innerHTML = `
<p class="prompt">${prompt}</p>
<button class="btn ${amReady ? "on" : ""}" id="ready">I'M READY</button>
<div class="squares ready-squares">${renderSquares(readyCount, amReady)}</div>`;
document.getElementById("ready").addEventListener("click", () => socket.emit("ready"));
return;
}

// final page: scrolling credits + yes/no (built once so the animation never restarts)
if (phase === "done") {
if (!finalBuilt) buildFinal(state.lines);
return;
}

// voting + result screens
app.innerHTML = `
<div class="options">
${options.map((o) => `
    <button class="option ${o.id === winnerId ? "winner" : ""} ${o.id === myVote && phase === "voting" ? "mine" : ""}"
            data-id="${o.id}" ${phase !== "voting" ? "disabled" : ""}>
    <span>${o.label}</span>
    <span class="squares">${renderSquares(counts[o.id] || 0, o.id === myVote && phase === "voting")}</span>
    </button>`).join("")}
</div>
<div class="timer">${phase === "voting" ? secondsLeft : ""}</div>`;

app.querySelectorAll(".option").forEach((b) =>
b.addEventListener("click", () => {
const id = b.dataset.id;
myVote = id;
socket.emit("vote", id);
render();
})
);
}

// ---------- FINAL PAGE ----------
function playLocalNote(note = MY_NOTE) {
if (!soundOn || !synth) return;
const t = Math.max(Tone.now(), lastT + 0.03);
lastT = t;
synth.triggerAttackRelease(note, "16n", t);
}

function buildFinal(lines) {
finalBuilt = true;
app.innerHTML = `
<div class="credits" id="credits">
<div class="roll" id="roll">
    ${lines.map((l) => `<div class="cl">${l || "&nbsp;"}</div>`).join("")}
</div>
</div>
<div class="answers">
<button class="option answer" data-a="yes"><span>YES</span><span class="squares" id="sq-yes"></span></button>
<button class="option answer" data-a="no"><span>NO</span><span class="squares" id="sq-no"></span></button>
</div>
<p class="natura" id="natura" aria-hidden="true">NATURA MORTA</p>`;

app.querySelectorAll(".answer").forEach((b) =>
b.addEventListener("click", () => {
answer = b.dataset.a;
playLocalNote(END_NOTE);
showAnswer();
})
);

requestAnimationFrame(startRoll);
}

// Sets how far the text has to travel and how long that takes (speed = px per second)
const ROLL_SPEED = 45;
function startRoll() {
const credits = document.getElementById("credits");
const roll = document.getElementById("roll");
if (!credits || !roll) return;

const ch = credits.clientHeight;
const totalDistance = ch + roll.scrollHeight;
const durationSec = totalDistance / ROLL_SPEED;

roll.style.setProperty("--ch", ch + "px");
roll.style.animationDuration = durationSec + "s";

// Play the motif once right when the end credits begin scrolling
if (!endMotifScheduled) {
endMotifScheduled = true;
playMotif();
}
}

// Local only: shows a square in the chosen box, then fades in NATURA MORTA.
function showAnswer() {
["yes", "no"].forEach((k) => {
document.getElementById("sq-" + k).innerHTML = answer === k ? '<i class="sq mine"></i>' : "";
});
document.querySelectorAll(".answer").forEach((b) => {
const selected = b.dataset.a === answer;
b.classList.toggle("on", selected);
b.setAttribute("aria-pressed", String(b.dataset.a === answer));
});
const n = document.getElementById("natura");
const voted = answer !== null;
n.classList.toggle("show", voted);
n.setAttribute("aria-hidden", String(!voted));
}
