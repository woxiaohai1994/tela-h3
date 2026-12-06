const assert = require("node:assert/strict");
module.exports = async (p) => {
  p.setDefaultTimeout(5000);
  const count = () => p.evaluate(() => getEdit().opt.refs.length);
  const upload = async (type) => {
    await p.evaluate(async (kind) => {
      const c = document.createElement("canvas");
      c.width = c.height = 32;
      c.getContext("2d").fillRect(0, 0, 12, 12);
      const blob = await new Promise((resolve) => c.toBlob(resolve));
      const data = new DataTransfer();
      data.items.add(new File([blob], "same.png", { type: "image/png" }));
      document
        .querySelector("#continuationPrompt")
        .dispatchEvent(
          kind === "drop"
            ? new DragEvent("drop", {
                bubbles: true,
                cancelable: true,
                dataTransfer: data,
              })
            : new ClipboardEvent("paste", {
                bubbles: true,
                cancelable: true,
                clipboardData: data,
              }),
        );
    }, type);
  };
  await upload("paste");
  await p.waitForFunction(() => getEdit().opt.refs.length === 1);
  await upload("drop");
  await p.waitForFunction(() => getEdit().opt.refs.length === 2);
  assert.equal(new Set(await p.evaluate(() => getEdit().opt.refs)).size, 2);
  await p.locator("#editRefs .filled").first().hover();
  await p.click("[data-peek=replace]");
  await p.locator("#drawer [data-pick]").last().click();
  assert.equal(await count(), 2);
  await p.click("#editSummary");
  for (const speed of ["turbo4", "pika_ref2va", "turbo8", "none"]) {
    await p.selectOption("#editSpeed", speed);
    assert.equal(await p.evaluate(() => getEdit().model.speed), speed);
  }
  await p.selectOption("#editPrecision", "high");
  assert.equal(await p.evaluate(() => getEdit().model.fidelity), "high");
  await p.keyboard.press("Escape");
  assert.equal(await count(), 2);
  assert.equal(await p.locator("#sendEdit").textContent(), "生成视频 ↑");
};
