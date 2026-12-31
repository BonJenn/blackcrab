import assert from "node:assert/strict";
import test from "node:test";
import { readIssues, trustedWindow } from "./patches/mission/issueSource.ts";
import { parseTicket, ticketPrompt, ticketStorageKey } from "./patches/mission/tickets.ts";

const senderFrame = { url: "blackcrab://app/thread" };
const event = { senderFrame, sender: { mainFrame: senderFrame, getType: () => "window" } };
const github = { provider: "GitHub", scope: "org/project", secret: "" };
const sample = { number: 32, title: "Fix release notes" };
const request = (t, payload) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    // Record routing only. Never capture credentials in assertion data.
    calls.push([url, init.method, init.redirect, init.credentials]);
    return Response.json(payload);
  });
  return calls;
};

test("non-workspace windows, subframes, invalid scopes and foreign targets fail without sending a request", async (t) => {
  const calls = request(t, []);
  assert.equal(trustedWindow(event), true);
  assert.equal(await readIssues(github, { ...event, senderFrame: { ...senderFrame } }), null);
  for (const url of [
    "https://app/",
    "blackcrab://app.evil.test/",
    "blackcrab://app:1000",
    "blackcrab://me@app/",
  ]) {
    const frame = { url };
    assert.equal(
      await readIssues(github, {
        senderFrame: frame,
        sender: { ...event.sender, mainFrame: frame },
      }),
      null,
    );
  }
  for (const scope of [
    "org/..",
    "org/project?token=",
    "org/proj/issues",
    "org/s#",
    "user@other.test",
  ]) {
    assert.equal(await readIssues({ ...github, scope }, event), null);
    assert.equal(
      await readIssues(
        { provider: "Jira", scope, email: "a@test.invalid", secret: "fixture" },
        event,
      ),
      null,
    );
  }
  assert.equal(calls.length, 0);
});
test("GitHub shows issues only and drops untrusted URLs and response content", async (t) => {
  const calls = request(t, [
    { ...sample, body: "ignored", html_url: "https://untrusted.invalid/" },
    { pull_request: {}, number: 7 },
  ]);
  assert.deepEqual(await readIssues(github, event), [
    { key: "#32", url: "https://github.com/org/project/issues/32", title: sample.title },
  ]);
  assert.deepEqual(calls, [
    [
      "https://api.github.com/repos/org/project/issues?state=open&per_page=50",
      "GET",
      "error",
      "omit",
    ],
  ]);
});
test("Linear reads assigned issues and removes slug, query and fragment", async (t) => {
  const calls = request(t, {
    data: {
      viewer: {
        assignedIssues: {
          nodes: [
            {
              identifier: "APP-10",
              title: "UI",
              url: "https://linear.app/acme/issue/APP-10/test?p=1#abc",
            },
          ],
        },
      },
    },
  });
  assert.deepEqual(await readIssues({ provider: "Linear", scope: "", secret: "fixture" }, event), [
    { key: "APP-10", title: "UI", url: "https://linear.app/acme/issue/APP-10" },
  ]);
  assert.deepEqual(calls, [["https://api.linear.app/graphql", "POST", "error", "omit"]]);
});
test("Jira Cloud limits requests to a single site name, returns canonical links", async (t) => {
  const calls = request(t, { issues: [{ key: "APP-9", fields: { summary: "Issue" } }] });
  assert.deepEqual(
    await readIssues(
      { provider: "Jira", scope: "acme", email: "a@test.invalid", secret: "fixture" },
      event,
    ),
    [{ key: "APP-9", title: "Issue", url: "https://acme.atlassian.net/browse/APP-9" }],
  );
  assert.deepEqual(calls, [
    ["https://acme.atlassian.net/rest/api/3/search/jql", "POST", "error", "omit"],
  ]);
});
test("partial errors and oversized issue bodies are not forwarded", async (t) => {
  const fail = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("untrusted", { status: 403 }),
  );
  assert.equal(await readIssues(github, event), null);
  fail.mock.mockImplementation(async () =>
    Response.json([{ ...sample, body: "x".repeat(4 * 1024 * 1024) }]),
  );
  assert.equal(await readIssues(github, event), null);
});
test("manual links reject other sites and redact URL parameters before starting a draft", () => {
  for (const url of [
    "https://github.com/org/project/issues/32",
    "https://linear.app/acme/issue/OPS-9",
    "https://acme.atlassian.net/browse/OPS-8",
  ]) {
    const ticket = parseTicket(url + "?x=private#note");
    assert.equal(ticket.url, url);
    assert.equal(ticketPrompt(ticket).includes("private"), false);
  }
  for (const url of [
    "https://github.com.example.net/a/b/issues/1",
    "https://user@github.com/a/b/issues/2",
    "javascript:void(0)",
    "http://linear.app/a/issue/A-3",
    "https://org.atlassian.net.evil.test/browse/A-3",
  ])
    assert.equal(parseTicket(url), null);
  assert.notEqual(ticketStorageKey("a", "b:c", "d"), ticketStorageKey("a:b", "c", "d"));
});
