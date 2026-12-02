import assert from "node:assert/strict";
import { test } from "node:test";
import { initialDraft } from "../src/data.ts";
import { defaults } from "../src/settings.ts";
import {
  maxSnapshots,
  packProject,
  parseProject,
  project,
  recoverProject,
  snapshot,
  unpackProject,
} from "../src/project.ts";

test("gzip round trip preserves bilingual drafts, all checkpoints, and writing preferences", async () => {
  const checkpoints = Array.from({ length: maxSnapshots }, (_, i) =>
    snapshot({ ...initialDraft, en: "測定 " + i }, "測定結果 " + i),
  );
  const value = project(
    { ...initialDraft, dirty: ["en"] },
    { ...defaults, dialect: "UK", complexity: 4, instructions: "Use SI units." },
    checkpoints,
  );
  const file = await packProject(value);
  assert.equal(file.type, "application/gzip");
  assert.deepEqual([...new Uint8Array(await file.slice(0, 2).arrayBuffer())], [31, 139]);
  assert.deepEqual(await unpackProject(file), value);
});
test("rejects broken gzip, unsupported versions, malformed snapshots and style values", async () => {
  const p = project(initialDraft, defaults, []);
  await assert.rejects(unpackProject(new Blob(["incorrect"])));
  for (const bad of [
    { version: 99 },
    { draft: { ja: "unpaired" } },
    { snapshots: [{}] },
    { settings: { ...defaults, complexity: 9 } },
  ]) {
    await assert.rejects(unpackProject(await packProject({ ...p, ...bad })));
  }
});
test("a stored project with one bad field keeps its manuscript and valid checkpoints", () => {
  const draft = { ...initialDraft, ja: "保存済みの原稿", dirty: ["ja"] };
  const kept = snapshot(draft, "手動保存");
  const stored = project(draft, { ...defaults, model: "my model" }, [kept, kept, { id: "x" }]);
  assert.throws(() => parseProject(stored));
  assert.deepEqual(recoverProject(stored), project(draft, defaults, [kept]));
  assert.deepEqual(recoverProject(null), project(initialDraft, defaults, []));
});
