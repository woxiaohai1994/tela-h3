const assert = require("node:assert/strict");
module.exports = async (p) => {
  await p.click("button[data-direction=middle]");
  await p.waitForFunction(() => getEdit().frame === 99);
  for (const i of [99, 100]) {
    if (i === 100) await p.click("#framePair figure:nth-child(2) video");
    await p.waitForFunction((i) => getEdit().frame === i, i);
    const r = await p.evaluate(() =>
      getEdit().editor.canvas.getBoundingClientRect().toJSON(),
    );
    assert(Math.abs(r.width / r.height - 360 / 640) < 0.005);
    for (const [x, y] of [
      [12, 12],
      [r.width - 12, 12],
      [12, r.height - 12],
      [r.width - 12, r.height - 12],
    ]) {
      await p.mouse.move(r.x + x, r.y + y);
      await p.mouse.down();
      await p.mouse.move(r.x + x + (x < 20 ? 9 : -9), r.y + y, { steps: 4 });
      await p.mouse.up();
    }
    await p.waitForFunction((i) => getEdit().marks.has(i), i);
    const corners = await p.evaluate(async (i) => {
      const m = getEdit().marks.get(i),
        c = document.createElement("canvas");
      c.width = 360;
      c.height = 640;
      const g = c.getContext("2d");
      async function pixels(src) {
        const im = new Image();
        im.src = src;
        await im.decode();
        g.drawImage(im, 0, 0);
        return g.getImageData(0, 0, 360, 640).data;
      }
      const a = await pixels(m.base),
        b = await pixels(m.image);
      return [
        [0, 0],
        [300, 0],
        [0, 580],
        [300, 580],
      ].map(([x, y]) => {
        let count = 0;
        for (let j = y; j < y + 60; j++)
          for (let k = x; k < x + 60; k++) {
            const n = (360 * j + k) * 4;
            if (Math.abs(a[n] - b[n]) + Math.abs(a[n + 1] - b[n + 1]) > 20)
              count++;
          }
        return count;
      });
    }, i);
    console.log("portrait corner pixels", i, corners);
    assert(corners.every((n) => n > 10));
  }
  assert.equal(await p.locator("#frameRefs button").count(), 2);
  await p.click("button[data-kind=bridge]");
  await p.waitForTimeout(350);
  await p.evaluate(() => {
    const e = document.querySelector("[data-side=left] input");
    e.value = 110;
    e.dispatchEvent(new Event("input"));
  });
  assert.equal(await p.locator("#frameRefs button").count(), 0);
  await p.click("button[data-kind=insert]");
  await p.waitForTimeout(450);
  assert.equal(await p.locator("#frameRefs button").count(), 2);
  await p.screenshot({ path: __dirname + "/portrait.png" });
};
