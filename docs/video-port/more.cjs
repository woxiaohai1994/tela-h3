const assert = require("node:assert/strict");
module.exports = async (p) => {
  p.setDefaultTimeout(4000);
  const click = (s) => p.locator(s).first().click(),
    tab = (d) => click("button[data-direction=" + d + "]"),
    wait = (n = 350) => p.waitForTimeout(n);
  const state = () =>
    p.evaluate(() => ({
      plan: getEdit().plan,
      frame: getEdit().frame,
      marks: getEdit().marks.size,
      err: document.querySelector("#continuationError").textContent,
      model: getEdit().model.key,
      cuts: getEdit().draft.timeline.cuts,
      text: getEdit().opt.text,
      refs: getEdit().opt.refs,
    }));
  const move = (side, n) =>
    p.evaluate(
      ([side, n]) => {
        const e = document.querySelector("[data-side=" + side + "] input");
        e.value = n;
        e.dispatchEvent(new Event("input"));
      },
      [side, n],
    );
  await p.emulateMedia({ reducedMotion: "reduce" });
  await p.setViewportSize({ width: 1030, height: 720 });
  await tab("before");
  await p.evaluate(() => {
    getEdit().limits.ref2va = { min: 2, max: 5 };
  });
  await click("[data-ref=video]");
  await wait();
  assert.equal((await state()).plan.end, 2000000);
  await move("right", 25);
  assert.equal((await state()).plan.end, 2000000);
  await p.evaluate(() => {
    getEdit().limits.ref2va = { min: 3 };
  });
  await click("#editSummary");
  await p.selectOption("#editSeconds", "6");
  assert.equal((await state()).plan.end, 3000000);
  await p.evaluate(() => {
    getEdit().limits.ref2va = { min: 9 };
  });
  await p.selectOption("#editSeconds", "5");
  assert(await p.isDisabled("#sendEdit"));
  await p.keyboard.press("Escape");
  await click("[data-ref=image]");
  assert.equal((await state()).plan.end, 0);
  await p.evaluate(() => (getEdit().limits.ref2va = {}));
  console.log("limits ok");
  await tab("replace");
  await p.evaluate(() => getEdit().timeline.seek(2000000));
  await click("#splitClip");
  assert.deepEqual((await state()).cuts, [0, 50, 200]);
  await p.fill("#continuationPrompt", "right");
  await p.locator("#continuationPrompt").press("End");
  await p.keyboard.type(" s");
  assert.deepEqual((await state()).cuts, [0, 50, 200]);
  await click("#splitClip");
  assert.deepEqual((await state()).cuts, [0, 200]);
  await click("#undoCut");
  assert.deepEqual((await state()).cuts, [0, 50, 200]);
  console.log("split ok", await state());
  await click("#framePlay");
  await wait(260);
  await click("#framePlay");
  assert((await state()).plan.cursor > 2000000);
  console.log("play ok");
  await p.locator("#continuationPrompt").press("End");
  await p.keyboard.insertText("@");
  await p.waitForSelector("#drawer[open]");
  await click("#drawer [data-pick]");
  await wait();
  assert.equal((await state()).refs.length, 1);
  assert.equal(await p.locator("#continuationPrompt .refChip").count(), 1);
  console.log("mention", await state());
  await tab("middle");
  await wait();
  await click("#framePair figure:nth-child(2) video");
  await wait();
  assert.equal((await state()).frame, 100);
  await click("#citeFrame");
  await click("#citeFrame");
  assert.equal((await state()).marks, 1);
  await click("#clearFrame");
  assert.equal((await state()).marks, 0);
  assert.equal((await state()).text.trim(), "");
  console.log("clear ok");
  await p.context().setOffline(true);
  await wait();
  assert(await p.isDisabled("#sendEdit"));
  await p.context().setOffline(false);
  await wait(650);
  assert(!(await p.isDisabled("#sendEdit")));
  await tab("replace");
  await wait();
  console.log("back", await state());
  assert.equal((await state()).refs.length, 1);
  await click("#continuationClose");
  await wait();
  assert.equal(await p.locator("#markLayer canvas").count(), 0);
};
