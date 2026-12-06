const assert = require("node:assert/strict");
module.exports = async (p) => {
  p.setDefaultTimeout(4000);
  const click = (s) => p.locator(s).first().click(),
    tab = (d) => click("button[data-direction=" + d + "]"),
    wait = () => p.waitForTimeout(450);
  const state = () =>
    p.evaluate(() => ({
      plan: getEdit().plan,
      frame: getEdit().frame,
      marks: getEdit().marks.size,
      err: document.querySelector("#continuationError").textContent,
      model: getEdit().model.key,
    }));
  assert.equal(await p.locator("#continuation [data-output], #imageStory").count(), 0);
  await click("#continuationClose");
  await p.evaluate(() => openTest());
  await wait();
  assert.equal(await p.locator("#sendEdit").textContent(), "生成视频 ↑");
  await p.fill("#continuationPrompt", "original");
  await tab("before");
  assert.equal((await state()).plan.end, 0);
  await p.fill("#continuationPrompt", "before");
  await tab("after");
  assert.equal((await state()).plan.start, 8000000);
  await tab("before");
  assert.equal(await p.locator("#continuationPrompt").innerText(), "before");
  await tab("middle");
  await wait();
  console.log("middle", await state());
  assert.equal((await state()).plan.start, 4000000);
  await click("[data-kind=bridge]");
  await wait();
  console.log("bridge", await state());
  await click("#editTheme");
  await wait();
  await p.screenshot({ path: __dirname + "/light.png" });
  await click("#editTheme");
  await tab("replace");
  await wait();
  assert.equal(await p.locator("#continuationPrompt").innerText(), "original");
  const box = await p.evaluate(() =>
    getEdit().editor.canvas.getBoundingClientRect().toJSON(),
  );
  console.log(
    box,
    await p.evaluate(() => [
      getEdit().editor.tool,
      document.elementFromPoint(490, 250).outerHTML.slice(0, 100),
    ]),
  );
  if (await p.evaluate(() => getEdit().editor.tool !== "brush"))
    await p
      .locator(".image-smart-edit-tools [data-tool=brush]")
      .first()
      .click();
  await p.mouse.move(box.x + 80, box.y + 75);
  await p.mouse.down();
  await p.mouse.move(box.x + 180, box.y + 155, { steps: 12 });
  await p.mouse.up();
  await wait();
  console.log("draw", await state());
  await click("#citeFrame");
  await wait();
  console.log("cite", await state());
  await click("#frameNext");
  await wait();
  console.log("next", await state());
  await click("#frameBack");
  await wait();
  console.log("back", await state());
  await p.screenshot({ path: __dirname + "/dark.png" });
  console.log(
    "layers",
    await p.evaluate(() => getEdit().editor.doc.layers.map((l) => l.kind)),
  );
  let request;
  await p.route("**/api/video-edit", async (r) => {
    request = r.request().postDataJSON();
    await r.fulfill({ json: { task: {} } });
  });
  await click("#sendEdit");
  await wait();
  console.log(
    "request",
    request,
    await p.locator("#continuationError").textContent(),
  );
  assert.equal(request.locations.length, 1);
  assert.equal(request.refs.length, 1);
};
