// Adapted from the reference acceptance self-check at 00c578c1.
const test = require("node:test"),
  assert = require("node:assert/strict");
const v = require("./vectors.json");
const {
  spliceGuides,
  editRange,
} = require("../../ui/port/canvas-video-timeline");
for (const c of v.cases)
  test(c.id, () => {
    const guides =
      c.reference === "video"
        ? []
        : spliceGuides(c.direction, c.a, c.b, v.source.frames, c.insert).map(
            ([, i, role]) => [i, role],
          );
    assert.deepEqual(guides, c.guides);
  });
for (const c of v.variableRate.ranges)
  test(JSON.stringify(c), () => {
    const r = editRange(v.variableRate.index, c.a, c.b, c.limits, c.moving);
    assert.deepEqual(r.valid ? [r.start, r.end] : null, c.expected);
  });
