// Run against serve_fixture.py. Uploads go to the fixture's temporary directory.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const origin = "http://127.0.0.1:18761";
const source = "/files/output/source.mp4";
const image = readFileSync(path.join(__dirname, "../../example-cat.jpg"));

async function paste(page, text, withFile = false) {
  await page.locator("#prompt").focus();
  await page.evaluate(async ({ text, withFile }) => {
    const data = new DataTransfer();
    if (text) data.setData("text/plain", text);
    if (withFile) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 32;
      const image = await new Promise((resolve) => canvas.toBlob(resolve));
      data.items.add(new File([image], "clipboard.png", { type: "image/png" }));
    }
    document.querySelector("#prompt").dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, { text, withFile });
}

async function replaceText(page, text, withFile = false) {
  await page.locator("#prompt").press("Control+a");
  await paste(page, text, withFile);
}

async function waitForNames(page, names) {
  await page.waitForFunction((expected) =>
    [...document.querySelectorAll("#inputs .filled span")].map((el) => el.textContent).join() === expected.join(),
  names);
}

async function run(browser) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error));
  let uploadRequests = 0, submitted, history = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/assets") && request.method() === "POST") uploadRequests++;
  });
  await page.route("**/api/history?*", (route) => route.fulfill({ json: { history } }));
  await page.route("**/api/presets", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    data.installed = { models: { fl2va: ["nvfp4"], ref2va: ["nvfp4"] }, adapters: [], missing: [] };
    await route.fulfill({ response, json: data });
  });
  await page.route("**/api/submit", (route) => {
    submitted = route.request().postDataJSON();
    return route.fulfill({ json: {} });
  });

  const existing = await page.request.post(origin + "/api/assets", {
    multipart: { files: { name: "old.jpg", mimeType: "image/jpeg", buffer: image } },
  });
  assert(existing.ok());
  await page.goto(origin);
  await page.locator("#inputs .tile").waitFor();
  await paste(page, "", true);
  await waitForNames(page, ["图1"]);
  await page.locator("#inputs .filled").hover();
  await page.locator("[data-peek=remove]").click();
  await waitForNames(page, []);

  await paste(page, "让 @图1 转身");
  await replaceText(page, "保留 @图1 的提示词", true);
  await page.getByRole("button", { name: "素材库", exact: true }).click();
  assert.equal(await page.locator("#prompt .refChip").count(), 0);
  assert.equal(await page.locator("#inputs .filled").count(), 0);
  assert.equal(await page.locator("#prompt").textContent(), "保留 @图1 的提示词");
  await page.locator("#drawer [data-do=closeDrawer]").last().click();
  assert.equal(uploadRequests, 1);

  const video = await page.request.get(origin + source);
  assert(video.ok());
  const audio = Buffer.from("524946462600000057415645666d74201000000001000100401f0000803e00000200100064617461020000000000", "hex");
  await page.locator("#files").setInputFiles([
    { name: "first.jpg", mimeType: "image/jpeg", buffer: image },
    { name: "second.jpg", mimeType: "image/jpeg", buffer: image },
    { name: "motion.mp4", mimeType: "video/mp4", buffer: await video.body() },
    { name: "music.wav", mimeType: "audio/wav", buffer: audio },
  ]);
  await waitForNames(page, ["图1", "图2", "视频1", "音频1"]);
  const selected = await page.locator("#inputs .filled").evaluateAll((items) => items.map((el) => el.dataset.id));
  await replaceText(page, "依次呈现 @图1、@图2、<Video 1> 和 @音频1");
  assert.deepEqual(await page.locator("#prompt .refChip").evaluateAll((items) => items.map((el) => el.dataset.ref)), selected);
  await page.locator("#inputs .filled").first().hover();
  await page.locator("[data-peek=remove]").click();
  await waitForNames(page, ["图1", "视频1", "音频1"]);
  assert.equal(await page.locator("#prompt .refChip").first().getAttribute("data-ref"), selected[1]);
  assert.equal(await page.locator("#prompt .refChip").first().textContent(), "图1");

  await page.reload();
  await waitForNames(page, ["图1", "视频1", "音频1"]);
  assert.equal(await page.locator("#prompt .refChip").first().getAttribute("data-ref"), selected[1]);

  const { assets } = await (await page.request.get(origin + "/api/assets")).json();
  const second = assets.find((a) => a.id === selected[1]);
  await page.evaluate(({ id, tag }) => {
    const draft = JSON.parse(sessionStorage.getItem("tela.draft"));
    draft.text = "旧版草稿引用 " + tag;
    draft.bindings = { [tag]: id };
    sessionStorage.setItem("tela.draft", JSON.stringify(draft));
  }, second);
  await page.reload();
  await waitForNames(page, ["图1", "视频1", "音频1"]);
  assert.equal(await page.locator("#prompt .refChip").textContent(), "图1");
  assert.equal(await page.locator("#prompt .refChip").getAttribute("data-ref"), selected[1]);
  await replaceText(page, "呈现 @图1、@视频1 和 @音频1");

  const firstReference = page.locator("#inputs .filled").first();
  const referencePreview = page.locator("#refLightbox[open] img");
  await firstReference.click();
  await referencePreview.waitFor();
  const directPreviewSrc = await referencePreview.getAttribute("src");
  await page.keyboard.press("Escape");
  await referencePreview.waitFor({ state: "hidden" });
  await page.mouse.move(0, 0);
  await firstReference.hover();
  await page.locator("[data-peek=view]").click();
  assert.equal(await referencePreview.getAttribute("src"), directPreviewSrc);
  await page.keyboard.press("ArrowRight");
  await page.locator("#refLightbox video").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("#refLightbox").waitFor({ state: "hidden" });

  await page.getByRole("button", { name: "素材库", exact: true }).click();
  await page.locator("#drawer").getByRole("button", { name: "预览 图1", exact: true }).click();
  await page.locator("#refLightbox img").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("#refLightbox").waitFor({ state: "hidden" });
  assert(await page.locator("#drawer").isVisible());
  await page.locator("#drawer [data-do=closeDrawer]").last().click();

  const request = page.waitForRequest("**/api/submit");
  await page.locator("#generate").click();
  await request;
  assert(submitted.prompt.includes(second.tag));
  assert.equal(submitted.bindings[second.tag], second.id);
  assert.deepEqual(submitted.refs, selected.slice(1));

  history = [{
    id: "reference-preview",
    status: "done",
    created: 1,
    elapsed: 1,
    params: { ...submitted, original_prompt: submitted.prompt },
    result: { name: "source.mp4", url: source },
  }];
  await page.reload();
  await page.locator("#grid [data-open=reference-preview]").click();
  const context = page.context();
  const dialog = page.getByRole("dialog", { name: "图1", exact: true });
  const thumbnail = page.locator("#details").getByRole("button", { name: "预览 图1", exact: true });
  await thumbnail.click();
  const preview = page.locator("#refLightbox");
  const next = preview.getByRole("button", { name: "下一项" });
  const zoomIn = preview.getByRole("button", { name: "放大" });
  const reset = preview.getByRole("button", { name: "恢复适应窗口" });
  const stage = preview.locator(".refLightboxStage");
  await page.waitForFunction(() => document.querySelector("#refLightbox img")?.style.width);
  assert.equal(context.pages().length, 1);
  const fittedWidth = (await dialog.locator("img").boundingBox()).width;
  await zoomIn.click();
  assert.equal(await reset.textContent(), "125%");
  assert((await dialog.locator("img").boundingBox()).width > fittedWidth);
  assert.equal(await stage.evaluate((el) => getComputedStyle(el).scrollbarWidth), "none");
  const { x, y, width, height } = await stage.boundingBox();
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  const beforeDrag = await stage.evaluate((el) => el.scrollLeft);
  await page.mouse.move(x + width / 2 - 60, y + height / 2, { steps: 3 });
  await page.mouse.up();
  assert(await stage.evaluate((el) => el.scrollLeft) > beforeDrag);
  await page.mouse.wheel(0, -80);
  await page.waitForFunction(() => document.querySelector('[data-preview-zoom="0"]').textContent === "150%");
  await reset.click();
  assert.equal((await dialog.locator("img").boundingBox()).width, fittedWidth);

  await page.emulateMedia({ reducedMotion: "no-preference" });
  const wheelRuns = await page.evaluate(async () => {
    const image = document.querySelector("#refLightbox img");
    const runs = [];
    for (const [x, y, direction] of [[.23, .28, -1], [.65, .72, -1], [.4, .3, 1], [.4, .3, 1], [.4, .3, 1]]) {
      const initial = image.getBoundingClientRect();
      const clientX = Math.round(initial.left + x * initial.width);
      const clientY = Math.round(initial.top + y * initial.height);
      const u = (clientX - initial.left) / initial.width;
      const v = (clientY - initial.top) / initial.height;
      image.dispatchEvent(new WheelEvent("wheel", {
        clientX, clientY, deltaY: direction * 80, bubbles: true, cancelable: true,
      }));
      const frames = [];
      const start = performance.now();
      while (performance.now() - start < 240) {
        await new Promise(requestAnimationFrame);
        const box = image.getBoundingClientRect();
        frames.push({
          width: box.width,
          drift: Math.max(Math.abs(box.left + u * box.width - clientX), Math.abs(box.top + v * box.height - clientY)),
        });
      }
      runs.push({ direction, initialWidth: initial.width, frames });
    }
    return runs;
  });
  for (const { direction, initialWidth, frames } of wheelRuns) {
    const finalWidth = frames.at(-1).width;
    assert((finalWidth - initialWidth) * direction < 0, `Wheel zoom ${direction}: ${initialWidth}px to ${finalWidth}px`);
    assert(frames.some(({ width }) => width > Math.min(initialWidth, finalWidth) && width < Math.max(initialWidth, finalWidth)));
    assert(frames.every(({ drift }) => drift <= 2), JSON.stringify(frames));
  }
  await reset.click();
  await page.waitForFunction((width) => document.querySelector("#refLightbox img").offsetWidth === width, fittedWidth);
  await page.emulateMedia({ reducedMotion: "reduce" });

  if (process.env.PREVIEW_SCREENSHOTS)
    await page.screenshot({ path: path.join(process.env.PREVIEW_SCREENSHOTS, "tela-preview-desktop.png") });
  await next.click();
  await page.waitForFunction(() => document.querySelector("#refLightbox video")?.style.width);
  const videoPreview = preview.locator("video[controls]");
  const videoWidth = (await videoPreview.boundingBox()).width;
  await zoomIn.click();
  assert((await videoPreview.boundingBox()).width > videoWidth);
  await page.keyboard.press("ArrowRight");
  await preview.locator("audio[controls]").waitFor();
  assert.equal(await zoomIn.isVisible(), false);
  assert(await next.isDisabled());
  await preview.getByRole("button", { name: "上一项" }).click();
  await videoPreview.waitFor();
  assert.equal(await reset.textContent(), "100%");
  await page.keyboard.press("Escape");
  await preview.waitFor({ state: "hidden" });
  await page.locator("#details").getByRole("button", { name: "预览 视频1", exact: true }).click();
  await page.locator("#refLightbox video[controls]").waitFor();
  await page.getByRole("button", { name: "关闭预览" }).click();
  await page.locator("#details").getByRole("button", { name: "预览 音频1", exact: true }).click();
  await page.locator("#refLightbox audio[controls]").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("#refLightbox").waitFor({ state: "hidden" });

  await page.setViewportSize({ width: 375, height: 812 });
  await thumbnail.click();
  await dialog.locator("img").waitFor();
  const bounds = await dialog.boundingBox();
  assert(bounds.x >= 0 && bounds.x + bounds.width <= 375);
  if (process.env.PREVIEW_SCREENSHOTS)
    await page.screenshot({ path: path.join(process.env.PREVIEW_SCREENSHOTS, "tela-preview-mobile.png") });
  await zoomIn.click();
  assert.equal(await reset.textContent(), "125%");
  await next.click();
  await videoPreview.waitFor();
  assert.deepEqual(errors, []);
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await run(browser);
    console.log("Reference paste, numbering, submission, preview zoom and navigation passed.");
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
