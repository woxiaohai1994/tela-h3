// Run only against serve_fixture.py. No model call. Requires Playwright and Chrome.
const { chromium } = require("playwright");
const path = require("node:path");
(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const failures = [];
    for (const name of [
      "actions",
      "more",
      "tools",
      "assets",
      "portrait",
      "drag",
    ]) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 960 },
        ...(name === "drag" && process.env.RECORD
          ? {
              recordVideo: {
                dir: __dirname,
                size: { width: 1440, height: 960 },
              },
            }
          : {}),
      });
      const p = await context.newPage();
      p.on("pageerror", (e) => failures.push(e.message));
      await p.route("**/ui/app.js*", async (route) => {
        const r = await route.fetch();
        const source =
          name === "drag"
            ? "numbered.mp4"
            : name === "portrait"
              ? "portrait.mp4"
              : "source.mp4";
        await route.fulfill({
          response: r,
          body:
            (await r.text()) +
            "\nwindow.openTest=()=>openContinuation({result:{name:" +
            JSON.stringify(source) +
            "}});window.getEdit=()=>continuationInfo;",
        });
      });
      await p.goto("http://127.0.0.1:18761");
      await p.waitForFunction(
        () =>
          typeof window.openTest === "function" &&
          document.querySelector("#generate"),
      );
      await p.waitForTimeout(750);
      await p.evaluate(() => openTest());
      await p.waitForFunction(() => getEdit()?.editor);
      await require(path.join(__dirname, name + ".cjs"))(p);
      await context.close();
    }
    if (failures.length) throw Error(failures.join("\n"));
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
