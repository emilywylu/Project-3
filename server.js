const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
 
const app = express();
const server = http.createServer(app);
const io = new Server(server);
 
app.use(express.static("public"));
 
// ---------- CONTENT (edit these) ----------
const VOTE_SECONDS = 10;
 
const rounds = [
  {
    prompt: "VOTE ON A METHOD FOR THE PERFORMER TO MELT THE ICE.",
    options: [
      { id: "knife", label: "SCRAPE WITH A KNIFE" },
      { id: "water", label: "POUR BOILING WATER" },
      { id: "salt",  label: "PUT SALT ON IT" },
    ],
  },
  {
    prompt: "VOTE AGAIN TO MELT THE GLACIER.",
    options: [
      { id: "heatgun", label: "USE A HEAT GUN" },
      { id: "fan",     label: "BLOW A FAN ON IT" },
    ],
  },
];
 
// ---------- STATE ----------
// phase: "waiting" -> "voting" -> "result" -> (next round) "waiting" ... -> "done"
let state = { phase: "waiting", round: 0, secondsLeft: 0, winnerId: null };
const choices = new Map(); // socket.id -> optionId
let timer = null;
 
function counts() {
  const c = {};
  const round = rounds[state.round];
  if (round) round.options.forEach((o) => (c[o.id] = 0));
  for (const id of choices.values()) if (id in c) c[id]++;
  return c;
}
 
function publicState() {
  const round = rounds[state.round] || { prompt: "THE ICE HAS MELTED.", options: [] };
  return {
    phase: state.phase,
    round: state.round,
    prompt: round.prompt,
    options: round.options,
    counts: counts(),
    secondsLeft: state.secondsLeft,
    winnerId: state.winnerId,
  };
}
 
const broadcast = () => io.emit("state", publicState());
 
// ---------- GAME FLOW ----------
function startVoting() {
  if (state.phase !== "waiting" || !rounds[state.round]) return;
  choices.clear();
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
  const top = Object.keys(c).filter((id) => c[id] === max); // ties (or zero votes) -> random pick
  state.winnerId = top[Math.floor(Math.random() * top.length)];
  state.phase = "result";
  broadcast();
  onWinner(rounds[state.round], state.winnerId);
}
 
function nextRound() {
  if (state.phase !== "result") return;
  choices.clear();
  state.round++;
  state.winnerId = null;
  state.phase = rounds[state.round] ? "waiting" : "done";
  broadcast();
}
 
function reset() {
  clearInterval(timer);
  choices.clear();
  state = { phase: "waiting", round: 0, secondsLeft: 0, winnerId: null };
  broadcast();
}
 
// Hook for later: send the winning method to Arduino (serialport) / trigger Tone.js sounds on the stage page
function onWinner(round, winnerId) {
  console.log(`Round winner: ${winnerId}`);
  io.emit("winner", { winnerId }); // e.g. a stage page could listen for this to play a sound
}
 
// ---------- SOCKETS ----------
io.on("connection", (socket) => {
  socket.emit("state", publicState());
 
  socket.on("vote", (optionId) => {
    if (state.phase !== "voting") return;
    const valid = rounds[state.round].options.some((o) => o.id === optionId);
    if (!valid) return;
    choices.set(socket.id, optionId); // one vote per phone; tapping another option changes it
    socket.emit("myVote", optionId);
    broadcast();
  });
 
  socket.on("host:start", startVoting);
  socket.on("host:next", nextRound);
  socket.on("host:reset", reset);
 
  socket.on("disconnect", () => {
    if (choices.delete(socket.id) && state.phase === "voting") broadcast();
  });
});
 
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Running on http://localhost:${PORT}`));
 