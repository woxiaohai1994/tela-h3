const assert = require("node:assert/strict"),
  fs = require("fs");
module.exports = async (p) => {
  p.setDefaultTimeout(5000);
  const tab = (d) => p.click("button[data-direction=" + d + "]");
  const move = (side, n) =>
    p.evaluate(
      ([side, n]) => {
        const e = document.querySelector("[data-side=" + side + "] input");
        e.value = n;
        e.dispatchEvent(new Event("input"));
      },
      [side, n],
    );
  const wait = (ms) => p.waitForTimeout(ms);
  await tab("after");
  await p.evaluate(
    () => (document.querySelector(".frameTools").style.width = "840px"),
  );
  let tops = [];
  for (const n of [200, 145, 37, 200]) {
    await move("left", n);
    await wait(350);
    tops.push(
      await p
        .locator("#frameTrack")
        .evaluate((e) => e.getBoundingClientRect().top),
    );
  }
  console.log({ tops });
  assert(Math.max(...tops) - Math.min(...tops) <= 1);
  await tab("middle");
  await move("left", 80);
  await move("right", 120);
  await wait(450);
  await p.evaluate(() => {
    window.pixels = (el) => {
      const c = document.createElement("canvas");
      c.width = 256;
      c.height = 1;
      const g = c.getContext("2d");
      g.drawImage(el, 0, 16, 256, 1, 0, 0, 256, 1);
      const a = g.getImageData(0, 0, 256, 1).data;
      let n = 0;
      for (let i = 0; i < 8; i++) if (a[4 * (16 + 32 * i)] > 128) n += 1 << i;
      return n;
    };
    window.pair = () =>
      [...document.querySelectorAll("#framePair figure")].map((f) =>
        pixels(
          f.querySelector(".dragPreview:not([hidden])") ||
            f.querySelector("video"),
        ),
      );
  });
  assert.deepEqual(await p.evaluate(() => pair()), [79, 120]);
  const results = [];
  for (let run = 0; run < 3; run++) {
    await move("left", 80);
    await move("right", 120);
    await wait(400);
    const r = await p.locator("#moveRange").boundingBox(),
      x = r.x + r.width / 2,
      y = r.y + 20;
    await p.mouse.move(x, y);
    await p.mouse.down();
    await p.evaluate(() => {
      window.samples = [];
      window.start = performance.now();
      window.running = true;
      function tick() {
        if (!running) return;
        const v = pair();
        if (v.join() != samples.at(-1)?.pair.join())
          samples.push({ ms: Math.round(performance.now() - start), pair: v });
        requestAnimationFrame(tick);
      }
      tick();
    });
    for (let i = 1; i <= 30; i++) {
      await p.mouse.move(x + i * 7, y);
      await wait(24);
    }
    await p.mouse.move(x - 100, y);
    await p.evaluate(() => {
      window.running = false;
      window.end = performance.now();
    });
    await p.mouse.up();
    await p.waitForFunction(
      () =>
        [...document.querySelectorAll("#framePair video")].every(
          (v) => !v.seeking,
        ) &&
        !document.querySelector(".dragPreview:not([hidden])") &&
        pair()[0] === getEdit().plan.start / 40000 - 1 &&
        pair()[1] === getEdit().plan.end / 40000,
    );
    const data = await p.evaluate(() => ({
      samples,
      settle: Math.round(performance.now() - end),
      final: pair(),
    }));
    assert(data.samples.length > 2);
    assert(data.samples.every((x) => x.pair[1] - x.pair[0] === 41));
    results.push(data);
    console.log(
      data.samples.length,
      data.samples[1].ms,
      data.settle,
      data.final,
    );
  }
  fs.writeFileSync(
    __dirname + "/drag.json",
    JSON.stringify({ tops, results }, null, 2),
  );
  await p.click("[data-kind=bridge]");
  await move("left", 80);
  await move("right", 120);
  await wait(550);
  assert.deepEqual(await p.evaluate(() => pair()), [80, 120]);
  await p.click("#editTheme");
  await wait(500);
  await p.screenshot({ path: __dirname + "/bridge.png" });
};
