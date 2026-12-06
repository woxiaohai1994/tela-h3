const assert = require("node:assert/strict");
module.exports = async (p) => {
  p.setDefaultTimeout(4000);
  const click = (s) => p.locator(s).first().click(),
    wait = (ms = 250) => p.waitForTimeout(ms);
  const tool = async (name) => {
    if ((await p.evaluate(() => getEdit().editor.tool)) !== name)
      await click(".image-smart-edit-tools [data-tool=" + name + "]");
  };
  const draw = async (name, x, y, dx, dy) => {
    await tool(name);
    const r = await p.evaluate(() =>
      getEdit().editor.canvas.getBoundingClientRect().toJSON(),
    );
    await p.mouse.move(r.x + x, r.y + y);
    await p.mouse.down();
    await p.mouse.move(r.x + x + dx, r.y + y + dy, { steps: 8 });
    await p.mouse.up();
    await wait();
  };
  for (const args of [
    ["brush", 55, 60, 100, 75],
    ["markRect", 175, 30, 90, 85],
    ["markEllipse", 320, 60, 100, 86],
    ["arrow", 110, 265, 115, -92],
    ["number", 470, 200, 0, 0],
  ])
    await draw(...args);
  const layers = () =>
    p.evaluate(() =>
      getEdit().editor.doc.layers.map((x) => x.annotation?.type),
    );
  console.log("drawn", await layers());
  assert((await layers()).length >= 6);
  await click("[data-action=undo]");
  assert.equal((await layers()).length, 5);
  await click("[data-action=redo]");
  assert.equal((await layers()).length, 6);
  await draw("eraser", 100, 90, 20, 20);
  await tool("move");
  await draw("text", 300, 210, 0, 0);
  await wait(500);
  await p.keyboard.type("TEST");
  await p.keyboard.press("Control+Enter");
  await wait();
  await tool("move");
  await wait();
  console.log(
    "text",
    await layers(),
    await p.evaluate(() => [
      !!window.fabric,
      document.querySelector("#continuationError").textContent,
    ]),
  );
  await click("#citeFrame");
  await wait();
  await p.screenshot({ path: __dirname + "/tools.png" });
  const count = (await layers()).length;
  await click("#continuationClose");
  await wait();
  await p.reload();
  await wait(550);
  await p.evaluate(() => openTest());
  await wait(900);
  console.log("restored", await layers());
  assert.equal((await layers()).length, count);
  assert.equal(await p.locator("#continuationPrompt .refChip").count(), 1);
  const diff = await p.evaluate(async () => {
    const m = getEdit().marks.get(0),
      c = document.createElement("canvas");
    c.width = 640;
    c.height = 360;
    const g = c.getContext("2d");
    async function pixels(src) {
      const i = new Image();
      i.src = src;
      await i.decode();
      g.drawImage(i, 0, 0);
      return g.getImageData(0, 0, 640, 360).data;
    }
    const a = await pixels(m.base),
      b = await pixels(m.image);
    return a.reduce((n, x, i) => n + (Math.abs(x - b[i]) > 30), 0);
  });
  assert(diff > 200);
  console.log("changed channels", diff);
};
