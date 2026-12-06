"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const M = require("../../ui/port/image-layer-document");
const P = require("../../ui/port/reference-preparation");
const mark = (type, number, instruction) => ({
  id: `${type}-${number}`,
  kind: "annotation",
  visible: true,
  opacity: 1,
  width: 800,
  height: 600,
  transform: [1, 0, 0, 1, 0, 0],
  annotation: {
    type,
    markerNumber: number,
    instruction,
    color: "#ff0000",
    opacity: 1,
    size: 4,
    anchor: { x: 80, y: 60 },
    badgePercent: 10,
    ...(type === "rect"
      ? { geometry: { x: 80, y: 60, width: 200, height: 100 } }
      : {}),
  },
});
test("annotation numbering reserves current and historical marks, reuses gaps, and remains image-local", () => {
  const doc = { layers: [mark("brush", 1, "paint"), mark("rect", 3, "frame")] };
  assert.equal(M.nextMarkerNumber(doc), 2);
  assert.equal(M.nextMarkerNumber(doc, [2, 4]), 5);
  const before = structuredClone(doc);
  doc.layers.push(mark("number", 2, "point"));
  assert.equal(M.nextMarkerNumber(doc), 4);
  assert.equal(M.nextMarkerNumber(before), 2);
  assert.equal(M.nextMarkerNumber({ layers: [] }), 1);
});
test("shared prompt compilation preserves stable region numbers and omits empty instructions", () => {
  const document = {
    width: 800,
    height: 600,
    layers: [
      mark("brush", 1, "改成木材"),
      mark("rect", 3, "替换成灯具"),
      mark("number", 4, ""),
    ],
  };
  const prompt = P.freeze(
    [{ type: "text", text: "保持光照" }],
    [{ imageItemId: "single", referencePreparation: { document } }],
  ).compiledPrompt;
  assert.match(prompt, /编号①.*改成木材/);
  assert.match(prompt, /编号③.*替换成灯具/);
  assert.doesNotMatch(prompt, /序号4.*：/);
  assert.match(prompt, /框选指框内区域/);
  assert.match(prompt, /输出不保留工具标记/);
  const many = P.freeze(
    [{ type: "text", text: "保持光照" }],
    [
      { imageItemId: "single", referencePreparation: { document } },
      { imageItemId: "other" },
    ],
  ).compiledPrompt;
  assert.equal(
    many.replaceAll("图3", "图2"),
    prompt,
    "adding an unmarked input changes only the derived annotation image number",
  );
});
test("both annotation shells share the profile while the full mask editor keeps its own behavior", () => {
  assert.equal(M.usesAnnotationTools({ referenceMode: true }), true);
  assert.equal(M.usesAnnotationTools({ toolProfile: "smart-edit" }), true);
  assert.equal(M.usesAnnotationTools({ toolProfile: "manual-edit" }), true);
  assert.equal(M.usesAnnotationTools({}), false);
});
test("cached crop badge layout keeps visible unnumbered text annotations", () => {
  const text = {
    ...mark("text", 1, ""),
    width: 120,
    height: 40,
    transform: [1, 0, 0, 1, 160, 120],
  };
  delete text.annotation.markerNumber;
  const crop = { x: 100, y: 100, width: 400, height: 300 };
  const doc = {
    width: 800,
    height: 600,
    layers: [text],
    referenceCrop: crop,
    referenceMarkerLayout: { crop: { ...crop }, markers: [] },
  };
  assert.deepEqual(P.visibleMarks(doc), [text]);
  text.transform = [1, 0, 0, 1, 650, 500];
  assert.deepEqual(P.visibleMarks(doc), []);
});
