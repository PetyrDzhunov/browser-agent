const EXAMPLES = [
  "Which Node.js version is the current LTS?",
  "How tall is the Eiffel Tower, and when was it finished?",
  "When is the British Museum open on Fridays?",
];

const ENDINGS = {
  met: "Goal met",
  not_possible: "Not possible",
  not_confirmed: "Answer not confirmed",
  limit_reached: "Stopped at a limit",
  cancelled: "Stopped",
  error: "Something went wrong",
};

/** The longest pause in a replay. */
const MAX_PAUSE_MS = 1500;
const CURRENT_RUN = "run";

const page = {};
for (const element of document.querySelectorAll("[id]")) page[element.id] = element;

/** Ends what is on the page now: closes the connection or stops the replay. */
let leave = () => {};
let stop = () => {};

const say = (status, detail = "") => {
  page.status.textContent = status;
  page.detail.textContent = detail;
  page.detail.hidden = !detail;
};

const setBusy = (busy) => {
  const hadFocus = [page.goal, page.start, page.stop].includes(document.activeElement);
  document.body.classList.toggle("busy", busy);
  page.goal.disabled = busy;
  page.start.hidden = busy;
  page.stop.hidden = !busy;
  for (const button of [page.replay, ...page.examples.children]) button.disabled = busy;
  if (hadFocus) (busy ? page.stop : page.start).focus();
};

const clear = () => {
  leave();
  page.steps.replaceChildren();
  page.steps.hidden = true;
  page.result.hidden = true;
  page.screen.hidden = true;
  page.idle.removeAttribute("hidden");
  page.address.textContent = "The agent's browser";
};

const addStep = (text, className = "") => {
  const { steps } = page;
  const atEnd = steps.scrollHeight - steps.scrollTop - steps.clientHeight < 40;
  const item = document.createElement("li");
  item.textContent = text;
  item.className = className;
  steps.append(item);
  steps.hidden = false;
  if (atEnd) steps.scrollTop = steps.scrollHeight;
};

/** Only web addresses become links. Everything else stays text. */
const toLink = (source) => {
  const item = document.createElement("li");
  item.textContent = source;
  if (!/^https?:/.test(source) || !URL.canParse(source)) return item;
  const url = new URL(source);
  const link = document.createElement("a");
  link.href = url.href;
  link.textContent = url.host + (url.pathname === "/" ? "" : url.pathname);
  link.target = "_blank";
  link.rel = "noopener noreferrer nofollow";
  item.replaceChildren(link);
  return item;
};

const show = (event) => {
  switch (event.type) {
    case "note":
      return addStep(event.text, "note");
    case "search":
      return addStep(`Search for "${event.query}"`);
    case "action":
      return addStep(event.text, event.ok ? "" : "failed");
    case "check":
      return addStep(
        event.confirmed ? "The check confirms the answer" : `The check disagrees: ${event.reason}`,
      );
    case "screen":
      page.screen.src = `data:image/jpeg;base64,${event.jpeg}`;
      page.screen.alt = `The page the agent sees: ${event.url}`;
      page.screen.hidden = false;
      page.idle.setAttribute("hidden", "");
      page.address.textContent = event.url;
      return;
    case "ended": {
      const { status, answer, sources, steps, seconds, dollars } = event.outcome;
      say(ENDINGS[status] ?? status);
      page.result.classList.toggle("failed", status !== "met");
      page.answer.textContent = answer;
      page.sources.replaceChildren(...sources.map(toLink));
      page.numbers.textContent = `${steps} steps, ${seconds} seconds, $${dollars.toFixed(3)}`;
      page.result.hidden = false;
    }
  }
};

const finish = () => {
  leave();
  setBusy(false);
};

/** Only the run itself may do this: until it ends, a reload can find it again. */
const forget = () => sessionStorage.removeItem(CURRENT_RUN);

const watch = ({ id, goal }, resumed = false) => {
  page.goal.value = goal;
  setBusy(true);
  say("Working on it");
  const events = new EventSource(`/api/runs/${id}/events`);
  leave = () => events.close();
  stop = () => fetch(`/api/runs/${id}`, { method: "DELETE" });
  let seen = false;
  events.onopen = () => say("Working on it");
  events.onmessage = ({ data }) => {
    seen = true;
    const event = JSON.parse(data);
    show(event);
    if (event.type !== "ended") return;
    forget();
    finish();
  };
  events.onerror = () => {
    if (events.readyState !== EventSource.CLOSED) return say("Connecting again");
    // This also happens while the page reloads, so the run is only forgotten when it is really gone.
    if (resumed && !seen) {
      forget();
      finish();
      return say("Ready", "Pick an example or write your own goal.");
    }
    setBusy(false);
    say("Connection lost", "Reload the page to follow this run again.");
  };
};

const askToStop = async () => {
  say("Stopping");
  try {
    await stop();
  } catch {
    say("Working on it", "It could not be stopped. Please try again.");
  }
};

const start = async (goal) => {
  clear();
  setBusy(true);
  say("Starting the browser");
  let stopped = false;
  stop = () => {
    stopped = true;
  };
  try {
    const response = await fetch("/api/runs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ goal }),
    });
    const body = await response.json();
    if (!response.ok) {
      finish();
      return say("Not started", body.error);
    }
    const run = { id: body.id, goal };
    sessionStorage.setItem(CURRENT_RUN, JSON.stringify(run));
    watch(run);
    if (stopped) askToStop();
  } catch {
    finish();
    say("Not started", "The server could not be reached. Please try again in a minute.");
  }
};

const replay = ({ goal, recorded, events }) => {
  clear();
  page.goal.value = goal;
  setBusy(true);
  const label = `This is a recording of a real run from ${recorded}.`;
  say("Playing a recording", label);
  let timer;
  leave = () => clearTimeout(timer);
  stop = () => {
    finish();
    say("Recording stopped", label);
  };
  const next = (index) => {
    const entry = events[index];
    if (!entry) return;
    timer = setTimeout(
      () => {
        show(entry.event);
        if (entry.event.type !== "ended") return next(index + 1);
        finish();
        say(`Recording: ${page.status.textContent}`, label);
      },
      Math.min(entry.after, MAX_PAUSE_MS),
    );
  };
  next(0);
};

page.form.addEventListener("submit", (event) => {
  event.preventDefault();
  const goal = page.goal.value.trim();
  if (goal.length < 3) return say("Not started", "A goal has 3 to 500 characters.");
  start(goal);
});

page.stop.addEventListener("click", askToStop);

for (const example of EXAMPLES) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = example;
  button.addEventListener("click", () => {
    page.goal.value = example;
    page.start.focus();
  });
  page.examples.append(button);
}

const current = sessionStorage.getItem(CURRENT_RUN);
if (current) watch(JSON.parse(current), true);

// There is a button for the recording only when there is a recording.
fetch("/recording.json")
  .then((response) => (response.ok ? response.json() : undefined))
  .then((recording) => {
    if (!recording) return;
    page.replay.hidden = false;
    page.replay.addEventListener("click", () => replay(recording));
  })
  .catch(() => {});
