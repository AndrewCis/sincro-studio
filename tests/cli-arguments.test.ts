import assert from "node:assert/strict";
import test from "node:test";

// Regression coverage is exercised through the exported parser without spawning pnpm.
import { parseArguments } from "../apps/cli/src/index.js";

test("ignora el separador -- que pnpm conserva en Windows", () => {
  const path = "F:\\Video con espacios.mp4";
  const parsed = parseArguments(["inspect", "--", path]);
  assert.deepEqual(parsed.positionals, [path]);
});
