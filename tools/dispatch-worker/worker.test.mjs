// node --test
import test from "node:test";
import assert from "node:assert/strict";
import worker, { SLOTS, due, dispatch } from "./worker.js";

// Every cron firing in a week of GMT and a week of BST.
function firings(monday) {
  const out = [];
  for (let day = 0; day < 7; day++)
    for (let h = 7; h <= 15; h++)
      for (let m = 0; m < 60; m += 5) out.push(new Date(Date.parse(monday) + ((day * 24 + h) * 60 + m) * 60000));
  return out;
}

for (const [season, monday] of [["GMT", "2026-12-14T00:00:00Z"], ["BST", "2027-06-14T00:00:00Z"]]) {
  test(`${season}: every slot fires once per weekday, never at the weekend`, () => {
    const jobs = firings(monday).map((t) => [t, due(t)]).filter(([, j]) => j);
    const mondayOnly = Object.values(SLOTS).filter((s) => s[2] === "Mon").length;
    assert.equal(jobs.length, (Object.keys(SLOTS).length - mondayOnly) * 5 + mondayOnly);
    assert.ok(jobs.every(([t]) => ![0, 6].includes(t.getUTCDay())));
  });
}

test("leveraged daily slots sit inside the bot's 08:05-15:45 window", () => {
  for (const [time, [, workflow]] of Object.entries(SLOTS))
    if (workflow === "daily.yml") assert.ok(time >= "08:05" && time <= "15:45", time);
});

test("dispatch sends the ref only, so force and dry_run stay unset", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => { calls.push([url, init]); return new Response(null, { status: 204 }); });
  await dispatch({ repo: "o/r", workflow: "daily.yml" }, { GH_TOKEN: "x" });
  assert.equal(calls.length, 1);
  assert.deepEqual(JSON.parse(calls[0][1].body), { ref: "main" });
});

test("a refused dispatch alerts on Telegram and fails", async (t) => {
  const urls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    urls.push(url);
    return url.includes("telegram") ? new Response("{}") : new Response("Bad credentials", { status: 401 });
  });
  await assert.rejects(dispatch({ repo: "o/r", workflow: "daily.yml" }, {}, 0), /401/);
  assert.equal(urls.length, 2);
});

test("nothing is called between slots", async (t) => {
  const f = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));
  await worker.scheduled({ scheduledTime: Date.parse("2026-12-14T08:00:00Z") }, {});
  assert.equal(f.mock.callCount(), 0);
});
