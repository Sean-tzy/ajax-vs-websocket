"use strict";
const $ = (id) => document.getElementById(id);
let intervalSeconds = 5,
  timer = null,
  ws = null;
let pollRequests = 0,
  pollUpdates = 0,
  wsUpdates = 0,
  wsConnections = 0;
let pollVersion = -1,
  wsVersion = -1,
  nextPollAt = 0,
  polling = false;
const flashTimers = new Map();
const timeNow = () => new Date().toLocaleTimeString([], { hour12: false });
function log(which, message) {
  const root = $(which + "Events");
  const item = document.createElement("li");
  const time = document.createElement("time");
  const copy = document.createElement("span");
  time.textContent = timeNow();
  time.dateTime = new Date().toISOString();
  copy.textContent = message;
  item.append(time, copy);
  root.prepend(item);
  while (root.children.length > 12) root.lastElementChild.remove();
}
function flash(id) {
  const el = $(id),
    className = id === "wsTunnel" ? "pulse" : "flash";
  clearTimeout(flashTimers.get(id));
  el.classList.remove(className);
  void el.offsetWidth;
  el.classList.add(className);
  flashTimers.set(
    id,
    setTimeout(() => el.classList.remove(className), 750),
  );
}
function updateMessage(which, data, measure = true) {
  const target = $(which + "Message");
  target.querySelector("strong").textContent = data.message;
  target.classList.remove("new");
  void target.offsetWidth;
  target.classList.add("new");
  if (measure) {
    const delay = Math.max(0, Date.now() - data.timestamp);
    $(which + "Delay").textContent =
      delay < 1000 ? `${delay}ms` : `${(delay / 1000).toFixed(1)}s`;
  }
}
async function poll() {
  if (polling) return;
  polling = true;
  const started = performance.now();
  $("pollCount").textContent = ++pollRequests;
  $("pollState").textContent = "Checking now";
  $("pollHeadline").textContent = "Browser asks: Any news?";
  $("pollExplanation").textContent =
    "A request travels to the server to check the announcement board.";
  flash("pollRequest");
  log("poll", `Asking the server (request #${pollRequests})`);
  try {
    const res = await fetch("/api/update", {
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    // Separate the two visual paths without delaying the actual receipt or its timing.
    setTimeout(
      () => flash("pollResponse"),
      Math.max(0, 380 - (performance.now() - started)),
    );
    $("pollState").textContent = "Checking repeatedly";
    if (data.version > pollVersion) {
      if (pollVersion !== -1 || data.version > 0) {
        const initial = pollVersion === -1;
        if (!initial) $("pollNewCount").textContent = ++pollUpdates;
        updateMessage("poll", data, !initial);
        log(
          "poll",
          `${initial ? "Loaded latest message" : "Received update"} #${data.version}: ${data.message}`,
        );
        $("pollHeadline").textContent = initial
          ? "The latest announcement is loaded."
          : "New announcement found!";
        $("pollExplanation").textContent =
          "The browser received the news when it asked, on a scheduled check.";
      } else {
        log("poll", "Server replied: no announcement yet");
        $("pollHeadline").textContent = "No news. Check again soon.";
        $("pollExplanation").textContent =
          "The browser waits, then asks again. Every check is a new request.";
      }
      pollVersion = data.version;
    } else {
      log("poll", "Server replied: nothing new");
      $("pollHeadline").textContent = "No news. Check again soon.";
      $("pollExplanation").textContent =
        "Nothing changed, but a request and a response still made the trip.";
    }
  } catch (err) {
    $("pollState").textContent = "Retrying soon";
    $("pollHeadline").textContent = "The server is out of reach.";
    $("pollExplanation").textContent =
      "The browser will try again at the next scheduled check.";
    log("poll", `Request failed: ${err.message}`);
  } finally {
    polling = false;
  }
}
function resetTimer() {
  clearInterval(timer);
  nextPollAt = Date.now() + intervalSeconds * 1000;
  timer = setInterval(() => {
    nextPollAt = Date.now() + intervalSeconds * 1000;
    poll();
  }, intervalSeconds * 1000);
  const label = `${intervalSeconds} second${intervalSeconds === 1 ? "" : "s"}`;
  $("intervalLabel").textContent = label;
  $("interval").setAttribute("aria-valuetext", label);
  $("pollExplanation").textContent =
    `The browser checks every ${label}, even if nothing changes.`;
  log("poll", `Checking every ${label}`);
  updateCountdown();
}
function updateCountdown() {
  const remaining = Math.max(0, nextPollAt - Date.now());
  $("pollCountdown").textContent = `${(remaining / 1000).toFixed(1)}s`;
  $("pollProgress").style.width =
    `${Math.min(100, 100 * (1 - remaining / (intervalSeconds * 1000)))}%`;
}
function connectionState(connected) {
  document
    .querySelector(".sockets")
    .classList.toggle("disconnected", !connected);
  $("wsState").textContent = connected ? "Connected" : "Reconnecting";
  $("connectionLabel").textContent = connected
    ? "CONNECTION OPEN"
    : "RECONNECTING";
  $("connectionFooter").textContent = connected
    ? "Ready when the next announcement happens"
    : "Waiting to reopen the connection";
}
function connectWs() {
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  ws = new WebSocket(`${scheme}//${location.host}/ws`);
  ws.addEventListener("open", () => {
    $("wsConnects").textContent = ++wsConnections;
    connectionState(true);
    $("wsHeadline").textContent = "The line is open. No need to ask.";
    $("wsExplanation").textContent =
      "The server can share news at any moment through this connection.";
    log("ws", "Opened a persistent WebSocket connection");
  });
  ws.addEventListener("message", (event) => {
    let data;
    try {
      data = JSON.parse(event.data);
    } catch {
      return;
    }
    if (data.type === "hello") {
      wsVersion = data.version;
      if (data.version > 0) updateMessage("ws", data, false);
      log("ws", "Server says hello. Ready for new announcements.");
    } else if (data.type === "update" && data.version > wsVersion) {
      wsVersion = data.version;
      $("wsCount").textContent = ++wsUpdates;
      updateMessage("ws", data);
      flash("wsTunnel");
      $("wsHeadline").textContent = "News delivered. No asking required.";
      $("wsExplanation").textContent =
        "The server pushed the announcement through the already-open line.";
      log("ws", `Server pushed update #${data.version}: ${data.message}`);
    }
  });
  ws.addEventListener("close", () => {
    connectionState(false);
    $("wsHeadline").textContent = "The line closed. Reconnecting…";
    $("wsExplanation").textContent =
      "New messages can arrive again when the connection is restored.";
    log("ws", "Connection closed; trying again shortly");
    setTimeout(connectWs, 1800);
  });
  ws.addEventListener("error", () =>
    log("ws", "Connection error. Check that the server is running."),
  );
}
$("interval").addEventListener("input", (event) => {
  intervalSeconds = Number(event.target.value);
  resetTimer();
});
$("announcement").addEventListener("input", () => {
  $("charCount").textContent = `${$("announcement").value.length} / 160`;
  $("announcement").setCustomValidity("");
});
$("announceForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = $("announcement").value.trim();
  if (!message) {
    $("announcement").setCustomValidity("Add an announcement before sending.");
    $("announcement").reportValidity();
    return;
  }
  const button = $("announceButton");
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  $("sendStatus").dataset.state = "sending";
  $("sendStatus").textContent = "Sending your announcement…";
  try {
    const res = await fetch("/api/announce", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message }),
      signal: AbortSignal.timeout(10000),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Server error");
    $("sendStatus").dataset.state = "success";
    $("sendStatus").textContent =
      `Announcement #${data.version} sent. Watch both browsers.`;
    if (pollVersion < data.version) {
      $("pollHeadline").textContent =
        "There’s news. This browser hasn’t asked yet.";
      $("pollExplanation").textContent =
        "Watch the countdown: the next check will pick up the latest announcement.";
    }
    log("poll", "Teacher posted news. Waiting for the next check.");
    log("ws", "Teacher posted news. The server broadcasts it now.");
  } catch (err) {
    $("sendStatus").dataset.state = "error";
    $("sendStatus").textContent =
      `Could not send: ${err.message}. Please try again.`;
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
});
$("resetCounters").addEventListener("click", () => {
  pollRequests = pollUpdates = wsUpdates = wsConnections = 0;
  for (const id of ["pollCount", "pollNewCount", "wsCount", "wsConnects"])
    $(id).textContent = "0";
  $("pollDelay").textContent = $("wsDelay").textContent = "—";
  $("pollEvents").replaceChildren();
  $("wsEvents").replaceChildren();
  log("poll", "Counters reset. The experiment continues.");
  log("ws", "Counters reset. Existing connection stays open.");
  $("sendStatus").dataset.state = "success";
  $("sendStatus").textContent =
    "Counters reset. Send another announcement to compare.";
});
log("poll", "Experiment started");
connectWs();
poll();
resetTimer();
setInterval(updateCountdown, 100);
