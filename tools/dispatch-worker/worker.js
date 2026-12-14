// External trigger for both trading bots.  GitHub's own `schedule` delivers runs hours late, so a
// Cloudflare Cron Trigger calls workflow_dispatch at fixed London times instead.
//
// No inputs are ever sent: `force` and `dry_run` stay unset, so every job applies its own
// market-hours and once-a-day gates exactly as before.  resume.yml is never dispatched.
//
// Secrets: GH_TOKEN (Actions read/write on the two repos), TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID.

const MOMENTUM = "unrxge/momentum-strategy";
const LEVERAGED = "unrxge/leveraged-trend";
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];

// London time -> [repo, workflow].  One dispatch per time: the workflows of a repo share a
// concurrency group, where a newly queued run cancels one already waiting.
// The later times are retries; the job does nothing if it has already acted.
export const SLOTS = {
  "08:10": [MOMENTUM, "heartbeat.yml"],
  "08:15": [LEVERAGED, "daily.yml"],
  "08:20": [MOMENTUM, "rebalance.yml"],
  "10:30": [MOMENTUM, "weekly_status.yml", "Mon"],
  "10:45": [LEVERAGED, "daily.yml"],
  "11:20": [MOMENTUM, "rebalance.yml"],
  "11:45": [LEVERAGED, "weekly.yml", "Mon"],
  "12:10": [MOMENTUM, "heartbeat.yml"],
  "13:45": [LEVERAGED, "daily.yml"],
  "14:20": [MOMENTUM, "rebalance.yml"],
  "15:40": [MOMENTUM, "heartbeat.yml"],
};

export function due(when) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(when).map((p) => [p.type, p.value]));
  const slot = SLOTS[`${parts.hour}:${parts.minute}`];
  if (!slot || !WEEKDAYS.includes(parts.weekday)) return null;
  const [repo, workflow, onlyOn] = slot;
  return onlyOn && onlyOn !== parts.weekday ? null : { repo, workflow };
}

export async function dispatch({ repo, workflow }, env, wait = 20000) {
  let problem;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.GH_TOKEN}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "bot-trigger",
        },
        body: JSON.stringify({ ref: "main" }),
      });
      if (res.ok) return;
      problem = `HTTP ${res.status} ${(await res.text()).slice(0, 200)}`;
      if (res.status < 500 && res.status !== 429) break;     // a bad token will not fix itself
    } catch (err) {
      problem = String(err);
    }
    if (attempt < 3) await new Promise((r) => setTimeout(r, wait));
  }
  await alert(env, `⚠️ Could not start ${repo.split("/")[1]} ${workflow}: ${problem}`);
  throw new Error(problem);
}

async function alert(env, text) {
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text }),
  });
  if (!res.ok) console.error(`telegram alert failed: HTTP ${res.status}`);
}

export default {
  async scheduled(event, env) {
    const job = due(new Date(event.scheduledTime));     // the intended time, even if delivery slips
    if (job) await dispatch(job, env);
  },
};
