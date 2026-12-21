import { test, expect } from "@playwright/test";

test("microphone is allowed on this site only", async ({ request }) => {
  const res = await request.get("/");
  const policy = res.headers()["permissions-policy"] ?? "";
  // Voice sketches need the mic, but only for our own pages. Embedded frames still get nothing.
  expect(policy).toContain("microphone=(self)");
  expect(policy).not.toContain("microphone=()");
  // Opening the mic must not loosen the other locked-down features.
  expect(policy).toContain("geolocation=()");
});
