import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import test from "node:test";
import { LocalAccessDenied, requestPairing } from "../work/test-build/connector-pairing.mjs";

function attempt(state = "prompt", retry = () => Promise.resolve(new Response())) {
  const permission = Object.assign(new EventTarget(), { state });
  const controller = new AbortController();
  const first = Promise.withResolvers();
  const waiting = Promise.withResolvers();
  const events = [];
  const result = requestPairing(
    () => {
      events.push("send");
      return events.length === 1 ? first.promise : retry();
    },
    state === "unsupported" ? undefined : permission,
    controller.signal,
    () => {
      events.push("wait");
      waiting.resolve();
    },
    () => events.push("retry"),
  );
  function decide(value) {
    permission.state = value;
    permission.dispatchEvent(new Event("change"));
  }
  function check(...expected) {
    assert.deepEqual(events, expected);
    assert.equal(getEventListeners(permission, "change").length, 0);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  }
  return { result, controller, first, waiting: waiting.promise, decide, check };
}

test("a late grant retries a timed-out pairing once and removes both listeners", async () => {
  const pending = attempt();
  pending.first.reject(new DOMException("Timed out", "TimeoutError"));
  await pending.waiting;
  pending.decide("prompt");
  pending.decide("granted");
  pending.decide("granted");
  assert.ok((await pending.result).ok);
  pending.check("send", "wait", "retry", "send");
});

test("grant during a successful pairing does not create a second ticket", async () => {
  const pending = attempt();
  pending.decide("granted");
  const response = new Response();
  pending.first.resolve(response);
  assert.equal(await pending.result, response);
  pending.check("send");
});

test("grant racing a transport error allows just one retry even if that fails", async () => {
  const failure = new TypeError("Connector unavailable");
  const pending = attempt("prompt", () => Promise.reject(failure));
  pending.first.reject(new TypeError("Failed to fetch"));
  pending.decide("granted");
  await assert.rejects(pending.result, failure);
  pending.check("send", "retry", "send");
});

test("a blocked site cannot start pairing or resume after a denial", async () => {
  const blocked = attempt("denied");
  await assert.rejects(blocked.result, LocalAccessDenied);
  blocked.check();
  const pending = attempt();
  pending.first.reject(new TypeError("Failed to fetch"));
  await pending.waiting;
  pending.decide("denied");
  await assert.rejects(pending.result, LocalAccessDenied);
  pending.decide("granted");
  pending.check("send", "wait");
});

test("cancelling while waiting or just after Allow prevents a late retry", async () => {
  for (const granted of [false, true]) {
    const pending = attempt();
    pending.first.reject(new TypeError("Failed to fetch"));
    await pending.waiting;
    if (granted) pending.decide("granted");
    pending.controller.abort();
    await assert.rejects(pending.result, { name: "AbortError" });
    pending.decide("granted");
    pending.check("send", "wait");
  }
});

test("HTTP errors and unrelated exceptions never trigger another request", async () => {
  const rejected = attempt();
  const response = new Response(null, { status: 403 });
  rejected.first.resolve(response);
  assert.equal(await rejected.result, response);
  rejected.check("send");
  const pending = attempt();
  const error = new Error("Invalid request");
  pending.first.reject(error);
  await assert.rejects(pending.result, error);
  pending.check("send");
});

test("existing grants and unsupported permission queries use a single request", async () => {
  for (const state of ["granted", "unsupported"]) {
    const pending = attempt(state);
    const failure = new TypeError("Failed to fetch");
    pending.first.reject(failure);
    await assert.rejects(pending.result, failure);
    pending.check("send");
  }
});
