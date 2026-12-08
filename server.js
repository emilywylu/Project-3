const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static("public"));

// ---------- CONTENT (edit these) ----------
const VOTE_SECONDS = Number(process.env.VOTE_SECONDS) || 20;

const rounds = [
  {
    prompt: "VOTE ON A METHOD FOR THE PERFORMER TO MELT THE ICE.",
    options: [
      { id: "grater",      label: "SCRAPE WITH A GRATER" },
      { id: "screwdriver", label: "JAB WITH A SCREWDRIVER" },
      { id: "finger",      label: "RUB IT WITH YOUR FINGER" },
    ],
  },
  {
    prompt: "VOTE AGAIN TO MELT THE GLACIER.",
    options: [
      { id: "hotwater", label: "POUR HOT WATER" },
      { id: "lighter",  label: "HEAT IT WITH A LIGHTER" },
    ],
  },
  {
    prompt: "VOTE ONE LAST TIME TO MELT THE GLACIER.", // placeholder wording, change as you like
    options: [
      { id: "heatgun", label: "USE A HEAT GUN" },     // only one choice in the final round
    ],
  },
];

// The end-credits text on the final page. One entry per line; "" makes a blank line.
const FINAL_LINES = [
  "IF", "GIVEN", "THE", "OPPORTUNITY", "",
  "WOULD", "YOU", "WANT", "TO", "BE", "THE", "EARTH'S", "FINAL", "WITNESS", "",
  "TO", "WATCH", "THE", "WORLD'S", "LAST", "PIECE", "OF", "ICE", "",
  "DISAPPEAR?",
];

// ---------- STATE ----------
// phase: "waiting" -> "voting" -> "result" -> (next round) "waiting" ... -> "done"
let state = { phase: "waiting", round: 0, secondsLeft: 0, winnerId: null };
const choices = new Map();   // socket.id -> optionId
const ready = new Set();     // socket.ids that tapped "I'M READY"
const lastVoted = {};        // optionId -> sequence number of the most recent vote cast for it
let voteSeq = 0;
let timer = null;

function counts() {
  const c = {};
  const round = rounds[state.round];
  if (round) round.options.forEach((o) => (c[o.id] = 0));
  for (const id of choices.values()) if (id in c) c[id]++;
  return c;
}

function publicState() {
  const round = rounds[state.round] || { prompt: "", options: [] };
  return {
    phase: state.phase,
    round: state.round,
    prompt: round.prompt,
    options: round.options,
    counts: counts(),
    readyCount: ready.size,
    secondsLeft: state.secondsLeft,
    winnerId: state.winnerId,
    lines: state.phase === "done" ? FINAL_LINES : [],
  };
}

const broadcast = () => io.emit("state", publicState());

// ---------- GAME FLOW ----------
function startVoting() {
  if (state.phase !== "waiting" || !rounds[state.round]) return;
  choices.clear();
  ready.clear();
  Object.keys(lastVoted).forEach((k) => delete lastVoted[k]);
  voteSeq = 0;
  state.phase = "voting";
  state.secondsLeft = VOTE_SECONDS;
  state.winnerId = null;
  broadcast();

  timer = setInterval(() => {
    state.secondsLeft--;
    if (state.secondsLeft <= 0) endVoting();
    else broadcast();
  }, 1000);
}

function endVoting() {
  clearInterval(timer);
  state.secondsLeft = 0;
  const c = counts();
  const max = Math.max(...Object.values(c));
  const tied = Object.keys(c).filter((id) => c[id] === max);

  if (tied.length === 1) {
    state.winnerId = tied[0];
  } else if (max === 0) {
    // nobody voted: random pick
    state.winnerId = tied[Math.floor(Math.random() * tied.length)];
  } else {
    // tie: the tied option that was voted for most recently wins
    state.winnerId = tied.reduce((a, b) => ((lastVoted[b] || 0) > (lastVoted[a] || 0) ? b : a));
  }

  state.phase = "result";
  broadcast();
  console.log(`Round ${state.round + 1} winner: ${state.winnerId}`, c);
}

function nextRound() {
  if (state.phase !== "result") return;
  choices.clear();
  ready.clear();
  state.round++;
  state.winnerId = null;
  state.phase = rounds[state.round] ? "waiting" : "done";
  broadcast();
}

function reset() {
  clearInterval(timer);
  choices.clear();
  ready.clear();
  state = { phase: "waiting", round: 0, secondsLeft: 0, winnerId: null };
  broadcast();
}

// ---------- SOCKETS ----------
io.on("connection", (socket) => {
  socket.emit("state", publicState());

  // tap "I'M READY" on the holding page (tap again to undo)
  socket.on("ready", () => {
    if (state.phase !== "waiting") return;
    if (ready.has(socket.id)) ready.delete(socket.id);
    else ready.add(socket.id);
    socket.emit("myReady", ready.has(socket.id));
    if (ready.has(socket.id)) io.emit("blip", { type: "ready" }); // sound only when tapping ready, not when undoing
    broadcast();
  });

  // one vote per phone; tapping a different option switches the vote
  socket.on("vote", (optionId) => {
    if (state.phase !== "voting") return;
    const valid = rounds[state.round].options.some((o) => o.id === optionId);
    if (!valid) return;
    if (choices.get(socket.id) === optionId) return; // same option, nothing changes
    choices.set(socket.id, optionId);
    lastVoted[optionId] = ++voteSeq;
    socket.emit("myVote", optionId);
    io.emit("blip", { type: "vote", optionId }); // fires for new votes and for switched votes
    broadcast();
  });

  socket.on("host:start", startVoting);
  socket.on("host:next", nextRound);
  socket.on("host:reset", reset);

  socket.on("disconnect", () => {
    const hadVote = choices.delete(socket.id);
    const wasReady = ready.delete(socket.id);
    if ((hadVote && state.phase === "voting") || (wasReady && state.phase === "waiting")) broadcast();
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Running on http://localhost:${3000}`));