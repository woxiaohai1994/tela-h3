const $ = (s) => document.querySelector(s),
  all = (s) => [...document.querySelectorAll(s)];
const esc = (x) =>
  String(x ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
// 图标精灵带版本号：浏览器缓存了旧文件时，新加的图标会显示成空白按钮。
const SPRITE = "/ui/icons.svg?v=folder1";
const icon = (n, cls = "") =>
  `<svg class="icon ${cls}" aria-hidden="true"><use href="${SPRITE}#${n}"/></svg>`;
all("[data-i]").forEach((el) => (el.outerHTML = icon(el.dataset.i)));
// 骰子与「电影 + 播放」都是手写 SVG：不用 emoji 或字体图标，各浏览器渲染一致。
const DICE_SVG =
  '<svg class="diceIcon" viewBox="0 0 16 16" aria-hidden="true">' +
  '<rect x="2.3" y="2.3" width="11.4" height="11.4" rx="2.9" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
  '<circle cx="5.5" cy="5.5" r="1.35" fill="currentColor"/>' +
  '<circle cx="8" cy="8" r="1.35" fill="currentColor"/>' +
  '<circle cx="10.5" cy="10.5" r="1.35" fill="currentColor"/>' +
  "</svg>";
const FILM_PLAY_SVG =
  '<svg class="filmPlay" viewBox="0 0 24 24" aria-hidden="true">' +
  '<rect x="2" y="5.2" width="20" height="13.6" rx="3" fill="none" stroke="currentColor" stroke-width="1.7"/>' +
  '<rect x="4.3" y="7.6" width="1.7" height="1.9" rx="0.55" fill="currentColor"/>' +
  '<rect x="4.3" y="11.05" width="1.7" height="1.9" rx="0.55" fill="currentColor"/>' +
  '<rect x="4.3" y="14.5" width="1.7" height="1.9" rx="0.55" fill="currentColor"/>' +
  '<rect x="18" y="7.6" width="1.7" height="1.9" rx="0.55" fill="currentColor"/>' +
  '<rect x="18" y="11.05" width="1.7" height="1.9" rx="0.55" fill="currentColor"/>' +
  '<rect x="18" y="14.5" width="1.7" height="1.9" rx="0.55" fill="currentColor"/>' +
  '<path d="M10.4 8.9 16.2 12l-5.8 3.1z" fill="currentColor"/>' +
  "</svg>";
// 历史：表盘倒着走一圈，和「随机种子」的骰子区分开
const HISTORY_SVG =
  '<svg class="histIcon" viewBox="0 0 16 16" aria-hidden="true">' +
  '<path d="M2.7 8a5.3 5.3 0 1 1 1.6 3.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>' +
  '<path d="M2.4 5.2v3.1h3.1" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>' +
  '<path d="M8 5.2V8.2l2.1 1.3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>' +
  "</svg>";
const btn = (act, label, title = "", cls = "") =>
  `<button data-do="${act}" title="${esc(title)}" class="${cls}">${label}</button>`;
const ib = (act, n, title) => btn(act, icon(n), title);
const storage = (k, f) => {
  try {
    return JSON.parse(localStorage.getItem("studio." + k)) ?? f;
  } catch {
    return f;
  }
};
const save = (k, v) => localStorage.setItem("studio." + k, JSON.stringify(v));
let toastTimer;
document.addEventListener(
  "close",
  (e) => {
    const t = $("#toast");
    if (t && e.target.contains(t)) document.body.append(t);
  },
  true,
);
function toast(msg, undo) {
  const t = $("#toast");
  (all("dialog[open]").at(-1) || document.body).append(t);
  t.textContent = msg;
  if (typeof undo === "function") {
    const button = document.createElement("button");
    button.textContent = "撤销";
    button.onclick = async (e) => {
      e.stopPropagation();
      button.disabled = true;
      try {
        await undo();
      } catch (err) {
        toast(err.message);
      }
    };
    t.append(button);
  }
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), undo ? 7000 : 3800);
}
async function api(path, data, method) {
  const file = data instanceof FormData;
  const r = await fetch("/api/" + path, {
    method: method || (data ? "POST" : "GET"),
    headers: data && !file ? { "Content-Type": "application/json" } : {},
    body: file ? data : JSON.stringify(data),
  });
  const j = await r.json();
  if (r.status === 404 && path.startsWith("video-timeline/") && j.detail === "Not Found")
    throw Error("当前服务仍在使用旧版接口。请重启 Tela H3 工作台并刷新页面。");
  if (!r.ok)
    throw Error(
      typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail),
    );
  return j;
}
window.addEventListener("unhandledrejection", (e) =>
  toast(e.reason.message || String(e.reason)),
);
const modes = { t2v: "文生视频", ref2va: "参考生视频", fl2va: "首尾帧", continuation: "编辑视频" };
const taskPageSize = 50;
const profiles = {
  preview: "快速预览",
  balanced: "日常均衡",
  quality: "画质优先",
};
const speeds = {
  turbo4: "Turbo · 4 步",
  turbo8: "Turbo · 8 步",
  pika_fl2va: "Pika · 6 步",
  pika_ref2va: "Pika · 6 步",
  none: "基础模型",
};
const defaults = {
  renderProfile: "balanced",
  aspect: "智能",
  tier: 1,
  layoutVersion: 2,
  size: [1280, 704],
  frames: 124,
  audio: "none",
  family:{},
  fidelity: "fast",
  speed: { t2v: "turbo4", ref2va: "turbo4", fl2va: "turbo4" },
  samplingVersion: 2,
  audioVersion: 1,
  seed: "",
  seedMode: "random",
  batch: 1,
};
const storedConfig = storage("config", {});
let cfg = { ...structuredClone(defaults), ...storedConfig, batch: 1 },
  prefs = { hover: true, loop: false, ...storage("prefs", {}) };
// 采样方案默认改成 4 步：旧配置一次性回到 4 步，之后手选过的保留。
if ((storedConfig.samplingVersion || 0) < 2) cfg.speed = structuredClone(defaults.speed);
// 老的「随机一次」并进「固定」：值不变，点骰子才换，行为一致。
if (cfg.seedMode === "once") cfg.seedMode = "fixed";
// 老配置里填过种子的，视为「固定」，保持原来的可复现行为。
if (!storedConfig.seedMode && storedConfig.seed) cfg.seedMode = "fixed";
// 声音默认改为静音：老配置里的 generate 视为默认值，重置一次，之后手动选择才保留。
if (!storedConfig.audioVersion) cfg.audio = "none";
// 默认时长改为 5 秒：老配置里还是旧的 3 秒默认值时同步，用户自选过的时长不动。
if (cfg.frames === 73) cfg.frames = defaults.frames;
let presets,
  assets = [],
  historyRows = [],
  tasks = [],
  view = "works",
  tags = { works: {}, assets: {} },
  names = { works: {}, assets: {} },
  nameTarget = null,
  nameAnchor = null,
  onlyTag = "",
  assetKind = "",
  assetLimit = 120,
  assetKey = "",
  tagTarget = null,
  tagAnchor = null,
  taskPage = 0,
  shownTaskPage = 0,
  moreTasks = false,
  paused = false,
  refs = [],
  first = null,
  last = null,
  frameMode = false,
  slot = "",
  pop = "",
  popupAnchor = null,
  // #popup 的家：创作栏（#dock）还是面板（dialog，top layer）。
  popupHome = { host: null, anchored: false },
  drawer = "",
  favorites = new Set(storage("stars", [])),
  onlyStars = false,
  current = null,
  schedule = "now",
  when = "",
  idleMinutes = storage("idleMinutes", 5),
  idleSeconds = null,
  idleGpu = null,
  releaseVram = storage("releaseVram", true),
  busy = false,
  limit = 60,
  hoverTimer,
  hoverVideo,
  expanded = false,
  // AI 扩写：{text, draft, root, parent}；aiView 是提示词框里正摆着的那一份。
  aiPlan = null,
  aiView = "expanded";
const prompt = $("#prompt"),
  player = $("#player"),
  viewer = $("#viewer");
const asset = (id) => assets.find((a) => a.id === id),
  assetFile = (a) => a.path.split(/[\\/]/).pop(),
  assetUrl = (a) => "/files/upload/" + encodeURIComponent(assetFile(a)),
  // 视频素材的封面和成片封面走同一套 ffmpeg 抽帧，缩略图因此不再是一枚图标。
  assetCover = (a) => "/files/cover/asset/" + encodeURIComponent(assetFile(a));
const cover = (t) => "/files/cover/" + encodeURIComponent(t.result.name);
const mode = () => (frameMode ? "fl2va" : refs.length ? "ref2va" : "t2v");
// 提示词模式（给扩写用）比引擎模式细：首尾帧里只放首帧是 I2VA、只放尾帧是 L2VA。
// 判定规则在 ui/prompt-mode.js，那边有单测；这里只拿结果。
const PromptMode = window.TelaPromptMode;
const PROMPT_MODE_LABELS = (PromptMode && PromptMode.LABELS) || {};
const promptMode = () => (PromptMode
  ? PromptMode.modeOf({ frameMode, first, last, refs })
  : frameMode ? "fl2va" : refs.length ? "ref2va" : "t2v");
// 扩写按哪种模式写的、切换前素材放在哪：用于「换回另一种模式」时把素材原样搬回去。
let aiModeSwitch = null;
let aiPendingMode = "";
const raw = displayPrompt;
const title = (p) =>
  (raw(p).match(/^summary:\s*([^\n]+)/im)?.[1] || raw(p))
    .replace(/<(Picture|Video|Audio) (\d+)>/g, (_, kind, n) => "参考" + n)
    .replace(
      /^(subject_definitions|integrated_multimodal_description):\s*/i,
      "",
    )
    .replace(/\[Shot \d+\]/gi, "")
    .split(/\n/)[0]
    .trim()
    .slice(0, 100);
// 自定义名字只覆盖界面显示，桌面上的文件名不动；搜索也走这两个函数。
const workName = (t) => (t && names.works[t.id]) || title((t && t.params) || {});
const assetName = (a) =>
  (a && names.assets[a.id]) ||
  String((a && a.name) || "").replace(/\.[^.]+$/, "") ||
  (a && a.tag) ||
  "";
function sec(n) {
  const total = Math.max(n > 0 ? 1 : 0, Math.round(n || 0));
  const h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60;
  return (h ? h + "小时" : "") + (m ? m + "分" : "") +
    (total % 60 || !total ? total % 60 + "秒" : "");
}
const clock = (n) =>
  Math.floor(n / 60) + ":" + String(Math.floor(n % 60)).padStart(2, "0");
const date = (n) =>
  new Date(n * 1000).toLocaleString("zh-CN", { hour12: false });
const active = () =>
  tasks.filter((t) => ["running", "queued"].includes(t.status));
const ids = (p) =>
  p.mode === "fl2va"
    ? [p.first_frame, p.last_frame].filter(Boolean)
    : p.refs || [];
// 种子两种模式：随机（每次生成都换）/ 固定（始终用框里的值，点骰子才换）。
const newSeed = () => Math.floor(Math.random() * 2147483647);
function seedModeValue() {
  return cfg.seedMode === "fixed" ? "fixed" : "random";
}
function seedFor() {
  if (seedModeValue() === "random") return -1;
  if (cfg.seed === "" || cfg.seed === null) return -1;
  const n = Number(cfg.seed);
  return Number.isInteger(n) && n >= 0 && n <= 2147483647 ? n : -1;
}
function params() {
  const model = modelControls();
  return {
    mode: mode(),
    prompt: prompt.value.trim(),
    size: cfg.size,
    frames: cfg.frames,
    seed: seedFor(),
    audio: cfg.audio,
    family: model.family, fidelity: model.fidelity, lora: model.speed,
    render_profile: model.profile,
    refs: frameMode ? [] : refs,
    first_frame: frameMode ? first : null,
    last_frame: frameMode ? last : null,
  };
}

// Only render settings affect the estimate. Ignore late replies after a settings change.
let draftEstimate = null, estimateKey = "", estimateTimer, revision = 0, refreshAt = 0;
const remaining = (t) => t.prog?.sampling_only ? null : t.prog?.eta ?? null;
function timing() {
  const { prompt: unused, seed, ...spec } = params();
  const key = JSON.stringify(spec);
  if (key !== estimateKey || Date.now() >= refreshAt) {
    if (key !== estimateKey) draftEstimate = null;
    estimateKey = key;
    refreshAt = Date.now() + 15000;
    clearTimeout(estimateTimer);
    const id = ++revision;
    estimateTimer = setTimeout(async () => {
      const result = await api("estimate", spec).catch(() => null);
      if (id !== revision) return;
      draftEstimate = result?.forecast ?? null;
      paintTiming();
    }, 120);
  }
  paintTiming();
}
const phaseNames = {startup:"启动", loading:"加载模型", encode:"提示词与素材编码", step:"推理采样", decode:"解码", done:"收尾与保存"};
const phaseTime = n => n > 0 && n < 1 ? "不足1秒" : sec(n);
function paintTiming() {
  const e = draftEstimate,
    ahead = active().filter(
      (t) =>
        t.status === "running" ||
        (!t.params.idle_minutes &&
          (!t.scheduled_at || t.scheduled_at <= Date.now() / 1000)),
    );
  const waits = ahead.map((t) =>
    t.status === "running" ? remaining(t) : t.forecast?.mid,
  );
  const wait = waits.reduce((a, v) => a + (v || 0), 0);
  const label = paused
    ? "队列暂停"
    : schedule !== "now"
      ? ""
      : ahead.length
        ? waits.includes(null) || waits.includes(undefined)
          ? "前方 " + ahead.length + " 条"
          : "排队约 " + sec(wait)
        : "";
  const el = $("#estimate");
  const duration = e ? (e.rough ? "粗估 " : "约 ") + sec(e.mid * cfg.batch) : "耗时待估";
  el.textContent = [label, duration].filter(Boolean).join("\n");
  el.title = e
    ? `预计生成 ${sec(e.lo * cfg.batch)} 至 ${sec(e.hi * cfg.batch)}。参考本机相近记录（${e.count} 条用于估算范围）。` +
      (e.rough ? "相近样本不足，误差可能较大。" : "") +
      (schedule === "now" && !paused && waits.every(v => v != null)
        ? "预计完成 " + date(Date.now() / 1000 + wait + e.mid * cfg.batch)
        : "") +
      (e.phases ? "\n每条预计耗时\n" + Object.entries(phaseNames)
        .map(([k,name]) => name + "　" + phaseTime(e.phases[k])).join("\n")
        : "\n缺少相近的分阶段记录，按历史总耗时估算。")
    : "暂无可用记录，生成后会自动学习";
}
let preferredColumns = storage("columns", 3);
if (
  !Number.isInteger(preferredColumns) ||
  preferredColumns < 1 ||
  preferredColumns > 8
)
  preferredColumns = 3;
function columnsFor(grid, button) {
  if (!grid || !button) return;
  const gap = parseFloat(getComputedStyle(grid).columnGap) || 16;
  const width = grid.clientWidth || grid.parentElement?.clientWidth || 0;
  const limit = Math.max(
    1,
    Math.min(8, Math.floor((width + gap) / (184 + gap))),
  );
  const count = Math.min(limit, preferredColumns);
  grid.style.setProperty("--cols", count);
  button.value = String(count);
  button.dataset.items = JSON.stringify(
    Array.from({ length: limit }, (_, i) => [
      String(i + 1),
      "每行 " + (i + 1) + " 个",
    ]),
  );
  button.title =
    "每行显示 " +
    count +
    " 个" +
    (count < preferredColumns
      ? "（宽屏偏好 " + preferredColumns + " 个）"
      : "");
  button.setAttribute("aria-label", button.title);
  button.innerHTML =
    icon("layout-grid") +
    "<span>每行</span>" +
    count +
    "<span>个</span>" +
    icon("chevron-down", "chev");
  button.hidden = limit === 1;
}
// 创作、素材两个列表共用「每行几个」的偏好，各自按可用宽度收敛。
function columns() {
  columnsFor($("#grid"), $("#columns"));
  columnsFor($("#assetGrid"), $("#assetColumns"));
}
new ResizeObserver(columns).observe($("#grid"));
new ResizeObserver(columns).observe($("#assetGrid"));
window.addEventListener("resize", columns);
new ResizeObserver(() =>
  document.documentElement.style.setProperty(
    "--dock",
    $("#dock").offsetHeight + "px",
  ),
).observe($("#dock"));
function visible() {
  const q = $("#search").value.toLowerCase();
  return historyRows.filter(
    (t) =>
      (!onlyStars || favorites.has(t.id)) &&
      (!$("#filter").value || t.mode === $("#filter").value) &&
      (!onlyTag || tagList("works", t.id).includes(onlyTag)) &&
      [
        raw(t.params),
        t.params.seed,
        t.result.name,
        names.works[t.id] || "",
        tagList("works", t.id).join(" "),
      ]
        .join(" ")
        .toLowerCase()
        .includes(q),
  );
}
function stopHover() {
  clearTimeout(hoverTimer);
  if (hoverVideo) {
    hoverVideo.pause();
    hoverVideo.removeAttribute("src");
    hoverVideo.load();
    hoverVideo.remove();
    hoverVideo = null;
  }
}
// 作品卡片和素材卡片共用这一套悬停预览：静音、只播一次、跟着「悬停预览」设置走。
// 素材只是换了个摆放位置，播放行为和作品完全一致。
function bindHover(selector, source, inDialog = false) {
  all(selector).forEach((el) => {
    el.onpointerenter = (ev) => {
      if (
        !prefs.hover ||
        ev.pointerType === "touch" ||
        viewer.open ||
        (!inDialog && drawer)
      )
        return;
      stopHover();
      hoverTimer = setTimeout(() => {
        const media = source(el);
        if (!media) return;
        const v = document.createElement("video");
        hoverVideo = v;
        v.muted = true;
        v.playsInline = true;
        v.src = media.url;
        if (media.poster) v.poster = media.poster;
        el.append(v);
        v.onended = () => {
          if (hoverVideo === v) stopHover();
        };
        v.play().catch(() => {});
      }, 400);
    };
    el.onpointerleave = stopHover;
  });
}
function card(t) {
  const label = workName(t);
  return `<article class="card" data-card="${esc(t.id)}">
    <button class="cover" data-open="${t.id}" aria-label="播放 ${esc(label)}"><img loading="lazy" src="${cover(t)}" alt="视频封面"><span class="badge">${clock(t.params.duration_us?t.params.duration_us/1e6:(t.params.total_frames || t.params.frames) / 24)}</span></button>
    <div class="quick">
      ${btn("citeWork", icon("at-sign"), "引用为素材，写入提示词", "cite")}
      <button data-do="extendVideo" title="编辑视频" aria-label="编辑视频">${icon("video-edit")}</button>
      ${btn("star", icon("heart"), "收藏", favorites.has(t.id) ? "starred" : "")}
      ${ib("reuse", "copy", "复用参数")}
      <a download href="${t.result.url}" title="下载视频" aria-label="下载视频">${icon("download")}</a>
      ${ib("removeWork", "trash-2", "移入回收站")}
    </div>
    <span class="caption" title="${esc(label)}">${esc(label)}</span>
    ${tagChips("works", t.id)}
  </article>`;
}
function gpuWait(g) {
  if (!g) return "正在读取显卡状态";
  if (!g.total_mb) return "无法读取显卡状态，继续等待";
  const names = {
    gpu: "GPU",
    encoder: "视频编码",
    decoder: "视频解码",
    memory: "显存",
  };
  if (g.blocked.length)
    return (
      g.blocked
        .map(
          (k) =>
            names[k] +
            "占用 " +
            (k === "memory"
              ? ((100 * g.used_mb) / g.total_mb).toFixed(1)
              : g[k]) +
            "%",
        )
        .join("、") + "，等待降低"
    );
  return g.ready
    ? "显卡已空闲"
    : "确认显卡持续空闲，还需 " + sec(g.remaining);
}
function paintIdleGpu() {
  const el = $("#idleGpu"),
    g = idleGpu;
  if (!el) return;
  $("#idleRule").textContent = g
    ? `GPU、视频编码和解码占用均低于 ${g.load_limit}%，显存占用不超过 ${g.memory_limit}%，持续 ${sec(g.quiet_seconds)}。`
    : "";
  el.textContent = gpuWait(g);
  $("#idleMetrics").textContent = g?.total_mb
    ? `GPU ${g.gpu}%　编码 ${g.encoder}%　解码 ${g.decoder}%　显存 ${(g.used_mb / 1024).toFixed(1)} / ${(g.total_mb / 1024).toFixed(1)} GB`
    : "";
}
function status(t) {
  if (t.status === "queued") {
    const own = t.params.parts ? " · 共 "+t.params.parts.length+" 段" : t.forecast ? "<br><small>生成" + (t.forecast.rough ? "粗估 " : "约 ") + sec(t.forecast.mid) + "</small>" : "";
    // 队首的排队任务：插队后显示「下一个生成」，和后面的任务区分开。
    const head = t.queue_rank === 0 ? "下一个生成" : "等待生成";
    if (paused) return "队列暂停" + own;
    const now = Date.now() / 1000;
    if (t.params.idle_minutes) {
      const minutes = t.params.idle_minutes;
      const keyboardReady = idleSeconds != null && idleSeconds >= minutes * 60;
      const input =
        idleSeconds == null
          ? "无法读取键鼠状态"
          : keyboardReady
            ? "键鼠已空闲"
            : "等待键鼠空闲 " + sec(minutes * 60 - idleSeconds);
      const reason =
        keyboardReady && idleGpu?.ready
          ? "条件已满足，等待队列"
          : input + " · " + gpuWait(idleGpu);
      return "闲时生成<br><small>" + esc(reason) + "</small>" + own;
    }
    if (t.scheduled_at > now)
      return (
        date(t.scheduled_at) +
        (t.params.release_vram ? " · 到点清理显存" : " 开始") + own
      );
    if (t.params.release_vram)
      return (
        "定时生成<br><small>" + esc(t.progress || "等待检查显存") + "</small>" + own
      );
    const ahead = active().filter(
      (x) =>
        x.status === "running" ||
        (!x.params.idle_minutes &&
          x.created < t.created &&
          x.scheduled_at <= now),
    );
    const waits = ahead.map((x) =>
      x.status === "running" ? remaining(x) : x.forecast?.mid,
    );
    if (!ahead.length || waits.some((x) => x == null)) return head + own;
    const wait = waits.reduce((a, b) => a + b, 0);
    const duration = t.forecast?.mid;
    const finish = duration
      ? new Date((now + wait + duration) * 1000).toLocaleTimeString("zh-CN", {
          hour12: false,
          hour: "2-digit",
          minute: "2-digit",
        })
      : "";
    return `${head}${own}<br><small>预计排队 ${sec(wait)}${finish ? " · 约 " + finish + " 完成" : ""}</small>`;
  }
  const g = t.prog,
    r = g.eta;
  if(t.params.parts){
    const n=t.params.parts.length,i=g.part||1,pct=Math.min(99,Math.round(((i-1)*100+g.pct)/n));
    return `分段 ${i}/${n} · ${esc(g.stage_cn||"处理中")} ${pct}%<div class="track"><b style="width:${pct}%"></b></div><small>已用 ${sec(t.elapsed)}</small>`;
  }
  return `${esc(g.stage_cn || "生成中")} ${g.steps ? g.step + "/" + g.steps + " 步 " : ""}${Math.min(99, Math.round(g.pct))}%<div class="track"><b style="width:${g.pct}%"></b></div><small>已用 ${sec(t.elapsed)} · ${r ? (g.sampling_only ? "采样还需约 " : "预计剩余 ") + sec(r) : "正在估算"}</small>`;
}
let gridKey = "";
// 生成中 / 排队中的卡片自带操作：取消会还原当时的参数和内容，删除只取消任务。
function jobCard(t) {
  const a = asset(ids(t.params)[0]);
  // 已经在队首的任务不用再插队。
  const canJump = t.status === "queued" && t.queue_rank !== 0;
  return `<article class="card" data-task="${esc(t.id)}">
    <div class="jobMedia">
      <button class="cover job" data-do="queue" aria-label="打开任务列表">${a?.kind === "image" ? `<img class="busyArt" src="${assetUrl(a)}" alt="">` : ""}<div class="jobText" id="job${t.id}"></div></button>
      <div class="jobActions">
        ${canJump ? btn("jump", "插队", "移到队首，当前任务结束后立刻开始") : ""}
        ${btn("cancelRestore", "取消", "取消任务，并把当时的参数和内容还原到编辑区")}
        ${btn("cancelDrop", "删除", "取消任务，不还原内容", "danger")}
      </div>
    </div>
    <span class="caption">${esc(title(t.params))}</span>
  </article>`;
}
function gallery(force = false) {
  const jobs = active().reverse(),
    items = visible().slice(0, limit),
    key =
      [...jobs, ...items]
        .map((t) => t.id + t.status + (t.queue_rank ?? ""))
        .join(",") +
      "|" +
      JSON.stringify(tags.works) +
      onlyTag;
  if (force || key !== gridKey) {
    stopHover();
    gridKey = key;
    $("#grid").innerHTML =
      jobs.map(jobCard).join("") + items.map(card).join("") ||
      '<div class="empty">这里将展示你的作品<br>在下方输入提示词，或添加参考素材开始创作</div>';
    reveal($("#grid"), 7);
    if (view === "works") $("#more").hidden = items.length >= visible().length;
    bindHover("[data-open]", (el) => {
      const t = historyRows.find((x) => x.id === el.dataset.open);
      return t ? { url: t.result.url, poster: cover(t) } : null;
    });
  }
  jobs.forEach((t) => ($("#job" + t.id).innerHTML = status(t)));
  selectionUI();
  $("#count").textContent = jobs.length;
  timing();
}
$("#search").oninput = $("#filter").onchange = () => gallery(true);
$("#assetSearch").oninput = $("#assetFilter").onchange = () => assetGallery(true);

// ================================================================ 标签
// 作品与素材共用一套标签：标签存在本机 config/tags.json，按 id 关联。
function tagList(scope, id) {
  const list = tags?.[scope]?.[id];
  return Array.isArray(list) ? list : [];
}
function tagChips(scope, id) {
  const list = tagList(scope, id);
  if (!list.length) return "";
  return `<div class="cardTags">${list
    .slice(0, 4)
    .map(
      (t) =>
        `<button type="button" class="tagChip" data-tag="${esc(t)}" data-tag-scope="${scope}">${esc(t)}</button>`,
    )
    .join("")}${list.length > 4 ? `<em>+${list.length - 4}</em>` : ""}</div>`;
}
function allTags(scope) {
  const counts = new Map();
  for (const list of Object.values(tags?.[scope] || {}))
    for (const t of list) counts.set(t, (counts.get(t) || 0) + 1);
  return [...counts].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh"),
  );
}
function tagBar() {
  const bar = $("#tagBar");
  const scope = view === "assets" ? "assets" : "works";
  const list = allTags(scope);
  bar.hidden = !list.length;
  if (!list.length) {
    bar.innerHTML = "";
    return;
  }
  bar.innerHTML =
    `<span class="tagBarLabel">${icon("tag")}标签</span>` +
    list
      .map(
        ([t, n]) =>
          `<button type="button" class="tagChip${onlyTag === t ? " on" : ""}" data-tag="${esc(t)}" data-tag-scope="${scope}" aria-pressed="${onlyTag === t}">${esc(t)}<em>${n}</em></button>`,
      )
      .join("") +
    (onlyTag
      ? `<button type="button" class="tagClear" data-tag="" data-tag-scope="${scope}">清除筛选</button>`
      : "");
}

// ================================================================ 素材列表
// 素材库不再是侧边抽屉，而是和作品一样的画廊；抽屉只留给「选素材」的场景。
const assetFilters = [
  ["", "全部类型"],
  ["image", "图片"],
  ["video", "视频"],
  ["audio", "音频"],
];
function visibleAssets() {
  const q = $("#assetSearch").value.toLowerCase().trim();
  return assets
    .filter((a) => !assetKind || a.kind === assetKind)
    .filter((a) => !onlyTag || tagList("assets", a.id).includes(onlyTag))
    .filter(
      (a) =>
        !q ||
        [a.name, names.assets[a.id] || "", a.tag, ...tagList("assets", a.id)]
          .join(" ")
          .toLowerCase()
          .includes(q),
    )
    .slice()
    .reverse();
}
function assetCard(a) {
  const name = assetName(a);
  const used = referenceTags(refs).has(a.id);
  return `<article class="card assetCard" data-asset="${esc(a.id)}">
    <button class="cover${used ? " cited" : ""}" data-preview-asset="${esc(a.id)}" data-preview-label="${esc(name)}" aria-label="预览 ${esc(name)}">${
      // 缩略图直接用创作栏那一套：图片原图、视频抽帧封面、音频音量图标。
      thumb(a)
    }<span class="badge kindOnly" title="${esc(a.tag.slice(1))}">${kindIcon(a.kind, "kindIcon")}</span></button>
    <div class="quick">
      ${btn("citeAsset", icon("at-sign"), used ? "已在提示词中，再引用一次" : "引用到提示词", "cite")}
      <a download href="${assetUrl(a)}" title="下载素材" aria-label="下载素材">${icon("download")}</a>
      ${ib("deleteAsset", "trash-2", "移入回收站")}
    </div>
    <span class="caption" title="${esc(a.name)}">${esc(name)}</span>
    ${tagChips("assets", a.id)}
  </article>`;
}
function assetGallery(force = false) {
  if (view !== "assets") return;
  const items = visibleAssets();
  const key = [
    items.map((a) => a.id + a.mtime).join(","),
    JSON.stringify(tags.assets),
    JSON.stringify(names.assets),
    onlyTag,
    assetKind,
    $("#assetSearch").value,
    frameMode ? [first, last].join(",") : refs.join(","),
  ].join("|");
  if (!force && key === assetKey) return;
  assetKey = key;
  $("#assetGrid").innerHTML =
    items
      .slice(0, assetLimit)
      .map(assetCard)
      .join("") ||
    '<div class="empty">这里还没有素材<br>点上方上传，或把文件拖进来</div>';
  reveal($("#assetGrid"), 7);
  bindHover("#assetGrid [data-preview-asset]", (el) => {
    const a = asset(el.dataset.previewAsset);
    return a?.kind === "video" ? { url: assetUrl(a), poster: assetCover(a) } : null;
  });
  $("#more").hidden = items.length <= assetLimit;
}
function refreshView(force = true) {
  if (view === "assets") assetGallery(force);
  else gallery(force);
}
function showView(next) {
  view = next === "assets" ? "assets" : "works";
  const onAssets = view === "assets";
  stopHover();
  closeDrawer();
  popup();
  closeTagEditor();
  if (selecting) {
    selecting = false;
    selectedWorks.clear();
  }
  onlyTag = "";
  $("#worksBar").hidden = onAssets;
  $("#assetBar").hidden = !onAssets;
  $("#grid").hidden = onAssets;
  $("#assetGrid").hidden = !onAssets;
  $("#selectionBar").hidden = true;
  all("[data-do=navWorks],[data-do=navAssets]").forEach((b) =>
    b.classList.toggle("active", b.dataset.do === (onAssets ? "navAssets" : "navWorks")),
  );
  $("#galleryScroll").scrollTo(0, 0);
  columns();
  tagBar();
  refreshView(true);
}
function filterByTag(scope, name) {
  const target = scope === "assets" ? "assets" : "works";
  if (view !== target) showView(target);
  onlyTag = onlyTag === name ? "" : name;
  tagBar();
  refreshView(true);
  $("#galleryScroll").scrollTo(0, 0);
}

// ---------------------------- 标签编辑浮层
const tagEditor = document.createElement("div");
tagEditor.id = "tagEditor";
tagEditor.setAttribute("popover", "manual");
tagEditor.setAttribute("role", "dialog");
tagEditor.setAttribute("aria-label", "编辑标签");
document.body.append(tagEditor);
function closeTagEditor() {
  tagAnchor?.setAttribute("aria-expanded", "false");
  tagAnchor = null;
  tagTarget = null;
  tagEditor.innerHTML = "";
  if (tagEditor.matches(":popover-open")) tagEditor.hidePopover();
}
function tagSubject() {
  if (!tagTarget) return "";
  if (tagTarget.scope === "assets") return assetName(asset(tagTarget.id));
  const row = historyRows.find((t) => t.id === tagTarget.id);
  return row ? workName(row) : "";
}
// 弹窗打开时页面其余部分都是 inert 的，浮层必须挂进当前弹窗，否则输入框点不动。
function hostPopover(el) {
  const dialog = all("dialog[open]").at(-1);
  if (dialog) {
    if (!dialog.contains(el)) dialog.append(el);
  } else if (el.parentNode !== document.body) document.body.append(el);
}
function paintTagEditor() {
  if (!tagTarget) return;
  hostPopover(tagEditor);
  const { scope, id } = tagTarget;
  const list = tagList(scope, id);
  const suggest = allTags(scope)
    .filter(([t]) => !list.includes(t))
    .slice(0, 8);
  tagEditor.innerHTML = `
    <div class="tagEditorHead"><strong>标签</strong><small>${esc(tagSubject().slice(0, 28))}</small><button type="button" data-tag-close aria-label="关闭">${icon("x")}</button></div>
    <div class="tagEditorList">${
      list
        .map(
          (t) =>
            `<button type="button" class="tagChip on" data-tag-remove="${esc(t)}" title="移除「${esc(t)}」">${esc(t)}${icon("x")}</button>`,
        )
        .join("") ||
      '<small class="tagEmpty">还没有标签，输入后回车添加</small>'
    }</div>
    <div class="tagEditorInput"><input id="tagField" maxlength="16" placeholder="标签名，回车添加" spellcheck="false" autocomplete="off"><button type="button" class="primary" data-tag-add="">添加</button></div>
    ${suggest.length ? `<div class="tagSuggest"><small>已有标签</small>${suggest.map(([t]) => `<button type="button" class="tagChip" data-tag-add="${esc(t)}">${esc(t)}</button>`).join("")}</div>` : ""}
    <p class="tagHint">标签只存在本机，顶部标签条和搜索框都能直接筛。</p>`;
  positionTagEditor();
  if (!tagEditor.matches(":popover-open")) tagEditor.showPopover();
  tagEditor.querySelector("#tagField")?.focus({ preventScroll: true });
}
function positionTagEditor() {
  if (!tagAnchor) return;
  const r = tagAnchor.getBoundingClientRect();
  const w = Math.min(304, innerWidth - 24);
  tagEditor.style.width = w + "px";
  const h = tagEditor.offsetHeight || 214;
  const left = Math.max(
    12,
    Math.min(innerWidth - w - 12, r.left + r.width / 2 - w / 2),
  );
  const below = r.bottom + 8;
  tagEditor.style.left = left + "px";
  tagEditor.style.top =
    (below + h > innerHeight - 12 ? Math.max(12, r.top - h - 8) : below) + "px";
}
function openTagEditor(scope, id, anchor) {
  if (!id) return;
  closeList();
  popup();
  tagTarget = { scope, id };
  tagAnchor = anchor || null;
  anchor?.setAttribute("aria-expanded", "true");
  paintTagEditor();
}
async function writeTags(list) {
  if (!tagTarget) return;
  const { scope, id } = tagTarget;
  tags = await api("tags", { scope, id, tags: list });
  gridKey = "";
  assetKey = "";
  paintTagEditor();
  tagBar();
  refreshWorkMeta();
  refreshView(true);
}
async function addTag(name) {
  if (!tagTarget) return;
  // 一次可以贴一串：空格、逗号、顿号都当分隔，顺手去掉开头的 #。
  const incoming = String(name || "")
    .split(/[,，、;；\s]+/)
    .map((t) => t.replace(/^#/, "").slice(0, 16))
    .filter(Boolean);
  if (!incoming.length) return;
  const list = [...tagList(tagTarget.scope, tagTarget.id)];
  for (const t of incoming) if (!list.includes(t)) list.push(t);
  if (list.length === tagList(tagTarget.scope, tagTarget.id).length) return;
  if (list.length > 12) throw Error("每条最多 12 个标签");
  await writeTags(list);
}
function removeTag(name) {
  if (!tagTarget) return;
  return writeTags(tagList(tagTarget.scope, tagTarget.id).filter((t) => t !== name));
}
tagEditor.addEventListener("click", (e) => {
  const el = e.target.closest("button");
  if (!el) return;
  if (el.dataset.tagClose !== undefined) return closeTagEditor();
  if (el.dataset.tagRemove) return removeTag(el.dataset.tagRemove);
  if (el.dataset.tagAdd !== undefined)
    return addTag(el.dataset.tagAdd || $("#tagField")?.value);
});
tagEditor.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    return closeTagEditor();
  }
  if (e.key === "Enter" && e.target.id === "tagField") {
    e.preventDefault();
    const value = e.target.value;
    e.target.value = "";
    addTag(value);
  }
});
document.addEventListener(
  "pointerdown",
  (e) => {
    if (!tagTarget || tagEditor.contains(e.target)) return;
    if (e.target.closest("[data-do=tagWork],[data-do=tagAsset]")) return;
    closeTagEditor();
  },
  true,
);

// ================================================================ 改名
// 只改显示用的名字：磁盘上的文件名不动，下载、引用、回收站都不受影响。
const nameEditor = document.createElement("div");
nameEditor.id = "nameEditor";
nameEditor.setAttribute("popover", "manual");
nameEditor.setAttribute("role", "dialog");
nameEditor.setAttribute("aria-label", "重命名");
document.body.append(nameEditor);
function nameDefault(scope, id) {
  if (scope === "assets") return String(asset(id)?.name || "").replace(/\.[^.]+$/, "");
  const row = historyRows.find((t) => t.id === id);
  return row ? title(row.params) : "";
}
function closeNameEditor() {
  nameAnchor?.setAttribute("aria-expanded", "false");
  nameAnchor = null;
  nameTarget = null;
  nameEditor.innerHTML = "";
  if (nameEditor.matches(":popover-open")) nameEditor.hidePopover();
}
function positionNameEditor() {
  if (!nameAnchor) return;
  const r = nameAnchor.getBoundingClientRect();
  const w = Math.min(304, innerWidth - 24);
  nameEditor.style.width = w + "px";
  const h = nameEditor.offsetHeight || 168;
  nameEditor.style.left =
    Math.max(12, Math.min(innerWidth - w - 12, r.left + r.width / 2 - w / 2)) +
    "px";
  const below = r.bottom + 8;
  nameEditor.style.top =
    (below + h > innerHeight - 12 ? Math.max(12, r.top - h - 8) : below) + "px";
}
function paintNameEditor() {
  if (!nameTarget) return;
  hostPopover(nameEditor);
  const { scope, id } = nameTarget;
  const current = names[scope]?.[id] || "";
  const fallback = nameDefault(scope, id);
  nameEditor.innerHTML = `
    <div class="tagEditorHead"><strong>重命名</strong><small>${scope === "assets" ? "素材" : "作品"}</small><button type="button" data-name-close aria-label="关闭">${icon("x")}</button></div>
    <div class="tagEditorInput"><input id="nameField" maxlength="40" placeholder="${esc(fallback)}" value="${esc(current)}" spellcheck="false" autocomplete="off"><button type="button" class="primary" data-name-save="">保存</button></div>
    ${current ? '<div class="nameFoot"><button type="button" class="link" data-name-reset="">恢复默认名字</button></div>' : ""}
    <p class="tagHint">默认：${esc(fallback.slice(0, 24))}${fallback.length > 24 ? "…" : ""}　搜索框能直接搜名字</p>`;
  positionNameEditor();
  if (!nameEditor.matches(":popover-open")) nameEditor.showPopover();
  const field = nameEditor.querySelector("#nameField");
  field?.focus({ preventScroll: true });
  field?.select();
}
function openNameEditor(scope, id, anchor) {
  if (!id) return;
  closeList();
  popup();
  closeTagEditor();
  nameTarget = { scope, id };
  nameAnchor = anchor || null;
  anchor?.setAttribute("aria-expanded", "true");
  paintNameEditor();
}
async function saveName(value) {
  if (!nameTarget) return;
  const { scope, id } = nameTarget;
  const text = String(value || "")
    .split(/\s+/)
    .filter(Boolean)
    .join(" ")
    .slice(0, 40);
  const fallback = nameDefault(scope, id);
  names = await api("names", { scope, id, name: text === fallback ? "" : text });
  gridKey = "";
  assetKey = "";
  closeNameEditor();
  refreshView(true);
  refreshWorkMeta();
  if (drawer === "assets") drawDrawer();
  if (lightbox.open) {
    const next = text || fallback;
    previewItems = previewItems.map((p) =>
      scope === "assets" && p.a.id === id ? { ...p, label: next } : p,
    );
    renderPreview();
  }
  toast(text && text !== fallback ? "已改名为 " + text : "已恢复默认名字");
}
nameEditor.addEventListener("click", (e) => {
  const el = e.target.closest("button");
  if (!el) return;
  if (el.dataset.nameClose !== undefined) return closeNameEditor();
  if (el.dataset.nameReset !== undefined) return saveName("");
  if (el.dataset.nameSave !== undefined)
    return saveName($("#nameField")?.value ?? "");
});
nameEditor.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    return closeNameEditor();
  }
  if (e.key === "Enter" && e.target.id === "nameField") {
    e.preventDefault();
    saveName(e.target.value);
  }
});
document.addEventListener(
  "pointerdown",
  (e) => {
    if (!nameTarget || nameEditor.contains(e.target)) return;
    if (e.target.closest("[data-do=renameWork],[data-do=renameAsset],[data-rename]"))
      return;
    closeNameEditor();
  },
  true,
);

// ================================================================ 引用
// 悬停「引用」= 把这份素材写进提示词；成片会先登记成素材再引用。
function citeIntoPrompt(id) {
  const a = asset(id);
  if (!a) throw Error("素材已不存在");
  if (frameMode) {
    if (a.kind !== "image") throw Error("首尾帧只接受图片，请切回参考生视频再引用");
    let where = "尾帧";
    if (!first) {
      first = id;
      where = "首帧";
    } else if (!last) {
      last = id;
    } else {
      last = id;
    }
    slot = "";
    controls();
    if (view === "assets") assetGallery(true);
    return toast("已填入" + where);
  }
  insertReference(id);
  // 面板开着时不要动创作栏的折叠状态，引用已经写进左栏原稿了。
  if (structureOpen()) {
    if (view === "assets") assetGallery(true);
    return toast("已引用 " + (referenceTags(refs).get(id) || a.tag) + " 到原稿");
  }
  unfoldComposer();
  if (view === "assets") assetGallery(true);
  toast("已引用 " + (referenceTags(refs).get(id) || a.tag) + " 到提示词");
}
async function citeWork(t) {
  if (!t) return;
  if (frameMode) throw Error("首尾帧只接受图片，引用成片请先切回参考生视频");
  const r = await api("assets/from-work", { id: t.id });
  syncAssetList(r.all);
  assetKey = "";
  controls();
  if (view === "assets") {
    assetGallery(true);
    tagBar();
  }
  citeIntoPrompt(r.asset.id);
}
async function uploadToLibrary(files) {
  const made = await upload(files, false);
  if (made?.length) {
    assetKey = "";
    if (view === "assets") assetGallery(true);
    toast("已上传 " + made.length + " 份素材");
  }
  return made;
}
async function removeAsset(id) {
  if (!id) return;
  if (active().some((x) => ids(x.params).includes(id)))
    throw Error("任务正在使用这份素材");
  const before = { text: prompt.value, refs: [...refs], first, last };
  const file =
    asset(id)?.path.replaceAll(String.fromCharCode(92), "/").split("/").pop() ||
    "";
  const result = await api("assets/" + encodeURIComponent(id), null, "DELETE");
  syncAssetList(result.all);
  const after = JSON.stringify([prompt.value, refs, first, last]);
  controls();
  drawDrawer();
  assetKey = "";
  if (view === "assets") assetGallery(true);
  tagBar();
  toast("素材已移入回收站", async () => {
    await changeAsset(file, "restore");
    if (after === JSON.stringify([prompt.value, refs, first, last])) {
      refs = before.refs;
      first = before.first;
      last = before.last;
      prompt.value = before.text;
      controls();
      if (drawer === "assets") drawDrawer();
      if (view === "assets") assetGallery(true);
    }
  });
}

function draft() {
  sessionStorage.setItem(
    "tela.draft",
    JSON.stringify({
      text: prompt.value,
      bindings: bindingsFor(prompt.value),
      refs,
      first,
      last,
      frameMode,
      // 扩写稿和原稿一起存：刷新之后那颗「扩写 / 原稿」按钮还能用。
      plan: aiPlan?.text
        ? { text: aiPlan.text, draft: aiPlan.draft || "", mode: aiPlan.mode || "" }
        : null,
      view: aiView,
    }),
  );
}
function resizePrompt() {
  draft();
  updateReferenceMarkers();
  prompt.classList.toggle("empty", !prompt.value);
  prompt.classList.toggle("large", expanded);
  const clear = $(".promptClear");
  if (clear) clear.disabled = !prompt.value;
  const toggle = $("[data-do=expand]");
  if (toggle.getAttribute("aria-expanded") === String(expanded)) return;
  toggle.setAttribute("aria-expanded", String(expanded));
  toggle.title = expanded ? "收起提示词" : "展开提示词";
  toggle.innerHTML = icon(expanded ? "minimize-2" : "maximize-2");
}
// 提示词结构面板：六段卡片按当前模型映射成 H3 / 即梦 / 通用格式。
// 结构解析与映射核心来自主站 video-prompt-structure.js 与 prompt-image-reference-document.js。
let panelComposer = null; // 面板左栏那枚编辑器，插入素材时认它
const structurePanel = (window.PromptStructurePanel?.create
  ? PromptStructurePanel.create
  : () => ({ open() {}, close() {}, refresh() {}, isOpen: false }))({
  // 面板左栏永远是「原稿」：扩写稿正摆在提示词框里的时候，原稿从 aiPlan 里取，
  // 面板回写也只更新 aiPlan.draft，别把框里正在看的扩写稿冲掉。
  getDraft: () => (aiPlan?.text && aiView !== "draft" ? aiPlan.draft || "" : prompt.value),
  setDraft: (text) => {
    // 原稿只有一份：不管当前显示的是哪份稿子，aiPlan.draft 与提示词框都跟上。
    if (aiPlan?.text) aiPlan.draft = text;
    if (aiPlan?.text && aiView !== "draft") {
      aiChip();
      // 面板里改的原稿也要落盘：不然关掉面板就刷新，原稿会退回上一版。
      draft();
      return;
    }
    prompt.value = text;
    resizePrompt();
  },
  getRefs: () =>
    frameMode
      ? []
      : refs
          .map((id) => {
            const a = asset(id);
            return a ? { id, kind: a.kind, name: a.name, tag: a.tag } : null;
          })
          .filter(Boolean),
  getExpanded: () => aiPlan?.text || "",
  formatFor: () =>
    PromptFormat.formatFor("minimax_h3_local", "minimax-h3", mode()),
  formats: () => PromptFormat.formats,
  // 扩写已经并进结构面板：面板直接调接口、结果落成六段卡片。
  expand: (payload) => requestExpand(payload),
  onAdopt: (text, opts) => adoptExpanded(text, opts),
  loadProviders: () => loadAiConfig(true),
  providers: () => aiConfig?.providers || [],
  getProvider: () => aiProvider,
  setProvider: (slug) => {
    if (slug) aiProvider = slug;
  },
  getPrevious: () => aiPrevious,
  getPreviousDraft: () => aiPreviousDraft,
  onExpanded: (data, meta = {}) => {
    aiPrevious = data.text || "";
    if (meta.draft != null) aiPreviousDraft = String(meta.draft);
  },
  // 「看个例子」：按当前模式填一条能直接改的示例，解决「不知道写什么」。
  sampleBrief: () => {
    const m = mode();
    if (m === "fl2va")
      return "首帧里她站在窗边，尾帧她已经坐到桌前；中间转身走过去，镜头缓慢跟移，下午的侧光，5 秒";
    if (m === "ref2va")
      return "把 @图1 里的产品放在木桌上，一只手从左边伸进来拿起它，镜头绕着它转半圈，环境安静，6 秒";
    return "雨夜的便利店门口，女孩把伞递给淋湿的陌生人，镜头慢慢推近，雨声和远处雷声，5 秒";
  },
  openSetup: () => openAiSetup(),
  // 底栏那颗「参数」：开的就是创作栏同一份 #popup（分辨率/时长/推理质量/声音），
  // 只是临时搬进面板并按按钮定位，扩写完可以直接调参数再「采用并生成」。
  openParams: (anchor) => openPanelParams(anchor),
  paramsLabel: () =>
    [sizePending ? "画幅读取中" : (cfg.size || []).join("×"), secondsLabel(cfg.frames)]
      .filter(Boolean)
      .join(" · "),
  // 面板左栏复用创作栏那套 @ 芯片编辑器，不另写一份。
  createEditor: (host, hooks) =>
    (panelComposer = createMentionEditor(host, hooks)),
  // 面板里的下拉沿用系统样式（listButton + popover 列表），不用浏览器原生 select。
  listButton: (key, items, value, attrs) => listButton(key, items, value, attrs),
  thumb: (id) => (asset(id) ? thumb(asset(id)) : ""),
  // 素材格也复用同一份 referenceTiles()：data-do=remove / sources 都一样，
  // 点击开大图、悬停出 peek、加号弹来源菜单全走全局委托。
  tilesHTML: () => referenceTiles(refs, referenceTags(refs), "remove", "sources"),
  pickFiles: () => $("#files").click(),
  // 面板关闭/切走时把 @ 弹窗搬回创作栏，避免下次在创作栏打 @ 时被顶到面板里。
  restoreMention: () => {
    // 悬停浮层可能挂在面板里，面板一关就得收掉。
    if (peek.matches(":popover-open")) hidePeek();
    if (pop === "mention") popup();
    mountMentionPopup(null);
  },
  toast,
});
function tile(id, label, action) {
  const a = asset(id);
  return `<button type="button" class="tile ${a ? "filled" : ""}" aria-label="${esc(label || "添加素材")}" data-do="${action}" data-id="${id || ""}" title="${esc(a ? "" : label)}">${a ? thumb(a) : icon("plus")}${label ? `<span>${esc(label)}</span>` : ""}</button>`;
}
function referenceTiles(selected, tags, action = "remove", addAction = "assets") {
  return selected.map((id) => tile(id, referenceName(tags.get(id)), action)).join("") +
    tile(null, "", addAction);
}
const modelNames={int4:"INT4 · W4A8",nvfp4:"NVFP4",int8:"INT8"};
function modelKey(){return mode()==="ref2va"?"ref2va":"fl2va"}
// Older running servers serve updated static files before their Python code
// is restarted. Their health endpoint reports readiness per checkpoint.
async function loadModelInventory(config) {
  if (config.installed?.models) return;
  try {
    const health = await api("health");
    const models = {};
    for (const mode of ["fl2va", "ref2va"]) {
      const ck = health.checkpoints?.[mode];
      if (typeof ck?.ready !== "boolean") throw Error("无法读取模型状态");
      if (!ck.ready) models[mode] = [];
      else if (Array.isArray(ck.families)) models[mode] = ck.families;
      else if (ck.file === `minimax-h3-${mode}-nvfp4.safetensors`) models[mode] = ["nvfp4"];
      else throw Error("无法识别旧版模型");
    }
    config.installed = {
      models, missing: [], legacy: true,
      adapters: Object.keys(health.loras || {}).filter(k => health.loras[k].ready),
    };
  } catch (error) {
    console.warn("模型状态读取失败", error);
  }
}
function families(key = modelKey(), inventory = presets?.installed) {
  return inventory?.models?.[key] || [];
}
function activeFamily(key = modelKey(), config = cfg, inventory = presets?.installed) {
  const list = families(key, inventory), selected = config.family[key];
  return list.includes(selected) ? selected : list[0] || "";
}
function sampling(taskMode = mode(), inventory = presets?.installed) {
  const installed = inventory?.adapters || [];
  // 固定顺序 4 步 → 6 步 → 8 步；基础模型不作为常规选项露出。
  const order = ["turbo4", "pika_fl2va", "pika_ref2va", "turbo8"];
  const wanted = taskMode === "ref2va"
    ? [...(inventory?.edit_turbo || []), ...(installed.includes("pika_ref2va") ? ["pika_ref2va"] : [])]
    : (taskMode !== "fl2va" || presets?.pika_lcm ? ["turbo4", "pika_fl2va", "turbo8"] : ["turbo4", "turbo8"])
        .filter((k) => installed.includes(k));
  const list = [...new Set(wanted)].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  // 一个加速模型都没装时才退回基础模型，否则面板里不出现这一项。
  return list.length ? list : ["none"];
}
function modelControls(taskMode = mode(), config = cfg, inventory = presets?.installed) {
  const key = taskMode === "ref2va" ? "ref2va" : "fl2va";
  const family = activeFamily(key, config, inventory);
  const table = presets?.render_profiles?.[key];
  const profile = table && config.renderProfile !== "legacy"
    ? (Object.hasOwn(profiles, config.renderProfile) ? config.renderProfile : "balanced")
    : undefined;
  return {
    key, taskMode, config, inventory, available: families(key, inventory), profile,
    family, options: sampling(taskMode, inventory),
    speed: profile ? table[profile] : config.speed[taskMode],
    fidelity: family !== "nvfp4" ? "fast" : profile ? (profile === "quality" ? "high" : "fast") : config.fidelity,
  };
}
function selectModel({key, taskMode, config}, field, value) {
  if (field === "profile") config.renderProfile = value;
  if (field === "family") config.family[key] = value;
  if (field === "speed") config.speed[taskMode] = value;
  if (field === "precision") config.fidelity = value;
}
function precisionLabel(f,quality){return f==="nvfp4"&&quality==="high"?"NVFP4A8":modelNames[f]||"未安装"}
function quality(){
 if(!presets?.installed)return presets?"状态未知":"检测中";
 if(presets.installed.missing.length)return "缺少组件";
 if(!activeFamily())return "缺少模型";
 const model = modelControls();
 return profiles[model.profile] || speeds[model.speed] || "原参数";
}
function chip(i, label, dropdown = true) {
  return icon(i) + '<span class="chipLabel">' + esc(label) + '</span>' +
    (dropdown ? icon("chevron-down", "chev") : "");
}
function renderGenerationControls(summary, title) {
  const el = $("#params");
  el.innerHTML = chip("sliders-horizontal", summary);
  el.title = title;
}
function controls() {
  if(presets?.installed&&!sampling().includes(cfg.speed[mode()]))cfg.speed[mode()]=sampling()[0];
  resolveSize();
  save("config", cfg);
  $("#inputs").classList.toggle("frames", frameMode);
  $("#inputs").innerHTML = frameMode
    ? tile(first, "首帧", "first") +
      ib("swap", "arrow-left-right", "交换首尾帧") +
      tile(last, "尾帧", "last")
    : referenceTiles(refs, referenceTags(refs), "remove", "sources");
  $("#mode").innerHTML = chip(
    frameMode ? "keyframes" : "reference",
    // 关键帧里只放一张时，模式名跟着变：只放首帧是图生视频、只放尾帧是尾帧到达。
    frameMode
      ? (first && last ? "首尾帧" : first ? "图生视频" : last ? "尾帧" : "首尾帧")
      : "全能参考",
  );
  renderGenerationControls(
    [
      sizePending ? "画幅读取中" : cfg.size.join("×"),
      secondsLabel(cfg.frames),
      quality(),
    ].join(" · "),
    "生成参数 · " + quality(),
  );
  $("#plan").innerHTML =
    icon(
      schedule === "now"
        ? "clock"
        : schedule === "idle"
          ? "moon"
          : "calendar-days",
    ) +
    esc(planLabel()) +
    icon("chevron-down", "chev");
  $("#plan").classList.toggle("on", schedule !== "now");
  paintGenerate();
  paintSeedBar();
  $("#generate").disabled = busy || uploading || sizePending;
  resizePrompt();
  timing();
  // 面板底栏那颗参数按钮读的是同一份 cfg，参数一变就让它跟着改字。
  structurePanel?.refreshParams?.();
}
// 主按钮文案：胶片框 + 播放键，让主操作更像「出片」而不是提交表单。
function paintGenerate() {
  const text =
    (schedule === "now" ? "生成" : "加入队列") + (cfg.batch > 1 ? " ×" + cfg.batch : "");
  $("#generate").innerHTML = `${FILM_PLAY_SVG}<span>${esc(text)}</span>`;
}
/* ---- 面板设计语言：两处面板共用同一套行/分段/说明组件 ---- */
const pCap = (label, tail = "") =>
  `<div class="pCap"><span>${label}</span>${tail ? `<small>${tail}</small>` : ""}</div>`;
const pRow = (label, body) =>
  `<div class="pRow"><span class="pKey">${label}</span><div class="pVal">${body}</div></div>`;
const pField = (label, value) =>
  `<div class="pRow"><span class="pKey">${label}</span><span class="pOut">${value}</span></div>`;
const seg = (items, cls = "") =>
  `<div class="seg${cls ? " " + cls : ""}">` +
  items
    .map(
      ([key, value, label, on, disabled]) =>
        `<button type="button" data-set="${key}" data-v="${value}" aria-pressed="${!!on}"` +
        `${disabled ? " disabled" : ""}>${label}</button>`,
    )
    .join("") +
  `</div>`;

const menu = (a, label) => btn(a, label, "", "menu");

const tiers = ["标清级", "高清级", "高清增强", "全高清级"];
const dimensions = {
  "16:9": [
    [1024, 576],
    [1280, 704],
    [1536, 864],
    [1920, 1056],
  ],
  "9:16": [
    [576, 1024],
    [736, 1312],
    [864, 1536],
    [1056, 1920],
  ],
  "1:1": [
    [768, 768],
    [960, 960],
    [1152, 1152],
    [1440, 1440],
  ],
  "4:3": [
    [896, 672],
    [1024, 768],
    [1280, 960],
    [1664, 1248],
  ],
  "3:4": [
    [672, 896],
    [768, 1024],
    [960, 1280],
    [1248, 1664],
  ],
};
const ratiosByAsset = new Map();
let sizePending = false,
  sizeNote = "";
function readRatio(a) {
  const media =
    a.kind === "video" ? document.createElement("video") : new Image();
  let settled = false;
  const finish = (r) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    ratiosByAsset.set(a.id, r || 0);
    if (a.kind === "video") {
      media.removeAttribute("src");
      media.load();
    }
    controls();
    if (pop === "settings") syncSizeChoices();
  };
  const timer = setTimeout(() => finish(0), 12000);
  media.onerror = () => finish(0);
  media.onload = () => finish(media.naturalWidth / media.naturalHeight);
  media.preload = "metadata";
  media.onloadedmetadata = () => finish(media.videoWidth / media.videoHeight);
  media.src = assetUrl(a);
}
function nearest(r) {
  return Object.keys(dimensions).find((k) => {
    const [w, h] = k.split(":");
    return Math.abs(Math.log(r / (w / h))) < 0.032;
  });
}
function resolveSize() {
  sizePending = false;
  sizeNote = "";
  if (cfg.exact) {
    cfg.size = cfg.exact;
    sizeNote = "沿用原作品尺寸";
    return;
  }
  let aspect = cfg.aspect;
  if (aspect === "智能") {
    const a = (frameMode ? [first, last] : refs)
      .map(asset)
      .find((x) => x && ["image", "video"].includes(x.kind));
    if (a && !ratiosByAsset.has(a.id)) {
      ratiosByAsset.set(a.id, null);
      readRatio(a);
    }
    const r = a ? ratiosByAsset.get(a.id) : 0;
    if (r === null) {
      sizePending = true;
      sizeNote = "读取参考画幅…";
      return;
    }
    aspect = r ? nearest(r) : "16:9";
    sizeNote = r
      ? "跟随 " + (frameMode ? (a.id === first ? "首帧" : "尾帧") : referenceName(referenceTags(refs).get(a.id))) + (aspect ? " · " + aspect : "")
      : a
        ? "无法读取画幅，使用 16:9"
        : "无画面参考 · 16:9";
    if (!aspect) {
      const area = [590000, 920000, 1330000, 2030000][cfg.tier];
      const scale = Math.min(Math.sqrt(area / r), 4096 / Math.max(1, r));
      cfg.size = [scale * r, scale].map((n) =>
        Math.max(32, Math.round(n / 32) * 32),
      );
      return;
    }
  }
  cfg.size = dimensions[aspect][cfg.tier];
}
function syncSizeChoices() {
  for (const button of all('#popup [data-set="aspect"], #popup [data-set="tier"]')) {
    const { set, v } = button.dataset;
    const selected = set === "aspect" ? cfg.aspect === v : !cfg.exact && cfg.tier === +v;
    button.classList.toggle("on", selected);
    button.setAttribute("aria-pressed", String(selected));
  }
  const note = $("#popup .sizeNote");
  if (note) note.textContent = sizePending ? "读取中…" : (cfg.size || []).join(" × ") + " px";
}

function sizePanel() {
  const shape = (w, h) => {
    const s = 14 / Math.max(w, h);
    return `<span class="shape"><b style="width:${(w * s).toFixed(1)}px;height:${(h * s).toFixed(1)}px"></b></span>`;
  };
  const ratio = seg(
    [
      ["aspect", "智能", `<span class="shape">${icon("sparkles")}</span>智能`, cfg.aspect === "智能"],
      ...Object.keys(dimensions).map((r) => {
        const [w, h] = r.split(":").map(Number);
        return ["aspect", r, shape(w, h) + r, cfg.aspect === r];
      }),
    ],
    "wrap",
  );
  return (
    pRow("比例", ratio) +
    pRow(
      "输出尺寸",
      seg(tiers.map((v, i) => ["tier", i, v, !cfg.exact && cfg.tier === i])),
    ) +
    pField("分辨率", `<span class="sizeNote" id="sizeValue">${esc((cfg.size || []).join(" × "))} px</span>`)
  );
}

// 时长档位必须落在服务端的合法网格上（17k+5），否则提交后会被向上吸附。
const stops = Array.from({ length: 36 }, (_, i) => 5 + 17 * i);
function secondsLabel(n) {
  // 与 tela_runner.frames_to_seconds 保持一致：时长按 (帧数 - 1) / 24 计算。
  return Number(((n - 1) / 24).toFixed(1)) + " 秒";
}
function timePanel() {
  const idx = nearestStop(cfg.frames);
  cfg.frames = stops[idx]; // 数字与滑杆用同一个值，不再各说各话
  const text = secondsLabel(cfg.frames),
    // 刻度按「档位下标」定位，不再用 space-between 平均分：
    // 0 / 12 / 23 / 35 在 36 档上并不等距，均分会和滑块对不上。
    tick = [0, 12, 23, stops.length - 1],
    last = stops.length - 1,
    // 滑块圆心离两端各 8.5px：用「百分比 + 像素补偿」表示，避免 calc 里做乘法
    // （Chrome 不支持 calc 的 * /，写了会整条 left 失效，刻度就退回均分）。
    at = (i) => {
      const p = i / last;
      return `left:calc(${(100 * p).toFixed(3)}% + ${(8.5 - 17 * p).toFixed(2)}px)`;
    };
  return (
    `<div class="pRow"><span class="pKey">时长</span><div class="pVal">` +
    `<div class="durStepper"><button type="button" data-duration-step="-1" title="缩短" aria-label="缩短">−</button>` +
    `<output id="seconds">${text}</output>` +
    `<button type="button" data-duration-step="1" title="延长" aria-label="延长">＋</button></div></div></div>` +
    `<div class="pRangeWrap"><input class="pRange" type="range" id="durationSlider" min="0" max="${last}" step="1" value="${idx}" aria-label="视频时长" aria-valuetext="${text}">` +
    `<div class="pTicks">${tick.map((i) => `<button type="button" data-seconds="${stops[i]}" style="${at(i)}">${secondsLabel(stops[i])}</button>`).join("")}</div></div>`
  );
}
// 旧配置可能存着不在网格上的帧数（例如 5 秒的 120 帧），吸附到最近档位，
// 否则 indexOf 返回 -1，滑杆停在最左而数字显示别的秒数。
function nearestStop(frames) {
  const found = stops.indexOf(frames);
  if (found >= 0) return found;
  return stops.reduce(
    (best, value, i) => (Math.abs(value - frames) < Math.abs(stops[best] - frames) ? i : best),
    0,
  );
}
function durationIndex(i) {
  cfg.frames = stops[Math.max(0, Math.min(stops.length - 1, i))];
  const slider = $("#durationSlider");
  slider.value = stops.indexOf(cfg.frames);
  slider.setAttribute("aria-valuetext", secondsLabel(cfg.frames));
  $("#seconds").textContent = secondsLabel(cfg.frames);
  paintRange(slider);
  controls();
}

function audioPanel() {
  const on = cfg.audio !== "none";
  return pRow(
    "声音",
    seg([
      ["audio", "none", "静音", !on],
      ["audio", "generate", "生成声音", on],
    ]),
  );
}
function syncAudioChoices(root = $("#popup")) {
  for (const button of root.querySelectorAll('[data-set="audio"]')) {
    const on = (cfg.audio === "none") === (button.dataset.v === "none");
    button.classList.toggle("on", on);
    button.setAttribute("aria-pressed", String(on));
  }
}

function qualityOptions(label, key, current, choices) {
  return pRow(
    label,
    seg(choices.map(([value, title, , disabled]) => [key, value, title, value === current, disabled])),
  );
}
function profileHint({profile, speed}) {
  if (!profile) return "沿用原任务参数，选择画质后切换为自动设置";
  const preferred = {preview: "turbo4", balanced: "pika_" + modelKey(), quality: "turbo8"};
  if (speed !== preferred[profile])
    return "本机缺少首选采样权重，改用" + (speeds[speed] || "基础模型");
  return {
    preview: "先看构图和动作，参考细节可能有变化",
    balanced: "兼顾速度和细节，适合日常生成",
    quality: "优先保留细节，生成时间较长",
  }[profile];
}
function qualityPanel(state = modelControls()) {
  const {family, available, options, speed, fidelity, key, inventory} = state;
  if (!inventory) return pField("主模型", "未读取到模型状态，请重启工作台");
  const engine = key === "ref2va" ? "Ref2VA" : "FL2VA";
  if (inventory.missing.length) return pField("主模型", "缺少公共组件，请运行安装助手");
  if (!family) return pField("主模型", `需要 ${engine}，请先安装该模型`);
  if (presets.render_profiles) {
    return qualityOptions("画质", "profile", state.profile, Object.entries(profiles)) +
      `<div class="profileHint" role="status"><span>${profileHint(state)}</span>。切换档位可能改变运镜。<br>开跑时按时长、分辨率和可用显存自动调整。</div>`;
  }
  const model =
    available.length === 1
      ? pField("主模型", `${engine} · ${modelNames[family]}`)
      : qualityOptions("主模型", "family", family, available.map((f) => [f, modelNames[f]]));
  const sampler = qualityOptions(
    "采样方案",
    "speed",
    speed,
    options.map((k) => [k, speeds[k]]),
  );
  const precision = available.includes("nvfp4")
    ? qualityOptions("精度", "precision", fidelity, [
        ["fast", "速度优先"],
        ["high", "更高精度"],
      ])
    : "";
  // 主模型是只读信息，放在这一段的最后，先给能调的参数。
  return sampler + precision + model;
}

function syncQualityChoices(root = $("#popup"), state = modelControls()) {
  const {family, speed, fidelity, profile} = state;
  const hint = root.querySelector(".profileHint span");
  if (hint) hint.textContent = profileHint(state);
  const selected = {family, speed, profile, precision: family === "nvfp4" ? fidelity : null};
  for (const button of root.querySelectorAll(".seg [data-set]")) {
    const {set, v} = button.dataset;
    if (!(set in selected)) continue;
    button.setAttribute("aria-pressed", String(selected[set] === v));
    button.disabled = set === "precision" && family !== "nvfp4";
  }
}
function seedSection() {
  const m = seedModeValue(), fixed = m === "fixed";
  return pRow(
    "随机种子",
    seg([
      ["seedMode", "fixed", "固定", fixed],
      ["seedMode", "random", "随机", !fixed],
    ], "seedSeg") +
      `<div class="seedField">` +
      `<input id="seed" type="number" min="0" max="2147483647" inputmode="numeric"` +
      `${fixed ? "" : " disabled"} placeholder="${fixed ? "0 – 2147483647" : "每次随机"}"` +
      ` value="${esc(fixed ? cfg.seed || "" : "")}">` +
      `<button type="button" class="seedDice" data-do="random" title="换一个种子" aria-label="换一个种子">${DICE_SVG}</button>` +
      `</div>`,
  );
}
// 一次最多排 4 条，按提交顺序依次生成。
const BATCH_MAX = 4;
function batchRow() {
  const n = cfg.batch;
  return pRow(
    "生成数量",
    `<div class="durStepper batchStepper">` +
      `<button type="button" data-batch-step="-1" title="减少" aria-label="减少"${n <= 1 ? " disabled" : ""}>−</button>` +
      `<output id="batch">${n}</output>` +
      `<button type="button" data-batch-step="1" title="增加" aria-label="增加"${n >= BATCH_MAX ? " disabled" : ""}>＋</button>` +
      `</div>`,
  );
}
function batchStep(delta) {
  const next = Math.max(1, Math.min(BATCH_MAX, cfg.batch + delta));
  if (next === cfg.batch) return;
  cfg.batch = next;
  const out = $("#batch");
  if (out) out.textContent = String(next);
  const dec = $('[data-batch-step="-1"]'),
    inc = $('[data-batch-step="1"]');
  if (dec) dec.disabled = next <= 1;
  if (inc) inc.disabled = next >= BATCH_MAX;
  paintGenerate();
  timing();
  save("config", cfg);
}

// ---- 种子：提示词区的一枚开关 + 最近用过的种子 ----
// 每次任务提交后服务端都会把实际用的种子写进 params.seed，
// 所以「最近种子」直接取历史作品即可，不需要另存一份。
function seedHistoryRows(limit = 12) {
  const seen = new Set(),
    rows = [];
  for (const t of [...tasks, ...historyRows]) {
    const seed = t?.params?.seed;
    if (!(seed >= 0) || seen.has(seed)) continue;
    if (!t.result?.url && !t.output_available) continue;
    seen.add(seed);
    rows.push(t);
    if (rows.length >= limit) break;
  }
  return rows;
}
function seedHistoryPanel() {
  const rows = seedHistoryRows();
  if (!rows.length)
    return `<p class="seedEmpty">还没有生成过的种子。生成几条后，这里会按时间列出每一版用的种子，点一下就能锁定它再试。</p>`;
  return (
    `<div class="seedList">` +
    rows
      .map((t) => {
        const seed = t.params.seed,
          on = seedModeValue() === "fixed" && String(cfg.seed) === String(seed);
        return (
          `<button type="button" class="seedItem${on ? " on" : ""}" data-seed-use="${seed}">` +
          (t.result?.url ? `<img src="${cover(t)}" alt="" loading="lazy">` : "") +
          `<span class="seedText"><b>种子 ${esc(seed)}</b><small>${esc(title(t.params) || "未记录提示词")}</small></span>` +
          `<span class="seedWhen">${esc(date(t.created).replace(/^\d{4}\//, "").slice(0, 11))}</span>` +
          `</button>`
        );
      })
      .join("") +
    `</div>`
  );
}
function pinSeed(seed) {
  cfg.seed = String(seed);
  cfg.seedMode = "fixed";
  save("config", cfg);
  controls();
  if (pop) popup();
  toast("已锁定种子 " + seed + " · 提示词不变再生成一次就能复现这一版");
}
function seedToggle() {
  if (seedModeValue() === "fixed") {
    cfg.seedMode = "random";
    save("config", cfg);
    controls();
    toast("已切回随机种子");
    return;
  }
  // 切到固定时优先接住「最近一版实际用过的种子」，直接可复现。
  const recent = seedHistoryRows(1)[0]?.params.seed;
  cfg.seed = String(recent ?? newSeed());
  cfg.seedMode = "fixed";
  save("config", cfg);
  controls();
  toast(
    recent == null
      ? "已锁定种子 " + cfg.seed
      : "已锁定最近一版的种子 " + cfg.seed,
  );
}
function paintSeedBar() {
  const toggle = $("#seedToggle");
  if (!toggle) return;
  const fixed = seedModeValue() === "fixed";
  const n = seedHistoryRows(99).length;
  const key = [fixed, cfg.seed, n].join("|");
  if (key === paintSeedBar.key) return;
  paintSeedBar.key = key;
  // 文案固定成同样长度，切换模式时按钮宽度不变，布局不跳
  toggle.innerHTML = DICE_SVG + `<span>${fixed ? "固定种子" : "随机种子"}</span>`;
  toggle.classList.toggle("on", fixed);
  toggle.title = fixed
    ? "固定种子 " + (cfg.seed || "") + " · 点一下切回随机"
    : "每次生成都是随机种子 · 点一下锁定最近一版的种子";
  toggle.setAttribute("aria-pressed", String(fixed));
  const history = $("#seedHistory");
  if (history) {
    history.innerHTML = HISTORY_SVG + `<span>最近种子</span>`;
    history.title = n
      ? "从最近 " + n + " 个种子中挑一个来复现"
      : "生成作品后可以在这里挑种子";
  }
}
function popup(name = "", keep = false, anchor = keep ? popupAnchor : null) {
  if (name) $("#toast").hidden = true;
  const box = $("#popup"),
    top = keep ? box.scrollTop : 0;
  const previous = pop;
  sourceHide();
  popupAnchor?.setAttribute("aria-expanded", "false");
  pop = name;
  popupAnchor = name ? anchor : null;
  popupAnchor?.setAttribute("aria-expanded", "true");
  const animate = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  const folded = { opacity: 0, transform: "translateY(12px) scale(.985)" };
  const open = { opacity: 1, transform: "translateY(0) scale(1)" };
  box.getAnimations().forEach((a) => a.cancel());
  box.inert = !name;
  if (!name) {
    const hide = () => {
      if (!pop) {
        box.hidden = true;
        box.replaceChildren();
      }
    };
    if (previous && animate) {
      box.animate([open, folded], {
        duration: 135,
        easing: "ease-in",
      }).onfinish = hide;
      // 后台标签页会节流动画（currentTime 停在 0），onfinish 永远不来，
      // 收起的浮层就一直挡在那儿——补一个兜底，别把面板糊死。
      setTimeout(hide, 240);
    } else hide();
    return;
  }
  box.hidden = false;
  if (!keep && animate)
    box.animate([folded, open], {
      duration: 215,
      easing: "cubic-bezier(.2,.8,.2,1)",
    });
  box.className =
    name === "mention"
      ? "compact mentionPanel"
      : name === "mode"
        ? "compact"
        : name === "seeds"
          ? "seedsPanel"
          : name
            ? "paramsPanel"
            : "";
  if (name === "mention") {
    const tags = referenceTags(refs);
    // @ 只列创作栏里真正已经上传的素材（refs 顺序就是「图1 / 视频1 / 图2…」的顺序）。
    // 素材库里没放进来的东西一律不进这个列表，否则点了也不知道引用的是哪张，
    // 想从库里挑素材走底部的「其他来源」。
    const attached = refs.map(asset).filter(Boolean);
    box.innerHTML =
      `<div class="mentionList">` +
      (attached
        .map((a) => {
          // 名字优先用创作栏里的「图1 / 视频1」，其次自定义名，最后退回素材编号。
          const label = tags.get(a.id) || names.assets[a.id] || a.tag;
          return `<button class="menu mentionItem" data-mention="${esc(a.id)}" title="${esc(assetName(a))}">${thumb(a)}<span class="mentionName">${esc(label)}</span>${kindIcon(a.kind, "mentionKind")}</button>`;
        })
        .join("") ||
        `<div class="mentionEmpty">${icon("folder-open")}<span>还没上传素材，用下方「其他来源」添加</span></div>`) +
      `</div>` +
      `<button type="button" class="menu mentionMore" data-source="more">${icon("folder-open", "mentionSourceIcon")}<span>其他来源</span><span class="grow"></span>${icon("chevron-right", "chev")}</button>`;
  } else if (name === "seeds")
    box.innerHTML =
      `<div class="bar"><h2>最近种子</h2><span class="grow"></span>${ib("dismiss", "x", "收起")}</div>` +
      seedHistoryPanel();
  else
    box.innerHTML =
      `<div class="bar" style="padding:0 0 4px"><h2>生成参数</h2><span class="grow"></span>${btn("reset", "恢复默认", "", "link")}${ib("dismiss", "x", "收起")}</div>` +
      `<div class="pSection">${qualityPanel()}</div>` +
      `<div class="pSection">${pCap("画面")}${sizePanel()}${timePanel()}</div>` +
      `<div class="pSection">${pCap("输出")}${audioPanel()}${batchRow()}${seedSection()}</div>`;
  // 面板（dialog）里开参数：把 #popup 搬进 dialog 并按按钮定位。
  // 注意要在 className 被重写之后再搬，否则 inPanel 会被清掉。
  if (popupAnchor) mountPopup(popupAnchor, { anchored: pop === "settings" });
  else applyPopupHome();
  box.classList.toggle("aboveControl", Boolean(popupAnchor));
  syncQualityChoices();
  syncAudioChoices();
  positionComposerMenus();
  box.querySelectorAll("input[type=range]").forEach(paintRange);
  box.scrollTop = top;
}

function placeAboveControl(surface, anchor, bounds = { left: 0, bottom: innerHeight }) {
  // 窄屏（手机）上先把面板宽度收进视口，否则右侧一整列按钮会被裁掉。
  surface.style.width = "";
  const room = innerWidth - 16;
  let panelWidth = surface.offsetWidth;
  if (panelWidth > room) {
    surface.style.width = room + "px";
    panelWidth = room;
  }
  const { left, top, width } = anchor.getBoundingClientRect();
  const centered = left + (width - panelWidth) / 2;
  const x = Math.max(8, Math.min(innerWidth - panelWidth - 8, centered));
  surface.style.setProperty("--control-left", x - bounds.left + "px");
  surface.style.setProperty("--control-bottom", bounds.bottom - top + 8 + "px");
  surface.style.setProperty("--control-height", top - 16 + "px");
}

// 面板（dialog）里的锚定浮层：坐标要按 dialog 算 —— #popup 已经搬进 dialog，
// 绝对定位以 dialog 的 padding box 为准，用视口坐标会整块飘到面板外面去。
function placeInPanel(surface, anchor, dialog) {
  const box = dialog.getBoundingClientRect();
  const r = anchor.getBoundingClientRect();
  const room = Math.max(220, box.width - 24);
  const width = Math.min(560, room);
  surface.style.width = width + "px";
  const left = Math.max(10, Math.min(box.width - width - 10, r.left - box.left + r.width / 2 - width / 2));
  surface.style.setProperty("--control-left", left + "px");
  surface.style.setProperty("--control-bottom", box.bottom - r.top + 9 + "px");
  // 只向上要空间：浮层必须收在 dialog 里，不能被裁掉一半。
  surface.style.setProperty("--control-height", Math.max(200, r.top - box.top - 16) + "px");
}

function positionComposerMenus() {
  if (popupAnchor) {
    const dialog = popupAnchor.closest("dialog");
    if (dialog) placeInPanel($("#popup"), popupAnchor, dialog);
    else placeAboveControl($("#popup"), popupAnchor, $("#dock").getBoundingClientRect());
  }
  if (planner.open && plannerAnchor) placeAboveControl(planner, plannerAnchor);
}
window.addEventListener("resize", positionComposerMenus);
new ResizeObserver(positionComposerMenus).observe($("#dock"));
// 创作栏和面板共用这一个入口：同一个按钮再点一次就收起来。
function openPanelParams(anchor) {
  if (!anchor) return popup("settings", true);
  popup(pop === "settings" && popupAnchor === anchor ? "" : "settings", false, anchor);
}
function setSize(w, h) {
  cfg.aspect = nearest(w / h) || "智能";
  const i =
    dimensions[cfg.aspect]?.findIndex(([a, b]) => a === w && b === h) ?? -1;
  cfg.tier = i < 0 ? 1 : i;
  cfg.exact = i < 0 ? [w, h] : null;
}
function setChoice(k, v) {
  if (k === "seedMode") {
    cfg.seedMode = v === "fixed" ? "fixed" : "random";
    // 切到需要「当前种子」的模式时，没有值就先摇一个，免得第一发生成还是随机。
    if (cfg.seedMode !== "random" && cfg.seed === "") cfg.seed = String(newSeed());
    save("config", cfg);
    controls();
    popup("settings", true);
    return;
  }
  if (k === "aspect" || k === "tier") {
    cfg.exact = null;
    if (k === "aspect") cfg.aspect = v;
    else cfg.tier = Number(v);
  }

  if (k === "frames") cfg.frames = +v;
  if (k === "audio") cfg.audio = v === "none" ? "none" : "generate";
  if (["family", "speed", "precision", "profile"].includes(k)) {
    selectModel(modelControls(), k, v);
    controls();
    syncQualityChoices();
    return;
  }
  controls();
  if (pop === "settings") { syncSizeChoices(); syncAudioChoices(); }
  else popup();
}
function changeEditReference(opt, id, next = null) {
  const index = opt.refs.indexOf(id);
  if (index < 0 || next === id) return;
  if (next && opt.refs.includes(next)) throw Error("该素材已在使用");
  if (next && asset(next)?.kind !== asset(id)?.kind) throw Error("请选择同类型素材");
  const tag = editTag(opt, id);
  if (next) {
    opt.refs[index] = next;
    opt.bindings[tag] = next;
  } else {
    opt.refs.splice(index, 1);
    opt.text = (opt.text || "").replace(tagPattern, (t) => t === tag ? "" : t);
    if (!opt.text.trim()) opt.text = "";
    delete opt.bindings[tag];
  }
  if (continuationInfo?.opt === opt) editStory.value = opt.text;
}
function editingAssets(){return continuationDialog.open && drawer==="assets"}
function pick(id) {
  if(editingAssets()){
    const {opt}=continuationSettings();
    if(replacing){changeEditReference(opt,replacing,id);closeDrawer();updateContinuation();return}
    if(editMentionPending){
      closeDrawer();
      return insertEditTag(id);
    }
    if(opt.refs.includes(id)) changeEditReference(opt,id);
    else addReference(opt,id);
    drawDrawer();
    updateContinuation();
    return;
  }
  if (replacing) return replaceReference(replacing, id);
  if (frameMode) {
    if (asset(id)?.kind !== "image") throw Error("首尾帧需要图片");
    if (slot === "last" || (!slot && first)) last = id;
    else first = id;
    slot = "";
    closeDrawer();
  } else {
    if (refs.includes(id)) removeReference(id);
    else refs.push(id);
    if (drawer === "assets") drawDrawer();
  }
  controls();
}

let uploading = false;
const accepts =
  /\.(png|jpe?g|webp|bmp|mp4|mov|mkv|webm|avi|wav|mp3|flac|m4a|ogg)$/i;
function hint(message) {
  $("#dropHint").textContent = message;
  const label = $("#uploadLabel");
  if (label) label.textContent = message || "拖入素材或点击上传";
}
function sendFiles(form, count) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/assets");
    xhr.responseType = "json";
    xhr.upload.onprogress = (e) =>
      hint(
        "正在上传 " +
          count +
          " 个素材" +
          (e.lengthComputable
            ? " · " + Math.round((e.loaded / e.total) * 100) + "%"
            : ""),
      );
    xhr.onload = () =>
      xhr.status === 200
        ? resolve(xhr.response)
        : reject(Error(xhr.response?.detail || "上传失败，请重试"));
    xhr.onerror = xhr.onabort = () => reject(Error("上传中断，请检查连接"));
    xhr.send(form);
  });
}
async function upload(files, select = true, target = slot) {
  if (!files.length) return [];
  if (select) unfoldComposer();
  if (replacing && files.length !== 1) throw Error("替换时请选择一份素材");
  const replaceTarget = replacing;
  if (
    replaceTarget &&
    files[0].type &&
    files[0].type.split("/")[0] !== asset(replaceTarget)?.kind
  )
    throw Error("请选择同类型素材");
  if (uploading) throw Error("请等待当前上传完成");
  const invalid = files.find((f) => !accepts.test(f.name) || !f.size);
  if (invalid) throw Error("文件为空或格式不支持：" + invalid.name);
  if (
    select &&
    frameMode &&
    files.some(
      (f) =>
        !/^image\//.test(f.type) && !/\.(png|jpe?g|webp|bmp)$/i.test(f.name),
    )
  )
    throw Error("首尾帧只接受图片");
  const form = new FormData();
  for (const f of files) form.append("files", f);
  uploading = true;
  document.body.classList.add("uploading");
  hint("准备上传 " + files.length + " 个素材…");
  $("#generate").disabled = true;
  try {
    const r = await sendFiles(form, files.length);
    syncAssetList(r.all);
    if (select && replaceTarget) {
      replaceReference(replaceTarget, r.assets[0].id);
      return r.assets;
    } else if (select && frameMode) {
      const keys = target
        ? [target]
        : [...(!first ? ["first"] : []), ...(!last ? ["last"] : [])];
      if (!keys.length) keys.push("last");
      keys.forEach((k, i) => {
        if (!r.assets[i]) return;
        if (k === "first") first = r.assets[i].id;
        else last = r.assets[i].id;
      });
      if (drawer === "assets") closeDrawer();
      toast(
        "已填入 " +
          Math.min(keys.length, r.assets.length) +
          " 个帧位" +
          (r.assets.length > keys.length ? "，其余已存入素材库" : ""),
      );
    } else if (select) {
      refs.push(...r.assets.map((a) => a.id));
      toast("已添加 " + r.assets.length + " 个参考素材");
    }
    if (drawer === "assets") {
      drawDrawer();
      $("#drawerBody").scrollTop = 0;
    }
    // 面板里也能上传素材：传完刷新左栏的素材条与引用标签。
    structurePanel?.refresh?.();
    return r.assets;
  } finally {
    uploading = false;
    document.body.classList.remove("uploading");
    hint("");
    controls();
  }
}

function closeDrawer() {
  replacing = "";
  if ($("#drawer").contains($("#toast"))) document.body.append($("#toast"));
  if($("#drawer").contains($("#files"))) document.body.append($("#files"));
  $("#drawer").close();
  drawer = "";
  slot = "";
}
let lanShare;

function lanShareContents() {
  const shell = (state, on, body, toggle = true) =>
    `<section class="lanCard" aria-label="局域网接入"><div class="lanHead"><div class="lanTitle"><h3>局域网接入</h3><small class="lanState" data-on="${on}">${state}</small></div>${
      toggle
        ? `<button type="button" role="switch" class="lanToggle" aria-checked="${on}" aria-label="局域网访问" title="${on ? "关闭局域网访问" : "开启局域网访问"}" data-do="lanToggle"></button>`
        : ""
    }</div>${body}</section>`;
  if (!lanShare) return shell("正在读取…", false, '<div class="lanBody"><p class="lanNote">正在检查网卡状态…</p></div>', false);
  if (lanShare.error)
    return shell("无法读取状态", false, `<div class="lanBody"><p class="lanNote">暂时读不到局域网状态，请确认后台仍在运行。</p><div class="between"><button type="button" class="lanRetry" data-do="lanRetry">重新读取</button></div></div>`);
  const on = !!lanShare.mode && lanShare.mode !== "local";
  if (!on)
    return shell("未开启", false, `<div class="lanBody"><p class="lanHint">开启后，同一网络的电脑和手机用下面这个地址直接打开工作台，不用装任何东西。</p><p class="lanNote">工作台没有账号鉴权，请在可信网络内使用，不要映射到公网。</p></div>`);
  const state = lanShare.shared ? "主站共享" : "已开启";
  const items = (lanShare.addresses || [])
    .map(address => `<li class="lanItem"><input class="lanAddr" readonly aria-label="工作台局域网地址" value="${esc(address)}"><button type="button" class="lanCopy" data-do="copyLanAddress">复制链接</button></li>`)
    .join("");
  const share = `<div class="lanShareRow"><p>让主站（另一套系统）用这个地址调用这台电脑的算力</p><button type="button" role="switch" class="lanToggle" aria-checked="${!!lanShare.shared}" aria-label="主站共享" title="${lanShare.shared ? "关闭主站共享" : "开启主站共享"}" data-do="lanShareToggle"></button></div>`;
  const body = items
    ? `<div class="lanBody"><p class="lanHint">把这个链接发给同一网络的人，浏览器打开即可使用。</p><ul class="lanList">${items}</ul>${share}<p class="lanNote">${lanShare.shared ? "主站共享已开启，主站接口不再要求密钥。" : "主站共享关闭时，主站接口需要本机密钥。"}工作台没有账号鉴权，请勿映射到公网。</p></div>`
    : `<div class="lanBody"><p class="lanNote">已开启局域网访问，但这台机器的网卡地址暂时连不上服务。请检查网线或 Wi-Fi 后点重新读取。</p><div class="between"><button type="button" class="lanRetry" data-do="lanRetry">重新读取</button></div></div>`;
  return shell(state, true, body);
}

// 就地改写旧节点：结构一致时只更新属性与文本，不重建元素，卡片就不会整块重绘闪一下。
function syncTree(oldNode, newNode) {
  if (!oldNode || oldNode.nodeName !== newNode.nodeName) {
    if (oldNode) oldNode.replaceWith(newNode);
    return;
  }
  if (oldNode.nodeType === 3) {
    if (oldNode.nodeValue !== newNode.nodeValue) oldNode.nodeValue = newNode.nodeValue;
    return;
  }
  for (const a of [...oldNode.attributes]) if (!newNode.hasAttribute(a.name)) oldNode.removeAttribute(a.name);
  for (const a of [...newNode.attributes]) if (oldNode.getAttribute(a.name) !== a.value) oldNode.setAttribute(a.name, a.value);
  const before = [...oldNode.childNodes], after = [...newNode.childNodes];
  if (before.length !== after.length) { oldNode.replaceChildren(...after); return; }
  after.forEach((kid, i) => syncTree(before[i], kid));
}

function paintLanShare() {
  const panel = $('#lanShare');
  if (!panel) return;
  const box = document.createElement("div");
  box.innerHTML = lanShareContents();
  const next = box.firstElementChild;
  if (!next) return;
  const card = panel.firstElementChild;
  if (card) syncTree(card, next);
  else panel.replaceChildren(next);
}

// 局域网状态有缓存：一分钟内重复打开设置不再打接口，网卡地址变了（换 Wi-Fi、插网线）
// 过期后才会静默拉一次就地更新，过程中不改卡片结构，所以看不到「重新读取」的动静。
let lanFetchedAt = 0;
let lanPending = null;
const LAN_TTL = 60000;

async function readLanShare(force = false) {
  if (!force && lanShare && !lanShare.error && Date.now() - lanFetchedAt < LAN_TTL) {
    paintLanShare();
    return;
  }
  if (lanPending) await lanPending;
  lanPending = api("lan-share").then(
    (data) => { lanShare = data; },
    () => { lanShare = { error: true }; },
  );
  await lanPending;
  lanPending = null;
  lanFetchedAt = Date.now();
  paintLanShare();
}

// 局域网开关与主站共享都即时生效：只改运行期状态，不再重启后台。
// 唯一例外是「以本机模式启动后第一次开放局域网」，那需要换监听地址，接口会返回 restarting。
// 切换全程不动界面：不插「正在读取…」中间态、也不预先拨动开关，等接口回来一次更新，
// 失败（比如队列正在生成）时开关就停在原位，不会出现「拨过去又弹回」的抖动。
let lanBusy = false;

async function switchLanMode(mode) {
  if (lanBusy) return;
  lanBusy = true;
  const card = $('#lanShare')?.querySelector('.lanCard');
  if (card) card.dataset.busy = "1";
  let result;
  try {
    result = await api('lan-mode', { mode });
  } catch (e) {
    if (card) card.removeAttribute("data-busy");
    lanBusy = false;
    toast(e.message);
    return;
  }
  if (result && result.restarting) {
    lanBusy = false;
    toast("正在重新绑定端口，稍等几秒…");
    sessionStorage.setItem("studio.reopenPrefs", "1");
    for (let i = 0; i < 60; i++) {
      await new Promise(r => setTimeout(r, 800));
      try {
        await api('queue/state');
        location.reload();
        return;
      } catch {}
    }
    toast("后台没有按时恢复，请手动运行 start.bat 后刷新页面");
    return;
  }
  if (card) card.removeAttribute("data-busy");
  await readLanShare(true);
  lanBusy = false;
  toast(mode === "local" ? "局域网访问已关闭" : mode === "lan-share" ? "主站共享已开启" : "主站共享已关闭");
}

function openDrawer(k) {
  stopHover();
  popup();
  drawer = k;
  if(editingAssets()) $("#drawer").append($("#files"));
  drawDrawer();
  $("#drawer").showModal();
  if (k === 'prefs') void readLanShare();
}
function drawDrawer() {
  const editing = editingAssets();
  const opt = editing ? continuationSettings().opt : null;
  const selected = opt?.refs || refs;
  const frames = !editing && frameMode;
  const tags = editing ? editReferenceTags(opt) : referenceTags(frames ? [first, last] : selected);
  $("#drawerTitle").textContent = {
    assets: replacing ? "替换 " + referenceName(tags.get(replacing)) : "素材库",
    queue: "任务列表",
    prefs: "工作台设置",
    trash: "回收站",
  }[drawer];
  let html = "";
  if (drawer === "assets")
    html =
      `<div class="assetTools"><button class="dropZone" data-do="upload">${icon("upload")}<strong id="uploadLabel">拖入素材或点击上传</strong><small>图片、视频、音频 · 支持多选和 Ctrl + V 粘贴</small></button>
 <div class="between"><small>${replacing ? "选择或上传同类型素材，正文引用会同步替换" : frames ? "选择图片填入" + (slot === "last" ? "尾帧" : "首帧") : "已选 " + selected.length + " 个 · 按选择顺序引用"}</small>
 ${replacing ? "" : slot && ((slot === "first" && last) || (slot === "last" && first)) ? btn("copyOtherFrame", slot === "first" ? "使用尾帧图" : "使用首帧图", "", "link") : ""}${slot ? btn("emptySlot", "清空该帧") : selected.length ? btn("clearRefs", "取消全选") : ""}${btn("closeDrawer", "完成", "", "primary")}</div></div>` +
      assets
        .filter((a) => !replacing || a.kind === asset(replacing)?.kind)
        .slice()
        .reverse()
        .map((a) => {
          const name = referenceName(tags.get(a.id));
          const label = assetName(a);
          return `<div class="asset">
            ${previewButton(a, name || label, "assetPreview", true)}
            <button type="button" data-pick="${a.id}" aria-pressed="${!!name}">${name ? `<span>${esc(name)}<br><small>${esc(label)}</small></span><b class="order" aria-hidden="true">✓</b>` : `<span>${esc(label)}</span>`}</button>
            ${editing ? "" : btn("delete", icon("trash-2"), "删除素材")}
          </div>`;
        })
        .join("");
  if (drawer === "prefs")
    html =
      `<section class="pSection">${pCap("播放")}
        <label class="pRow" for="hoverPref"><span class="pKey">悬停静音预览</span><span class="pVal"><input id="hoverPref" type="checkbox" ${prefs.hover ? "checked" : ""}></span></label>
        <label class="pRow" for="loopPref"><span class="pKey">播放器循环播放</span><span class="pVal"><input id="loopPref" type="checkbox" ${prefs.loop ? "checked" : ""}></span></label>
        <p class="pHint">悬停预览只播放一次。播放器中按空格暂停，左右逐帧，上下切换作品，F 全屏，M 静音，L 切换循环。</p>
      </section>
      <section class="pSection">${pCap("AI 扩写")}
        <div class="pRow"><span class="pKey">模型接口</span><span class="pVal">${btn("aiSetup", "配置扩写接口", "", "pBtn")}</span></div>
        <p class="pHint">密钥只存在本机 config/llm.json，不会上传，也不进 git。</p>
      </section>
      <div id="lanShare">${lanShareContents()}</div>`;
  if (drawer === "queue")
    html =
      btn("pause", paused ? "继续队列" : "暂停后续任务") +
      tasks
        .map((t) => {
          const p = t.params;
          const direction = p.direction === "middle" && p.resume_frame > p.split_frame ? "replace" : p.direction;
          const label = t.mode === "continuation" ? editLabels[direction] || modes[t.mode] : modes[t.mode];
          const pending = ["queued", "running"].includes(t.status);
          const state = { queued: "排队", running: "处理中", failed: "失败", done: "已完成", cancelled: "已取消" }[t.status];
          const detail = t.error || sec(t.elapsed);
          // 每条任务都带一张左侧「预览卡」：成品是封面（悬停试看、点开播放），
          // 排队 / 生成中是同尺寸的进度块，显示已等待 / 已生成的时间。
          const playable = t.status === "done" && t.output_available;
          const activeJob = t.status === "running" || t.status === "queued";
          const seconds = clock(p.duration_us ? p.duration_us / 1e6 : (p.total_frames || p.frames || 0) / 24);
          const pct = Math.min(100, Math.round(t.prog?.pct || 0));
          const visual = playable
            ? `<button class="taskThumb" data-do="viewTask" data-task-preview="${esc(t.id)}" aria-label="播放成品"><img loading="lazy" src="${cover(t)}" alt=""><span class="taskPlay">${icon("play")}</span><i class="taskTime">${seconds}</i></button>`
            : activeJob
              ? `<div class="taskThumb flat"><span>${t.status === "running" ? "生成中" : "等待中"}</span><b class="taskClock">${clock(t.elapsed)}</b>${t.status === "running" ? `<i class="taskBar"><b style="width:${pct}%"></b></i>` : ""}</div>`
              : "";
          return `<section class="task${playable ? " playable" : ""}" data-task="${esc(t.id)}">
            <div class="taskTop">
              ${visual}
              <div class="taskMeta">
                <h3>${esc(label || t.mode)} · ${state}</h3>
                <p>${esc(names.works[t.id] || title(t.params) || t.result?.name || label || t.mode)}</p>
                <small>${esc(date(t.created))}</small>
              </div>
            </div>
            ${playable ? "" : `<div class="live">${pending ? status(t) : esc(detail)}${t.status === "done" && !t.output_available ? " · 成品文件不可用" : ""}</div>`}            <div class="wrap">${t.status === "queued" ? btn("reschedule", "改时间") + (t.queue_rank === 0 ? "" : btn("jump", "插队", "移到队首，当前任务结束后立刻开始")) : ""}
              ${pending ? btn("cancelRestore", "取消", "取消任务，并把当时的参数和内容还原到编辑区") + btn("cancelDrop", "删除", "取消任务，不还原内容", "danger") : btn("reuse", "复用参数")}
              ${t.output_available ? btn("viewTask", "查看成品") : ""}</div></section>`;
        })
        .join("") +
      (!tasks.length ? '<p class="muted">暂无任务</p>' : "") +
      (shownTaskPage || moreTasks ? `<div class="wrap">
        ${shownTaskPage ? btn("previousTaskPage", "上一页") : ""}
        <small>第 ${shownTaskPage + 1} 页</small>
        ${moreTasks ? btn("nextTaskPage", "下一页") : ""}</div>` : "");
  if (drawer === "prefs")
    html +=
      `<section class="pSection">${pCap("关于 Tela H3")}
        <div class="pRow"><span class="pKey">作者</span><span class="pVal">小海（woxiaohai1994）</span></div>
        <div class="pRow"><span class="pKey">许可</span><span class="pVal"><a class="pLink" href="https://github.com/woxiaohai1994/tela-h3" target="_blank" rel="noopener noreferrer">项目主页与使用许可 ↗</a></span></div>
      </section>`;
  $("#drawerBody").innerHTML = html;
  reveal($("#drawerBody"), 4);
  // 任务列表里的成品缩略图：悬停静音试看，点一下进播放器。
  // 这个面板本身就是抽屉，所以要跳过 bindHover 里「抽屉打开就不预览」的判断。
  bindHover(
    "[data-task-preview]",
    (el) => {
      const t = tasks.find((x) => x.id === el.dataset.taskPreview);
      return t?.result?.url ? { url: t.result.url, poster: cover(t) } : null;
    },
    true,
  );
}
// tolerant=true 用于「取消并还原」：素材被删掉的引用跳过，其余照常放回编辑区。
function reuse(t, tolerant = false) {
  const p = t.params;
  if (p.mode === "continuation") return openContinuation(t, p);
  const missing = ids(p).some((id) => !asset(id));
  if (missing && !tolerant)
    throw Error("原素材已缺失，无法完整复用。可复制提示词后重新选图。");
  frameMode = p.mode === "fl2va";
  refs = [...(p.refs || [])].filter((id) => !tolerant || asset(id));
  first = tolerant && p.first_frame && !asset(p.first_frame) ? null : p.first_frame;
  last = tolerant && p.last_frame && !asset(p.last_frame) ? null : p.last_frame;
  setSize(...p.size);
  cfg.frames = p.frames;
  cfg.audio = p.audio;
  if(p.family)cfg.family[modelKey()]=p.family;
  cfg.fidelity = p.fidelity;
  cfg.renderProfile = p.render_profile || "legacy";
  cfg.speed[p.mode] = p.lora || "none";
  cfg.seed = p.seed < 0 ? "" : p.seed;
  // 复用参数时锁住种子，否则「复用」出来还是随机结果，复现不了。
  cfg.seedMode = p.seed < 0 ? "random" : "fixed";
  cfg.batch = 1;
  schedule = "now";
  // 复用一条带扩写稿的作品：提示词框里直接摆扩写稿（就是当时送进引擎的那份），
  // 想改原稿点旁边的「扩写 / 原稿」切过去。
  const kept = p.prompt_expanded || "";
  aiPlan = kept
    ? { text: kept, draft: p.prompt_draft || p.original_prompt || "", root: p.version?.root || "", parent: t.id }
    : null;
  aiView = "expanded";
  prompt.value = kept || workPrompt(p);
  aiChip();
  closeViewer();
  closeDrawer();
  popup();
  controls();
  restoreRange();
  return missing;
}
async function submit() {
  if (!presets?.installed) throw Error("未能读取模型状态，请刷新页面或重启工作台");
  if (!activeFamily() || presets.installed.missing.length) throw Error("当前模式缺少模型或公共组件，请检查安装");
  chipify();
  if (sizePending) throw Error("正在读取参考画幅");
  if (uploading) throw Error("素材正在上传，请稍候");
  if (busy) return;
  if (seedModeValue() === "fixed" && seedFor() < 0)
    throw Error("固定种子模式请填写 0 至 2147483647 的整数");
  const p = params();
  p.studio_prompt = true;
  if (aiPlan?.text && aiView !== "draft") {
    // 看着扩写稿点生成：直接把 H3 结构交给引擎，不再走工作室编译。
    // 但稿子是「按哪种模式写的」必须和现在要发的模式一致，否则首行/段落全对不上。
    const nowMode = promptMode();
    if (aiPlan.mode && aiPlan.mode !== nowMode)
      throw Error("这份扩写稿是按「" + PROMPT_MODE_LABELS[aiPlan.mode] + "」写的，当前是「" +
        PROMPT_MODE_LABELS[nowMode] + "」；点结构面板的「扩写」重来一次，或切回原稿");
    p.prompt = aiPlan.text;
    p.draft = aiPlan.draft || "";
    p.expanded = aiPlan.text;
    p.version_root = aiPlan.root || undefined;
    p.version_parent = aiPlan.parent || undefined;
    p.studio_prompt = false;
    p.bindings = {};
  } else {
    p.draft = p.prompt;
  }
  if (p.prompt.includes("【素材已缺失】") || p.prompt.includes("【缺失参考"))
    throw Error("请重新选择缺失的参考素材");
  if (frameMode && p.prompt.match(tagPattern))
    throw Error("首尾帧模式请直接描述画面，或切回全能参考使用引用");
  const bindings = bindingsFor(p.prompt);
  if ((p.prompt.match(tagPattern) || []).some((tag) => !bindings[tag]))
    throw Error("请先添加提示词引用的素材，或删除未匹配的编号");
  p.prompt = remap(p.prompt, bindings);
  p.bindings = Object.fromEntries(Object.values(bindings).map((id) => [asset(id).tag, id]));
  if (!p.prompt) throw Error("请先填写提示词");
  if (frameMode && !first && !last) throw Error("请至少选择一张首帧或尾帧");
  if (!Number.isInteger(p.seed) || p.seed < -1 || p.seed > 2147483647)
    throw Error("种子请输入 0 至 2147483647 的整数，或留空");
  if (!Number.isInteger(cfg.batch) || cfg.batch < 1 || cfg.batch > BATCH_MAX)
    throw Error("生成数量为 1 至 " + BATCH_MAX);
  Object.assign(p, planPayload(schedule, when, idleMinutes, releaseVram));
  if (presets.installed.legacy) delete p.family;
  const total = cfg.batch;
  busy = true;
  popup();
  controls();
  let sent = 0;
  try {
    for (; sent < total; sent++) await api("submit", p);
    toast("已加入队列 · " + sent + " 条");
    $("#galleryScroll").scrollTo({ top: 0, behavior: "smooth" });
    schedule = "now";
    await refresh();
  } catch (e) {
    throw Error((sent ? "已提交 " + sent + " 条。" : "") + e.message);
  } finally {
    busy = false;
    controls();
  }
}

function closeViewer() {
  hidePeek();
  if (!viewer.open) return;
  player.pause();
  resetCompare();
  player.removeAttribute("src");
  player.load();
  viewer.close();
  current = null;
}
const continuationDialog = $("#continuation");
let continuationInfo;
const editLabels = {
  whole: "整段编辑",
  before: "片头补拍",
  middle: "中间插入",
  replace: "局部编辑",
  after: "片尾续拍",
};
const editStory = $("#continuationPrompt");
let editRange = null,
  editMentionPending = false;
document.addEventListener("selectionchange", () => {
  const sel = getSelection();
  if (sel.rangeCount && editStory.contains(sel.anchorNode)) editRange = sel.getRangeAt(0).cloneRange();
});
function editMarkup(text) {
  const s = continuationInfo;
  return esc(text).replace(/@(?:图|视频|音频|帧)\d+/g, (tag) => {
    if (tag.startsWith("@帧")) {
      const i = Number(tag.slice(2)) - 1,
        m = s.marks.get(i);
      return m
        ? '<span class="refChip" contenteditable="false" data-time="' +
            i +
            '"><img src="' +
            m.image +
            '">' +
            tag +
            "</span>"
        : tag;
    }
    const a = asset(s.opt.bindings[tag]);
    return a ? chipHTML({ ...a, tag }) : tag;
  });
}
Object.defineProperty(editStory, "value", {
  get() {
    const s = continuationInfo;
    const nodes = PromptImageReferenceDocument.fromEditableDom(editStory, (node) => {
      if (node.dataset.ref) return { type: "image_reference", imageItemId: node.dataset.ref };
      if (node.dataset.time !== undefined)
        return { type: "image_reference", imageItemId: "frame:" + node.dataset.time };
    });
    return nodes
      .map((n) =>
        n.type === "text"
          ? n.text
          : n.imageItemId.startsWith("frame:")
            ? frameTag(+n.imageItemId.slice(6))
            : editTag(s.opt, n.imageItemId),
      )
      .join("")
      .replace(/\u00a0/g, " ");
  },
  set(text) {
    editStory.innerHTML = editMarkup(text);
    editRange = null;
    editMentionPending = false;
  },
});
function insertAtomic(tag) {
  const range =
    editRange && editStory.contains(editRange.commonAncestorContainer)
      ? editRange
      : document.createRange();
  if (range !== editRange) {
    range.selectNodeContents(editStory);
    range.collapse(false);
  }
  if (
    editMentionPending &&
    range.startContainer.nodeType === 3 &&
    range.startContainer.data[range.startOffset - 1] === "@"
  )
    range.setStart(range.startContainer, range.startOffset - 1);
  editMentionPending = false;
  editStory.focus();
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  document.execCommand("insertHTML", false, editMarkup(tag) + "&#32;");
  continuationInfo.opt.text = editStory.value;
}
editStory.onpaste = (e) => {
  const text = e.clipboardData.getData("text/plain");
  if (!text && e.clipboardData.files.length) return;
  e.preventDefault();
  document.execCommand("insertText", false, text);
};
$("#editUpload").onclick = () => {
  openDrawer("assets");
  $("#files").click();
};

function editTag(opt, id) {
  return Object.keys(opt.bindings || {}).find((t) => opt.bindings[t] === id) || asset(id)?.tag || "素材缺失";
}
function editReferenceTags(opt) {
  return new Map((opt.refs || []).map((id) => [id, editTag(opt, id)]));
}
function addReference(opt, id) {
  if (opt.refs.includes(id)) return;
  const prefix = "@" + referenceLabels[asset(id).kind];
  let number = 1;
  while (opt.bindings[prefix + number]) number++;
  opt.bindings[prefix + number] = id;
  opt.refs.push(id);
}
function insertEditTag(id) {
  const { opt } = continuationSettings();
  addReference(opt, id);
  insertAtomic(editTag(opt, id));
  updateContinuation();
}
async function uploadEdit(files) {
  const info = continuationInfo,
    { opt, hard } = continuationSettings();
  if (!files.length || hard || info.busy) return;
  info.busy = true;
  updateContinuation();
  let error;
  try {
    const old = replacing;
    for (const a of await upload(Array.from(files), false)) {
      if (old) changeEditReference(opt, old, a.id);
      else addReference(opt, a.id);
    }
    if (old && editingAssets()) closeDrawer();
  } catch (e) {
    error = e.message;
  } finally {
    info.busy = false;
  }
  if (info !== continuationInfo || !continuationDialog.open) return;

  updateContinuation();
  if (editingAssets()) drawDrawer();
  if (error) {
    $("#continuationError").hidden = false;
    $("#continuationError").textContent = error;
  }
}
function legacyDurationChanged(p) {
  if (p.edit_version) return false;
  if (p.reference_frames > 1) return true;
  const removed = p.split_frame
    ? (p.resume_frame ?? p.split_frame) - p.split_frame
    : p.overlap_frames || 0;
  const anchors = p.split_frame ? 2 : Number(p.reference_frames === 1);
  return p.source_frames - removed + p.frames - anchors !== p.total_frames;
}

// The timeline owns cuts and per-action documents. Asset IDs survive renames.
const editSessions = new Map();
let openEpoch = 0;
window.refreshIcons = (root) =>
  root.querySelectorAll("[data-lucide]").forEach((el) => {
    const name = el.dataset.lucide;
    el.outerHTML = icon(name === "film" ? "video" : name);
  });
const emptyEdit = () => ({ text: "", refs: [], bindings: {}, frames: [] });
function continuationSettings() {
  return { opt: continuationInfo.opt, hard: false };
}
function editError(message) {
  const el = $("#continuationError");
  el.hidden = !message;
  el.textContent = message || "";
}
function frameTag(i) {
  return "@帧" + (i + 1);
}
function usedMarks(s) {
  const p = s.plan;
  return [...s.marks]
    .filter(
      ([i, m]) =>
        s.opt.frames.includes(i) ||
        (m.marked && s.index.frames[i] >= p.markStart && s.index.frames[i] < p.markEnd),
    )
    .sort(([a], [b]) =>
      s.opt.frames.includes(a)
        ? s.opt.frames.includes(b)
          ? s.opt.frames.indexOf(a) - s.opt.frames.indexOf(b)
          : -1
        : s.opt.frames.includes(b)
          ? 1
          : a - b,
    );
}
function captureMark(s, explicit = false) {
  const e = s.editor,
    i = s.frame;
  if (!e || e.closed || e.busy || e.drag) return;
  e.smartTextSession?.finish(false);
  e.smartDrawing?.commit?.();
  const state = ImageLayerEditor.captureDraft(e);
  if (!state) return;
  s.tool = state.tool;
  const marked = state.doc.layers.some((l) => l.kind === "annotation" && l.visible !== false);
  const old = s.marks.get(i);
  if (marked || explicit || old?.explicit) {
    const image = e.workspace.composite().toDataURL("image/png");
    s.marks.set(i, {
      state,
      marked,
      explicit: explicit || old?.explicit,
      base: e.edit.base_url,
      image,
      id: old?.image === image ? old.id : null,
    });
  } else s.marks.delete(i);
}
function alignMark(s) {
  const v = $("#framePair .focused video"),
    e = s.editor;
  if (!v || !e) return;
  const r = v.getBoundingClientRect(),
    box = $("#editSurface").getBoundingClientRect();
  const k = Math.min(r.width / v.videoWidth, r.height / v.videoHeight),
    w = v.videoWidth * k,
    h = v.videoHeight * k;
  Object.assign(e.dialog.style, {
    left: "0",
    top: r.top - box.top + (r.height - h) / 2 + "px",
    width: box.width + "px",
    height: h + "px",
  });
  for (const [key, value] of Object.entries({
    "canvas-editor-image-left": r.left - box.left + (r.width - w) / 2,
    "canvas-editor-image-width": w,
    "canvas-editor-image-height": h,
    "timeline-tools-top": (h - r.height) / 2 - 66,
    "timeline-tools-left": box.width / 2,
  }))
    e.dialog.style.setProperty("--" + key, value + "px");
}
function dropMark(s, save = true) {
  clearTimeout(s.timer);
  s.epoch++;
  if (save) captureMark(s);
  if (s.editor) ImageLayerEditor.disposeReference(s.editor);
  s.editor = null;
  s.frame = null;
  $("#markLayer").replaceChildren();
}
function syncMark(s) {
  if (s !== continuationInfo || !s.plan || !continuationDialog.open) return;
  const v = $("#framePair .focused video"),
    i = s.index.frames.indexOf(s.plan.cursor);
  const ready =
    i >= 0 &&
    !s.playing &&
    !s.dragging &&
    v?.readyState >= 2 &&
    !v.seeking &&
    +v.dataset.frame === i &&
    CanvasVideoTimeline.frameAt(s.index.frames, Math.round(v.currentTime * 1e6)) === i;
  const layer = $("#markLayer");
  layer.classList.toggle("waiting", !ready || s.frame !== i);
  $("#citeFrame").disabled = !ready || !s.editor || s.frame !== i;
  $("#clearFrame").disabled = !s.marks.has(i);
  clearTimeout(s.timer);
  if (!ready) {
    s.epoch++;
    return;
  }
  if (s.editor && s.frame === i) {
    s.epoch++;
    alignMark(s);
    return;
  }
  const epoch = ++s.epoch;
  s.timer = setTimeout(async () => {
    const mount = document.createElement("div"),
      saved = s.marks.get(i);
    try {
      let url = saved?.base;
      if (!url) {
        const c = document.createElement("canvas");
        c.width = v.videoWidth;
        c.height = v.videoHeight;
        c.getContext("2d").drawImage(v, 0, 0);
        url = c.toDataURL("image/png");
      }
      const focus = document.activeElement;
      const editor = await ImageLayerEditor.open({
        url,
        draft: saved?.state,
        toolProfile: "manual-edit",
        container: mount,
        canvasInline: true,
        sourceOnCanvas: true,
        originView: "canvas",
        onEscape: () => {},
        onApply: () => false,
        beforeReferenceMount: () => {
          if (epoch !== s.epoch) return false;
          layer.append(mount);
          return true;
        },
        onReferenceChange: () =>
          queueMicrotask(() => {
            if (s.editor?.dialog.parentElement === mount && !s.capturing) {
              s.capturing = true;
              try {
                captureMark(s);
                paintMarks(s);
              } finally {
                s.capturing = false;
              }
            }
          }),
      });
      if (epoch !== s.epoch || !editor) {
        if (editor) ImageLayerEditor.disposeReference(editor);
        mount.remove();
        return;
      }
      captureMark(s);
      if (s.editor) {
        const old = s.editor.dialog.parentElement;
        ImageLayerEditor.disposeReference(s.editor);
        old.remove();
      }
      s.editor = editor;
      s.frame = i;
      editor.dialog.classList.add("timeline-annotation");
      alignMark(s);
      ImageLayerEditor.fitReferenceViewport(editor);
      if (!saved && s.tool && editor.tool !== s.tool)
        editor.dialog.querySelector('[data-tool="' + s.tool + '"]')?.click();
      layer.classList.remove("waiting");
      $("#citeFrame").disabled = false;
      if (focus?.isConnected && document.activeElement === editor.canvas)
        focus.focus({ preventScroll: true });
      paintMarks(s);
    } catch (err) {
      mount.remove();
      if (epoch === s.epoch) editError("标注加载失败 · " + err.message);
    }
  }, 70);
}
function paintMarks(s) {
  if (!s.plan || s !== continuationInfo || !$("#frameTrack")) return;
  const list = usedMarks(s);
  for (const figure of all("#framePair figure")) {
    const i = Number(figure.querySelector("video").dataset.frame),
      m = s.marks.get(i);
    let img = figure.querySelector(".otherMark");
    if (!m?.marked || figure.hidden || figure.classList.contains("focused") || s.playing || s.dragging) {
      img?.remove();
      continue;
    }
    if (!img) {
      img = new Image();
      img.className = "otherMark";
      figure.append(img);
    }
    if (img.src !== m.image) img.src = m.image;
  }
  all(".ai-hover-frame").forEach((x) => x.remove());
  $("#frameRefs").replaceChildren();
  all("#frameTrack [data-ai-time]").forEach((b) => b.remove());
  for (const [i, m] of s.marks) {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.aiTime = i;
    b.textContent = "◆";
    b.title = frameTag(i);
    b.style.left = (100 * s.index.frames[i]) / s.index.duration + "%";
    b.onpointerdown = (e) => e.stopPropagation();
    b.onclick = () => s.timeline.seek(s.index.frames[i]);
    $("#frameTrack").append(b);
  }
  for (const [i, m] of list) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "frameRef";
    b.innerHTML = '<img alt=""><span>' + frameTag(i) + '</span><span aria-label="移除">×</span>';
    b.firstChild.src = m.image;
    b.onmouseenter = () => {
      const img = new Image();
      img.className = "ai-hover-frame";
      img.src = m.image;
      $("#framePair .focused").append(img);
      $("#markLayer").classList.add("waiting");
    };
    b.onmouseleave = () => {
      all(".ai-hover-frame").forEach((x) => x.remove());
      syncMark(s);
    };
    b.onclick = (e) => {
      b.onmouseleave();
      if (e.target === b.lastChild) forgetFrame(s, i);
      else cite(s, i);
    };
    $("#frameRefs").append(b);
  }
  $("#clearFrame").disabled = !s.marks.has(s.index.frames.indexOf(s.plan.cursor));
  routeEdit(s);
}
function forgetFrame(s, i) {
  if (s.frame === i) dropMark(s, false);
  else s.epoch++;
  s.marks.delete(i);
  const t = s.draft.timeline;
  for (const opt of [
    s.opt,
    ...[...t.clips, ...Object.values(t.options), ...t.undo.flatMap((x) => x.clips)]
      .map((c) => c.doc[0])
      .filter(Boolean),
  ]) {
    opt.frames = (opt.frames || []).filter((n) => n !== i);
    opt.text = opt.text.replace(/@帧(\d+)/g, (tag, n) => (+n === i + 1 ? "" : tag));
  }
  editStory.value = s.opt.text;
  updateContinuation();
}
function cite(s, i) {
  if (!s.opt.frames.includes(i)) s.opt.frames.push(i);
  insertAtomic(frameTag(i));
  s.opt.text = editStory.value;
  editStory.focus();
  paintMarks(s);
}
$("#citeFrame").onclick = () => {
  const s = continuationInfo;
  captureMark(s, true);
  cite(s, s.frame);
};
$("#clearFrame").onclick = () => {
  const s = continuationInfo;
  forgetFrame(s, s.index.frames.indexOf(s.plan.cursor));
};
function choices(el, items, value) {
  const html = items
    .map(([id, label]) => '<option value="' + esc(id) + '">' + esc(label) + "</option>")
    .join("");
  if (el.innerHTML !== html) el.innerHTML = html;
  el.value = value;
}
function routeEdit(s) {
  const p = s.plan,
    marks = usedMarks(s),
    extra = marks.length + s.opt.refs.length;
  const hard =
    p.reference === "image" &&
    !extra &&
    $("#engineChoice").value !== "soft" &&
    families("fl2va", s.installed).length;
  const key = hard ? "fl2va" : "ref2va",
    m = modelControls(key, s.config, s.installed);
  if (!m.profile && !m.options.includes(m.speed)) m.speed = s.config.speed[key] = m.options[0];
  s.model = m;
  const automatic = Boolean(presets.render_profiles);
  $("#editFamily").hidden = automatic;
  $("#editProfile").hidden = !automatic;
  if (automatic) choices($("#editProfile"),
    [...(m.profile ? [] : [["legacy", "沿用原任务参数"]]), ...Object.entries(profiles)],
    m.profile || "legacy");
  $("#editSpeed").hidden = automatic;
  choices(
    $("#editFamily"),
    m.available.map((f) => [f, modelNames[f] || f]),
    m.family,
  );
  choices(
    $("#editSpeed"),
    m.options.map((f) => [
      f,
      f === "none"
        ? "原生 25 步"
        : f.startsWith("pika")
          ? "Pika 6 步"
          : f === "turbo4"
            ? "Turbo 4 步"
            : "Turbo 8 步",
    ]),
    m.speed,
  );
  $("#editPrecision").hidden = automatic || m.family !== "nvfp4";
  $("#editPrecision").value = m.fidelity;
  const counts = {
    image: marks.length + (p.reference === "image" ? (p.direction === "middle" ? 2 : 1) : 0),
    video: Number(p.reference === "video"),
    audio: 0,
  };
  for (const id of s.opt.refs) if (asset(id)) counts[asset(id).kind]++;
  const actual = secondsToFrames(s);
  $("#editSize").textContent =
    s.index.width +
    " × " +
    s.index.height +
    " · 沿用原片画幅" +
    " · 模型生成 " + actual + " 帧（约 " + (actual / 24).toFixed(2) + " 秒）";
  $("#editSummary").textContent = (modelNames[m.family] || "选择模型") +
      " · " +
      (profiles[m.profile] || $("#editSpeed").selectedOptions[0]?.textContent) +
      " · " +
      s.seconds +
      " 秒 ⌄";
  const invalid = p.issue ||
      (!m.family || s.installed.missing.length
        ? "本地模型或公共组件不可用，可继续编辑"
        : s.opt.refs.some((id) => !asset(id))
          ? "参考素材已移除"
          : counts.image > 9 ||
              counts.video > 3 ||
              counts.audio > 3 ||
              Object.values(counts).reduce((a, b) => a + b, 0) > 12
            ? "含衔接素材的参考数量超限"
            : "");
  $("#routeHint").textContent =
    invalid ||
    (hard
        ? "严格衔接帧"
        : p.reference === "image"
          ? "全能参考 · 软衔接，无法精确锁帧"
          : "全能参考 · 使用所选视频");
  $("#sendEdit").disabled = !!invalid || s.busy || s.submitting || !navigator.onLine;
  $("#sendEdit").textContent = s.submitting ? "提交中…" : "生成视频 ↑";
  s.timeline?.configure(s.limits[key] || {}, s.seconds);
}
function updateContinuation() {
  const s = continuationInfo;
  if (!s?.plan) return;
  const html = referenceTiles(s.opt.refs, editReferenceTags(s.opt), "editMention");
  if ($("#editRefs").innerHTML !== html) $("#editRefs").innerHTML = html;
  paintMarks(s);
  syncMark(s);
}
function secondsToFrames(s) {
  return s.render_stops.find((n) => n >= 24 * s.seconds + 1) ?? s.render_stops.at(-1);
}
function setSeconds(s, n) {
  s.seconds = Math.max(1, Math.min(24, Math.round(n)));
  $("#editSeconds").value = s.seconds;
  updateContinuation();
}
$("#editSeconds").onchange = (e) => setSeconds(continuationInfo, +e.target.value);
$("#engineChoice").onchange = updateContinuation;
for (const [id, field] of [
  ["editProfile", "profile"],
  ["editFamily", "family"],
  ["editSpeed", "speed"],
  ["editPrecision", "precision"],
])
  $("#" + id).onchange = (e) => {
    selectModel(continuationInfo.model, field, e.target.value);
    updateContinuation();
  };
editStory.oninput = (e) => {
  continuationInfo.opt.text = editStory.value;
  editMentionPending = e.data === "@";
  if (editMentionPending) {
    const sel = getSelection();
    if (sel.rangeCount) editRange = sel.getRangeAt(0).cloneRange();
    continuationInfo.timeline.stop();
    openDrawer("assets");
  }
};
$("#editRefs").onclick = (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (!b.dataset.id) {
    e.stopPropagation();
    continuationInfo.timeline.stop();
    openDrawer("assets");
  } else if (!asset(b.dataset.id)) {
    changeEditReference(continuationInfo.opt, b.dataset.id);
    updateContinuation();
  }
};
continuationDialog.addEventListener("keydown", (e) => {
  if (e.defaultPrevented || e.target.closest("#markLayer input,#markLayer textarea,[contenteditable]"))
    return;
  continuationInfo?.timeline?.key(e);
});
function rememberEdit(s) {
  const value = {
    version: s.index.version,
    draft: s.draft,
    marks: s.marks,
    seconds: s.seconds,
    config: s.config,
    engine: $("#engineChoice").value,
    seed: $("#editSeed").value,
  };
  editSessions.set(s.source, value);
  EditDrafts.save(s.source, value).catch(() => toast("浏览器未能保存编辑草稿，本次页面内仍可使用"));
}
window.addEventListener("pagehide", () => {
  const s = continuationInfo;
  if (s?.timeline) {
    captureMark(s);
    s.timeline.savePrompt();
    rememberEdit(s);
  }
});
function closeEdit() {
  const s = continuationInfo;
  if (!s) return;
  hidePeek();
  if ($("#editParameters").matches(":popover-open")) $("#editParameters").hidePopover();
  s.resize?.disconnect();
  dropMark(s);
  s.timeline?.dispose();
  rememberEdit(s);
  while (editSessions.size > 4) editSessions.delete(editSessions.keys().next().value);
  continuationInfo = null;
}
continuationDialog.addEventListener("close", () => {
  if (!continuationDialog.open) closeEdit();
});
async function openContinuation(t, prior = null) {
  stopHover();
  const epoch = ++openEpoch,
    source = prior?.source || t.result.name;
  const data = await api("video-timeline/" + encodeURIComponent(source));
  if (epoch !== openEpoch) return;
  closeEdit();
  const index = data.index,
    old = editSessions.get(source) ?? (await EditDrafts.read(source, index.version).catch(() => null));
  if (epoch !== openEpoch) return;
  const saved = !prior && old?.version === index.version ? old : null;
  if (prior?.edit_version === 2 && prior.version !== index.version)
    throw Error("原片已变更，请从作品重新打开");
  const opt = {
    ...emptyEdit(),
    text: prior?.original_prompt || "",
    refs: [...(prior?.refs || [])],
    bindings: { ...prior?.bindings },
  };
  const s = (continuationInfo = {
    ...data,
    source,
    opt,
    epoch: 0,
    config: saved?.config || structuredClone(cfg),
    seconds: saved?.seconds || Math.max(1, Math.min(24, Math.round(((prior?.frames || 121) - 1) / 24))),
    draft: saved?.draft || { extras: [] },
    marks: saved?.marks || new Map(),
  });
  if (!saved && !prior)
    for (const key of ["ref2va", "fl2va"])
      if (sampling(key, s.installed).includes("turbo4")) s.config.speed[key] = "turbo4";
  if (prior?.engine) {
    s.config.renderProfile = prior.render_profile || "legacy";
    s.config.family[prior.engine] = prior.family;
    s.config.speed[prior.engine] = prior.lora;
    s.config.fidelity = prior.fidelity || "fast";
  }
  editError("");
  $("#editSeed").value = saved?.seed ?? (prior?.seed >= 0 ? prior.seed : "");
  $("#engineChoice").value = saved?.engine || (prior?.engine === "ref2va" ? "soft" : "auto");
  choices(
    $("#editSeconds"),
    Array.from({ length: 24 }, (_, i) => [i + 1, i + 1 + " 秒"]),
    s.seconds,
  );
  player.pause();
  if (!continuationDialog.open) continuationDialog.showModal();
  continuationDialog.scrollTop = 0;
  const root = document.createElement("div");
  root.className = "video-ai-edit-options";
  $("#timelineHost").replaceChildren(root);
  const n = index.frames.length,
    mid = (f) => Math.max(1, CanvasVideoTimeline.frameAt(index.frames, index.duration * f));
  if (!s.draft.timeline) {
    const legacy = !prior && storage("edit." + source, null);
    const cuts = [...new Set([0, ...(prior?.cuts || data.output_cuts || legacy?.cuts || []), n])]
      .filter((i) => Number.isInteger(i) && i >= 0 && i <= n)
      .sort((a, b) => a - b);
    const direction = ["before", "after", "middle"].includes(prior?.direction)
      ? prior.direction
      : "replace";
    const kind =
      prior?.resume_frame > prior?.split_frame || (prior?.end > prior?.start && !prior?.insert)
        ? "bridge"
        : "insert";
    const cursor = Math.max(0, Math.min(n - 1, prior?.start ?? legacy?.cursor ?? 0)),
      selected = cuts.findIndex((x) => x > cursor) - 1;
    const fresh = () => ({ doc: [], extras: [] }),
      center = mid(0.5);
    const tl = (s.draft.timeline = {
      version: index.version,
      frames: n,
      direction,
      kind,
      cursor,
      selected,
      cuts,
      undo: [],
      clips: cuts.slice(1).map(fresh),
      options: {
        before: { ...fresh(), boundary: 0, reference: "image" },
        after: { ...fresh(), boundary: n, reference: "image" },
        insert: { ...fresh(), start: center, end: center },
        bridge: {
          ...fresh(),
          start: Math.min(mid(1 / 3), Math.max(1, n - 2)),
          end: Math.min(n - 1, Math.max(2, mid(2 / 3))),
        },
      },
    });
    const active =
      direction === "replace"
        ? tl.clips[selected]
        : tl.options[direction === "middle" ? kind : direction];
    if (legacy?.clips?.length === tl.clips.length)
      tl.clips.forEach((clip, i) => (clip.doc = [{ ...emptyEdit(), ...legacy.clips[i] }]));
    if (!active.doc.length) active.doc = [opt];
    if (prior && !prior.edit_version) {
      const overlap = prior.overlap_frames || 0;
      if (direction === "middle") {
        active.start = prior.split_frame;
        active.end = prior.resume_frame ?? prior.split_frame;
      } else if (direction === "before" || direction === "after")
        active.boundary = direction === "before" ? overlap : n - overlap;
      editError("已按新版时间轴载入旧续拍，请核对选区、参考和生成时长。");
    }
    if (prior?.edit_version) {
      Object.assign(active, {
        start: prior.start,
        end: prior.end,
        reference: prior.reference || "image",
        boundary: direction === "before" ? prior.end : prior.start,
      });
    }
  }
  const tl = s.draft.timeline;
  const prompt = {
    getDocument: () => [s.opt],
    setDocument: (doc) => {
      s.opt = doc[0] || emptyEdit();
      editStory.value = s.opt.text;
    },
  };
  prompt.setDocument(
    (tl.direction === "replace"
      ? tl.clips[tl.selected]
      : tl.options[tl.direction === "middle" ? tl.kind : tl.direction]
    ).doc,
  );
  s.timeline = mountCanvasEditTimeline({
    root,
    index,
    source: "/files/output/" + encodeURIComponent(source),
    draft: s.draft,
    prompt,
    onChange: (p) => {
      s.plan = p;
      updateContinuation();
    },
    onDuration: (n) => setSeconds(s, n),
    onPlayback: (value) => {
      s.playing = value;
      syncMark(s);
    },
    onDrag: (value) => {
      s.dragging = value;
      root.classList.toggle("draggingFrames", value);
      syncMark(s);
    },
    close: () => continuationDialog.close(),
  });
  for (const v of root.querySelectorAll("video"))
    for (const event of ["loadeddata", "seeked"]) v.addEventListener(event, () => syncMark(s));
  syncSound();
  s.resize = new ResizeObserver(() => alignMark(s));
  s.resize.observe($("#framePair"));
  updateContinuation();
}
window.addEventListener("offline", () => {
  if (continuationInfo) updateContinuation();
});
window.addEventListener("online", async () => {
  const s = continuationInfo;
  if (!s) return;
  try {
    const next = await api("video-timeline/" + encodeURIComponent(s.source));
    if (s === continuationInfo) {
      s.installed = next.installed;
      s.limits = next.limits;
      updateContinuation();
    }
  } catch (e) {
    if (s === continuationInfo) editError(e.message);
  }
});
$("#sendEdit").onclick = async () => {
  const s = continuationInfo;
  if (!s || s.submitting) return;
  s.timeline.stop();
  captureMark(s);
  paintMarks(s);
  if ($("#sendEdit").disabled) return;
  const p = s.plan,
    m = s.model,
    opt = structuredClone(s.opt),
    marks = usedMarks(s),
    cuts = [...s.draft.timeline.cuts];
  const seed = $("#editSeed").value === "" ? -1 : Number($("#editSeed").value);
  if (!Number.isInteger(seed) || seed < -1 || seed > 2147483647)
    return editError("种子应为 0 到 2147483647 的整数");
  const at = (t) => (t === s.index.duration ? s.index.frames.length : s.index.frames.indexOf(t));
  const req = {
    edit_version: 2,
    source: s.source,
    version: s.index.version,
    direction: p.direction,
    insert: p.insert,
    reference: p.reference,
    start: at(p.start),
    end: at(p.end),
    cuts,
    frames: secondsToFrames(s),
    seed,
    engine: m.key,
    render_profile: m.profile,
    family: m.family,
    lora: m.speed,
    fidelity: m.fidelity,
    refs: opt.refs,
    bindings: opt.bindings,
    locations: [],
    prompt: opt.text,
  };
  s.submitting = true;
  editError("");
  routeEdit(s);
  try {
    const tags = new Map();
    for (const [i, mark] of marks) {
      if (!asset(mark.id)) {
        const blob = await (await fetch(mark.image)).blob();
        const [a] = await upload(
          [new File([blob], "frame-" + (i + 1) + ".png", { type: "image/png" })],
          false,
        );
        mark.id = a.id;
      }
      addReference(opt, mark.id);
      tags.set(i, editTag(opt, mark.id));
      if (mark.marked) req.locations.push(mark.id);
    }
    for (const [i, mark] of marks) {
      for (const layer of mark.state.doc.layers) {
        const a = layer.annotation;
        if (layer.visible !== false && a?.instruction?.trim())
          req.prompt +=
            "\n" + tags.get(i) + " 标记 " + (a.markerNumber || "") + " " + a.instruction.trim();
      }
    }
    req.prompt = req.prompt.replace(/@帧(\d+)/g, (_, n) => {
      if (!tags.has(+n - 1)) throw Error("帧引用缺失，请重新引用");
      return tags.get(+n - 1);
    });
    if (s !== continuationInfo || !continuationDialog.open) return;
    req.start_us = p.start;
    req.end_us = p.end;
    req.anchors =
      p.reference === "video"
        ? []
        : CanvasVideoTimeline.spliceGuides(
            p.direction,
            req.start,
            req.end,
            s.index.frames.length,
            p.insert,
          ).map(([, i, role]) => [role, i]);
    const signature = JSON.stringify(req);
    if (s.signature !== signature) {
      s.signature = signature;
      s.operation = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
    }
    req.operation_id = s.operation;
    await api("video-edit", req);
    if (s === continuationInfo) {
      continuationDialog.close();
      closeViewer();
    }
    toast("已加入队列");
    await refresh();
  } catch (e) {
    if (s === continuationInfo) editError(e.message);
  } finally {
    s.submitting = false;
    if (s === continuationInfo) updateContinuation();
  }
};
function detailRows(obj) {
  return (
    "<dl>" +
    Object.entries(obj)
      .map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`)
      .join("") +
    "</dl>"
  );
}
/** 参数行列表：与生成参数面板同一套行高、字号、分隔线节奏。值按 HTML 传入（自行转义）。 */
function paramRows(rows) {
  return (
    `<div class="pRows">` +
    rows
      .map(([k, v]) => pRow(esc(k), v == null || v === "" ? "—" : v))
      .join("") +
    `</div>`
  );
}
/** 提示词按「原稿 / 扩写稿」取值；空值回落到该作品实际提交的那一版。 */
function versionPromptText(p, tags, v) {
  const draft = p.prompt_draft || p.original_prompt || "";
  const expanded = p.prompt_expanded || "";
  if (v === "draft" && draft) return promptMarkup(readable(draft, p.refs || []), tags);
  if (v === "expanded" && expanded) return promptMarkup(expanded, tags);
  return promptMarkup(workPrompt(p), tags);
}
// 改名和标签只放在「点开作品」之后的详情里，卡片上只留查看和使用。
function workMetaHTML(t) {
  if (!t) return "";
  const list = tagList("works", t.id);
  return `<div class="workMeta">
    <div class="pCapRow">${pCap("名字与标签")}<span class="grow"></span>
      ${btn("renameWork", icon("pencil") + "<span>改名</span>", "重命名这条作品", "pBtn")}
      ${btn("tagWork", icon("tag") + "<span>标签</span>", "编辑标签", "pBtn")}</div>
    <div class="workName">${esc(workName(t))}</div>
    ${
      list.length
        ? `<div class="cardTags">${list
            .map((x) => `<span class="tagChip">${esc(x)}</span>`)
            .join("")}</div>`
        : '<small class="metaEmpty">还没有标签</small>'
    }
  </div>`;
}
function refreshWorkMeta() {
  const box = $("#workMeta");
  if (box && current) box.innerHTML = workMetaHTML(current);
}
function show(t) {
  if (!t?.result?.url) throw Error("找不到成品");
  closeDrawer();
  popup();
  stopHover();
  current = t;
  const p = t.params,
    opts = p.engine_options || {},
    selected = ids(p),
    tags = workReferenceTags(p);
  hidePeek();
  if (!viewer.open) viewer.showModal();
  $("#download").href = t.result.url;
  const durSec = (
    (p.duration_us ? p.duration_us / 1e6 : Math.max(0, ((p.total_frames || p.frames) - 1) / 24)) || 0
  ).toFixed(2);
  const modelName = String((opts.checkpoint || [])[0] || "").replace(/\.safetensors$/, "");
  // 参数表里已经呈现的引擎项不再重复列进「引擎参数」
  const covered = new Set(["lora", "sampler", "seed", "checkpoint"]);
  const extras = Object.entries(opts).filter(([k]) => !covered.has(k));
  const grid = [
    ["模式", esc(modes[p.mode] || p.mode || "—")],
    ["分辨率", esc((p.size || []).join(" × ") || "—")],
    ["时长", durSec + " 秒"],
    ...(profiles[p.render_profile] ? [["画质", profiles[p.render_profile]]] : []),
    ...(p.render_profile && p.vram_plan?.budget_arg ? [
      ["显存预算", esc(p.vram_plan.budget_arg === "auto" ? "引擎自动" : p.vram_plan.budget_arg)],
      ["分段设置", p.vram_plan.window_frames ? `每段 ${p.vram_plan.window_frames} 帧 · 重叠 ${p.vram_plan.window_overlap} 帧` : "引擎自动"],
      ...(p.mode === "ref2va" && p.vram_plan.ref_cache_report
        ? [["参考缓存", esc(p.vram_plan.ref_cache_report)]] : []),
    ] : []),
    ["精度", esc(precisionLabel(p.family || "nvfp4", p.fidelity))],
    ["声音", esc(p.edit_version
      ? ({ preserve: "保留原声", generate: "生成声音", mute: "整片静音" })[p.sound] || "—"
      : p.audio === "none" ? "无声" : "自动生成")],
    ["采样方案", esc(speeds[p.lora] || p.lora || "—")],
    ...(p.lora?.startsWith("pika_") && opts.sampler
      ? [["采样器", esc(String(opts.sampler).toUpperCase())]]
      : []),
    ["随机种子", p.seed < 0 ? "每次随机" : esc(p.seed) + " " + btn("copySeed", icon("copy"), "复制种子") + btn("reuseSeed", icon("dices") + "用这个种子", "锁定该种子，回到创作栏用当前提示词再生成")],
    ["生成耗时", esc(sec(t.elapsed)) +
      (t.forecast ? ` <small>预估 ${esc(sec(t.forecast.mid))}</small>` : "")],
    ["提交时间", esc(date(t.created))],
    ...(modelName ? [["模型", esc(modelName), true]] : []),
    ...(p.vram_check
      ? [["显存", esc((p.vram_check.free_mb / 1024).toFixed(1) + " GiB 可用") +
          (p.vram_check.message ? ` <small>${esc(p.vram_check.message)}</small>` : ""), true]]
      : []),
    ...(p.edit_version
      ? [
          ["原片", esc(p.source), true],
          ["操作", esc((editLabels[p.direction] || "—") + " · " + (p.engine === "ref2va" ? "全能参考" : "首尾帧"))],
          ["原片范围", p.start === p.end ? "第 " + p.start + " 帧后" : "第 " + (p.start + 1) + "–" + p.end + " 帧"],
          ["衔接参考", (p.parts && p.auto_anchor
            ? "上一段生成画面"
            : (p.anchors || []).map(([, i]) => "第 " + (i + 1) + " 帧").join("、") || "无"), true],
          ["生成与接入", p.parts ? p.parts.length + " 段 · 等长合并" : p.frames + " 帧 → " + p.added + " 帧"],
        ]
      : p.mode === "continuation"
      ? [
          ["原片", esc(p.source), true],
          ["方向", {
            after: "片尾续拍",
            before: "片头补拍",
            middle: p.resume_frame > p.split_frame ? "局部替换" : "中间插入",
          }[p.direction] || "—"],
          ...(p.resume_frame > p.split_frame
            ? [
                ["衔接帧", `第 ${p.split_frame} 帧 → 第 ${p.resume_frame + 1} 帧`],
                ["替换范围", `第 ${p.split_frame + 1} 至 ${p.resume_frame} 帧`],
                ["新片段", `${p.total_frames - p.source_frames + p.resume_frame - p.split_frame} 帧`],
              ]
            : p.split_frame
              ? [["插入位置", (p.split_frame / 24).toFixed(2) + " 秒"]]
              : p.overlap_frames != null
                ? [["重叠替换", p.overlap_frames + " 帧"], ["新增", p.frames - 1 - p.overlap_frames + " 帧"]]
                : [["参考帧数", String(p.reference_frames ?? "—")]]),
        ]
      : []),
  ];
  const promptTab = p.prompt_expanded ? "expanded" : "";
  const promptTabs = p.prompt_expanded
    ? '<div class="versionTabs" role="tablist">' +
      '<button data-do="verTab" data-v="draft">原稿</button>' +
      '<button data-do="verTab" data-v="expanded" class="on">扩写稿</button></div>'
    : "";

  $("#details").innerHTML =
    `<div id="workMeta">${workMetaHTML(t)}</div>` +
    `<h2>生成信息</h2>` +
    `<div class="promptBlock" id="promptBlock" data-v="${promptTab || "draft"}">` +
    `<div class="pCapRow">${pCap("提示词")}${promptTabs}<span class="grow"></span>${ib("copyPrompt", "copy", "复制提示词")}</div>` +
    `<pre id="promptText">${versionPromptText(p, tags, promptTab)}</pre>` +
    `</div><div id="versionPanel"></div>` +
    (selected.length
      ? `<div class="pSection">${pCap("参考素材")}<div class="wrap">` +
        selected
          .map((id, i) => {
            const a = asset(id),
              label =
                p.mode === "fl2va"
                  ? i === 0 && p.first_frame
                    ? "首帧"
                    : "尾帧"
                  : referenceName(tags.get(id));
            return a
              ? previewButton(a, label, "workRefPreview")
              : "素材已缺失";
          })
          .join("") +
        "</div></div>"
      : "") +
    `<div class="pSection">${pCap("参数")}${paramRows(grid)}</div>` +
    (t.stage_times?.step ? "<details><summary>分阶段耗时</summary>" +
      detailRows(Object.fromEntries(Object.entries(phaseNames).map(([k,name]) => {
        const actual = k === "done" ? Math.max(0, t.elapsed - ["startup","loading","encode","step","decode"].reduce((sum,key) => sum + (t.stage_times[key] || 0), 0)) : t.stage_times[k];
        return [name, (actual == null ? "未记录" : phaseTime(actual)) +
          (t.forecast?.phases ? " · 预计 " + phaseTime(t.forecast.phases[k]) : "")];
      }))) + "</details>" : "") +
    (t.step_times?.length ? "<details><summary>采样耗时</summary>" +
      detailRows(Object.fromEntries(t.step_times.map(({index, through, seconds}) => [
        "第 " + index + (through > index ? "–" + through : "") + " 步",
        seconds < 60 ? seconds + " 秒" : sec(seconds)
      ]))) + "</details>" : "") +
    `<details><summary>引擎参数${extras.length ? " · " + extras.length + " 项" : ""}</summary>` +
    (extras.length
      ? detailRows(Object.fromEntries(extras.map(([k, v]) => [k, v.join(" · ")])))
      : "没有额外参数") +
    `</details>`;
  $(".viewerLayout").scrollTop = 0;
  $("#details").scrollTop = 0;
  renderVersions(t);
  $("#film").innerHTML = playlist()
    .map(
      (x) =>
        `<button data-open="${x.id}" class="${x.id === t.id ? "on" : ""}" title="${esc(title(x.params))}"><img loading="lazy" src="${cover(x)}" alt="${esc(title(x.params))}"></button>`,
    )
    .join("");
  const marked = $("#film .on");
  if (marked)
    $("#film").scrollTo({
      left:
        marked.offsetLeft -
        $("#film").offsetLeft -
        $("#film").clientWidth / 2 +
        marked.offsetWidth / 2,
      behavior: reducedMotion() ? "instant" : "smooth",
    });
  reveal($("#details"), 6);
  reveal(player, 0);
  resetCompare(p);
  player.poster = cover(t);
  player.src = t.result.url;
  player.loop = prefs.loop;
  player.playbackRate = parseFloat($("#rate").value);
  player.play().catch(() => {});
  syncPlayer();
}
function playlist() {
  const list = visible();
  return list.some((t) => t.id === current?.id) ? list : historyRows;
}
function move(n) {
  const list = playlist(),
    i = list.findIndex((t) => t.id === current?.id);
  if (list[i + n]) show(list[i + n]);
}
const seek = $("#seek"), timeLabel = $("#clock");
let progressFrame = 0, scrubbing = false;
const compare=$("#compareMode"), original=$("#originalVideo"), comparison=$("#compareStage"), wipe=$("#wipe");
function resetCompare(p) {
  compare.hidden=!p?.source;
  compare.value="";
  for(const b of compare.children)b.setAttribute("aria-pressed","false");
  comparison.dataset.view="";
  original.pause();
  original.hidden=wipe.hidden=true;
  original.removeAttribute("src");
  original.load();
}
compare.onclick=e=>{
  const b=e.target.closest("[data-option]");
  if(!b)return;
  compare.value=compare.value===b.dataset.option?"":b.dataset.option;
  for(const item of compare.children)item.setAttribute("aria-pressed",String(item.dataset.option===compare.value));
  comparison.dataset.view=compare.value;
  original.hidden=!compare.value;
  wipe.hidden=compare.value!=="wipe";
  if(!compare.value) return original.pause();
  if(!original.hasAttribute("src")) original.src="/files/output/"+encodeURIComponent(current.params.source);
  syncCompare();
};
original.onerror=()=>{
  if(!original.hasAttribute("src")) return;
  resetCompare();
  toast("原片无法读取，已退出对比");
};
wipe.oninput=()=>comparison.style.setProperty("--wipe",wipe.value+"%");
function syncCompare() {
  if(!compare.value || !original.readyState || !current) return;
  const p=current.params;
  if(p.edit_version===2&&p.timing){
    const {start,end,generated,last}=p.timing,now=player.currentTime*1e6;
    const delta=generated-(end-start),before=p.direction==="before";
    const inside=now>=start&&now<start+generated;
    const mapped=now<start?now:now>=start+generated?now-delta:before?now-delta:now;
    const hold=player.paused||player.seeking||inside&&(mapped<start||mapped>=end);
    const time=(inside?(start===end?(before?start:last):Math.max(start,Math.min(last,mapped))):mapped)/1e6;
    original.playbackRate=player.playbackRate;
    if(Math.abs(original.currentTime-time)>(hold ? .001 : .055))original.currentTime=time;
    if(hold)original.pause();else if(original.paused)original.play().catch(()=>{});
    return;
  }
  const n=p.source_frames, delta=p.total_frames-n;
  const start=p.start ?? p.split_frame ?? (p.direction==="before"?0:n-(p.overlap_frames||0));
  const end=p.end ?? p.resume_frame ?? (p.direction==="before"?(p.overlap_frames||0):p.direction==="after"?n:start);
  const head=p.direction==="before" || (p.direction==="whole" && p.extend_side==="before" && delta>0);
  const f=player.currentTime*24;
  const inEdit=f>=start && f<end+delta;
  const mapped=f<start?f:f>=end+delta?f-delta:Math.max(start,Math.min(Math.max(start,end-1),head?f-delta:f));
  const time=Math.min(n-1,mapped)/24;
  const hold=player.paused || player.seeking || (inEdit && (start===end || (head ? f-delta<start : f>=end)));
  if(original.playbackRate!==player.playbackRate) original.playbackRate=player.playbackRate;
  if(Math.abs(original.currentTime-time)>(hold ? .001 : .055)) original.currentTime=time;
  if(hold) original.pause();
  else if(original.paused) original.play().catch(()=>{});
}
original.onloadeddata=syncCompare;
original.onclick=()=>togglePlay();
for(const event of ["pause","seeked","ratechange","play","ended"]) player.addEventListener(event,syncCompare);
function paintProgress() {
  syncCompare();
  const duration = Number.isFinite(player.duration) ? player.duration : 0;
  const time = scrubbing ? duration * Number(seek.value) : player.currentTime;
  if (!scrubbing) seek.value = duration ? time / duration : 0;
  paintRange(seek);
  const label = clock(time) + " / " + clock(duration);
  if (timeLabel.textContent !== label) timeLabel.textContent = label;
}
function animateProgress() {
  paintProgress();
  progressFrame = !player.paused && !player.ended && !document.hidden
    ? requestAnimationFrame(animateProgress) : 0;
}
function restartProgress() {
  cancelAnimationFrame(progressFrame);
  animateProgress();
}
for (const event of ["playing", "pause", "ended", "emptied"])
  player.addEventListener(event, restartProgress);
document.addEventListener("visibilitychange", restartProgress);
for (const event of ["loadedmetadata", "durationchange", "seeked", "timeupdate"])
  player.addEventListener(event, () => { if (!progressFrame) paintProgress(); });
seek.onpointerdown = e => {
  if (!e.isPrimary || e.button !== 0) return;
  scrubbing = true;
  seek.setPointerCapture(e.pointerId);
};
seek.onlostpointercapture = () => { scrubbing = false; paintProgress(); };
seek.oninput = () => {
  if (Number.isFinite(player.duration)) player.currentTime = player.duration * Number(seek.value);
  paintProgress();
};

// The viewer and the original-clip preview share listening preferences only.
const viewerSound = $(".transport .playbackSound");
const previewSound = viewerSound.cloneNode(true);
previewSound.querySelector("input").id = "previewVolume";
const previewMute = previewSound.querySelector("button");
delete previewMute.dataset.do;
previewMute.onclick = toggleMute;
$("#citeFrame").before(previewSound);
function syncSound() {
  const silent = player.muted || player.volume === 0;
  const level = silent ? 0 : player.volume;
  const percent = Math.round(level * 100) + "%";
  for(const video of all("#framePair video")){video.volume=player.volume;video.muted=silent}

  for (const group of [viewerSound, previewSound]) {
    const button = group.querySelector("button"), slider = group.querySelector("input");
    const label = silent ? "取消静音" : "静音";
    if (button.getAttribute("aria-pressed") !== String(silent)) {
      button.innerHTML = icon(silent ? "volume-x" : "volume-2");
      button.setAttribute("aria-pressed", String(silent));
      button.setAttribute("aria-label", label);
      button.title = label;
    }
    slider.value = level;
    slider.setAttribute("aria-valuetext", percent);
    slider.title = "播放音量 " + percent;
    group.querySelector("output").textContent = percent;
    paintRange(slider);
  }
}
function toggleMute() {
  const silent = player.muted || !player.volume;
  if (!player.volume) player.volume = prefs.volume || 1;
  player.muted = !silent;
  syncSound();
}
for (const group of [viewerSound, previewSound]) {
  group.querySelector("input").oninput = e => {
    player.volume = Number(e.target.value);
    player.muted = !player.volume;
    syncSound();
  };
}
player.volume = prefs.volume > 0 && prefs.volume <= 1 ? prefs.volume : 1;
player.muted = !!prefs.muted;
player.addEventListener("volumechange", () => {
  if (player.volume) prefs.volume = player.volume;
  prefs.muted = player.muted || !player.volume;
  save("prefs", prefs);
  syncSound();
});
syncSound();

function syncPlayer() {
  paintProgress();
  $("[data-do=play]").innerHTML = icon(player.paused ? "play" : "pause");
  $("[data-do=loop]").innerHTML =
    icon("repeat") + "<span>循环" + (prefs.loop ? "开" : "关") + "</span>";
  $("[data-do=loop]").classList.toggle("on", prefs.loop);
  $(".viewerTop [data-do=star]").classList.toggle(
    "starred",
    favorites.has(current?.id),
  );
}
for (const event of ["play", "pause", "ended"])
  player.addEventListener(event, syncPlayer);
player.onerror = () => {
  if (player.hasAttribute("src")) toast("视频加载失败，请检查文件是否存在");
};
function togglePlay() {
  if (player.paused) return player.play();
  player.pause();
}
player.onclick = togglePlay;
function full() {
  return document.fullscreenElement
    ? document.exitFullscreen()
    : $("#stage").requestFullscreen();
}
player.ondblclick = full;
let stillBlob;
async function capture() {
  if (!player.videoWidth) throw Error("请等待视频载入");
  player.pause();
  if (document.fullscreenElement) await document.exitFullscreen();
  const c = document.createElement("canvas");
  c.width = player.videoWidth;
  c.height = player.videoHeight;
  c.getContext("2d").drawImage(player, 0, 0);
  stillBlob = await new Promise((resolve) => c.toBlob(resolve, "image/png"));
  $("#saveStill").href = $("#still").src = URL.createObjectURL(stillBlob);
  $("#capture").showModal();
}
$("#capture").onclose = () => URL.revokeObjectURL($("#still").src);
async function copy(s, field) {
  try {
    await navigator.clipboard.writeText(String(s));
  } catch (error) {
    if (!field) throw error;
    field.focus();
    field.select();
    if (!document.execCommand('copy')) return toast('地址已选中，按 Ctrl+C 复制');
  }
  toast("已复制");
}
async function action(a, el) {
  const t =
    tasks.find((x) => x.id === el?.closest("[data-task]")?.dataset.task) ||
    current ||
    historyRows.find(
      (x) =>
        x.id ===
        el?.closest(".card")?.querySelector("[data-open]")?.dataset.open,
    );
  switch (a) {
    case "selectMode":
      selecting = !selecting;
      selectedWorks.clear();
      gallery(true);
      return;
    case "selectAll":
      visible().forEach((x) => selectedWorks.add(x.id));
      gallery(true);
      return;
    case "clearSelection":
      selectedWorks.clear();
      gallery(true);
      return;
    case "bulkTrash":
      return changeWorks([...selectedWorks], "trash");
    case "removeWork":
      return changeWorks([t.id], "trash");
    case "trash":
      return showTrash();
    case "restoreAsset":
    case "purgeAsset":
      return changeAsset(
        el.closest("[data-file]").dataset.file,
        a === "restoreAsset" ? "restore" : "purge",
      );
    case "restore":
    case "purge":
      return changeWorks([el.closest("[data-deleted]").dataset.deleted], a);
    case "home":
    case "navWorks":
      onlyStars = false;
      $("[data-do=favorites]").classList.remove("starred");
      $("#filter").value = $("#search").value = "";
      staticLists();
      showView("works");
      break;
    case "navAssets":
      showView("assets");
      break;
    case "citeWork":
      return citeWork(t);
    case "citeAsset":
      return citeIntoPrompt(el.closest("[data-asset]")?.dataset.asset);
    case "tagWork":
      return openTagEditor("works", t?.id, el);
    case "tagAsset":
      return openTagEditor("assets", el.closest("[data-asset]")?.dataset.asset, el);
    case "renameWork":
      return openNameEditor("works", t?.id, el);
    case "renameAsset":
      return openNameEditor("assets", el.closest("[data-asset]")?.dataset.asset, el);
    case "deleteAsset":
      return removeAsset(el.closest("[data-asset]")?.dataset.asset);
    case "uploadAssets":
      $("#files").click();
      break;
    case "assetSearch":
      $("#assetSearch").hidden = !$("#assetSearch").hidden;
      if ($("#assetSearch").hidden) {
        $("#assetSearch").value = "";
        assetGallery(true);
      } else $("#assetSearch").focus();
      break;
    case "search":
      $("#search").hidden = !$("#search").hidden;
      if ($("#search").hidden) {
        $("#search").value = "";
        gallery(true);
      } else $("#search").focus();
      break;
    case "favorites":
      onlyStars = !onlyStars;
      el.classList.toggle("starred", onlyStars);
      gallery(true);
      break;
    case "star":
      favorites.has(t.id) ? favorites.delete(t.id) : favorites.add(t.id);
      save("stars", [...favorites]);
      gallery(true);
      syncPlayer();
      break;
    case "more":
      if (view === "assets") {
        assetLimit += 120;
        assetGallery(true);
      } else {
        limit += 60;
        gallery(true);
      }
      break;
    case "gpuInfo": {
      const box = $("#ask");
      box.innerHTML =
        '<div class="between"><h2>电脑负载</h2><small id="loadWindow"></small></div><div id="loadCharts"></div><p id="hostSummary"></p><h3>显卡与显存</h3><p id="gpuSummary"></p><h3>本机模型服务</h3><p id="gpuInventory"></p><small>只显示服务能识别的模型。桌面、其他程序和缓存也会占用显存。</small><footer><button class="primary">关闭</button></footer>';
      box.onclick = (e) => {
        if (e.target.closest("button")) box.close();
      };
      box.showModal();
      paintLoad();
      inventoryAt = 0;
      inspectModels();
      break;
    }
    case "queue":
      openDrawer(a);
      return refresh();
    case "sources":
      return sourceOpen(el, true, "above");
    case "assets":
    case "prefs":
      openDrawer(a);
      break;
    case "copyLanAddress": {
      const field = el.parentElement.querySelector('input');
      return copy(field.value,field);
    }
    case "lanToggle":
      return switchLanMode(lanShare && lanShare.mode && lanShare.mode !== "local" ? "local" : "lan");
    case "lanShareToggle":
      return switchLanMode(lanShare && lanShare.shared ? "lan" : "lan-share");
    case "lanRetry":
      return readLanShare(true);
    case "closeDrawer":
      closeDrawer();
      break;
    case "first":
    case "last":
      slot = a;
      openDrawer("assets");
      break;
    case "emptySlot":
      if (slot === "first") first = null;
      else last = null;
      closeDrawer();
      break;
    case "swap":
      [first, last] = [last, first];
      requestAnimationFrame(() => reveal($("#inputs"), 0));
      break;
    case "copyOtherFrame":
      if (slot === "first") first = last;
      else last = first;
      closeDrawer();
      break;
    case "remove":
      removeReference(el.dataset.id);
      break;
    case "clearRefs":
      if(editingAssets()){const {opt}=continuationSettings();for(const id of [...opt.refs])changeEditReference(opt,id);updateContinuation();drawDrawer();break}
      changeReferences([]);
      drawDrawer();
      break;
    case "upload":
      $("#files").click();
      break;
    case "delete":
      return removeAsset(el.closest(".asset").querySelector("[data-pick]").dataset.pick);
    case "mode":
      popup();
      openList(
        el,
        "mode",
        [
          ["auto", "全能参考"],
          ["framesMode", "首尾帧"],
        ],
        frameMode ? "framesMode" : "auto",
      );
      return;
    case "params":
    case "settings":
      openPanelParams(el);
      break;
    case "auto":
    case "framesMode":
      {
        const text = prompt.value;
        // 扩写自己换过模式：用户点回原来那种，就把素材按原样搬回原槽位。
        const actionOf = (m) => (m === "ref2va" ? "auto" : "framesMode");
        if (aiModeSwitch && actionOf(aiModeSwitch.from) === a) {
          const back = aiModeSwitch.before;
          frameMode = !!back.frameMode;
          refs = [...back.refs];
          first = back.first;
          last = back.last;
          aiModeSwitch = null;
        } else {
          // 手动换模式也把素材带过去：图放在「参考」还是「关键帧」，本来就该跟着走。
          const target = a === "framesMode" ? "fl2va" : "ref2va";
          const next = PromptMode
            ? PromptMode.retarget(target, { refs, first, last, frameMode }, (id) => asset(id)?.kind || "")
            : null;
          if (next) {
            frameMode = next.frameMode;
            refs = [...next.refs];
            first = next.first;
            last = next.last;
          } else {
            frameMode = a === "framesMode";
          }
        }
        prompt.value = text;
      }
      reveal($("#inputs"), 5);
      controls();
      if (structureOpen()) structurePanel?.refresh?.();
      popup();
      break;
    case "expand":
      expanded = !expanded;
      resizePrompt();
      restoreRange();
      break;
    case "dismiss":
      popup();
      break;
    case "reset":
      cfg = structuredClone(defaults);
      resolveSize();
      schedule = "now";
      controls();
      popup("settings", true);
      break;

    case "random": {
      // 骰子：摇一个种子。随机模式下顺手锁成「固定」，否则这个值根本不会被使用。
      const v = String(newSeed());
      const wasRandom = seedModeValue() === "random";
      cfg.seed = v;
      if (wasRandom) cfg.seedMode = "fixed";
      save("config", cfg);
      if (wasRandom) {
        controls();
        popup("settings", true);
      } else {
        const input = $("#seed");
        if (input) input.value = v;
      }
      paintSeedBar();
      toast((wasRandom ? "已取种子 " + v + "，切到固定" : "已换种子 " + v));
      break;
    }
    case "seedToggle":
      if (pop === "seeds") popup();
      seedToggle();
      break;
    case "seedHistory":
      popup(pop === "seeds" ? "" : "seeds", false, el);
      break;
    case "reuseSeed":
      if (!(t?.params?.seed >= 0)) break;
      closeViewer();
      pinSeed(t.params.seed);
      break;
    case "clear":
      prompt.value = "";
      // 清空就是清干净：扩写稿也一起丢掉，不然框里空的、生成时却还在用扩写稿。
      aiPlan = null;
      aiView = "expanded";
      aiChip();
      popup();
      resizePrompt();
      restoreRange();
      break;
    case "generate":
      return submit();
    case "pause":
      await api("queue/pause", { paused: !paused });
      paused = !paused;
      drawDrawer();
      break;
    case "jump":
      if (!t) throw Error("任务已结束，请刷新后再试");
      await api("tasks/" + t.id + "/jump", {});
      toast("已插队，当前任务结束后立刻开始");
      await refresh();
      break;
    case "cancelRestore": {
      if (!t) throw Error("任务已结束，请刷新后再试");
      await api("tasks/" + t.id + "/cancel", {});
      // 取消后把当时的参数和内容放回编辑区（会覆盖当前内容）。
      const missing = reuse(t, true);
      toast(missing === true ? "已取消 · 素材已缺失，其余参数已还原" : "已取消 · 参数和内容已还原");
      await refresh();
      break;
    }
    case "cancelDrop":
      if (!t) throw Error("任务已结束，请刷新后再试");
      await api("tasks/" + t.id + "/cancel", {});
      toast("已取消 · 未还原内容");
      await refresh();
      break;
    case "previousTaskPage":
    case "nextTaskPage":
      taskPage = shownTaskPage + (a === "nextTaskPage" ? 1 : -1);
      return refresh();
    case "plan":
      return openPlanner(null, el);
    case "reschedule":
      return openPlanner(t);
    case "viewTask": {
      const { task } = await api("tasks/" + encodeURIComponent(t.id));
      if (!task.output_available) throw Error("成品文件不可用");
      if (task.result.name.toLowerCase().endsWith(".mp4")) show(task);
      else location.href = task.result.url;
      break;
    }
    case "reuse":
      return reuse(t);
    case "extendVideo":
      return openContinuation(t);
    case "again": {
      const p = t.params;
      if (p.mode === "continuation") {
        if (p.parts || legacyDurationChanged(p)) return openContinuation(t, { ...p, seed: -1 });
        await api(p.edit_version?"video-edit":"continuation", {
          ...p,operation_id:"",seed:-1,prompt:p.original_prompt,
          auto_anchor:p.direction==="whole"?!!p.anchors?.length:p.auto_anchor,
        });
        closeViewer();
        toast("已使用新种子加入队列");
        await refresh();
        break;
      }
      if (ids(p).some((id) => !asset(id))) throw Error("原素材已缺失");
      const expanded = p.prompt_expanded || "";
      await api("submit", {
        ...p,
        prompt: expanded || (p.studio_prompt ? displayPrompt(p) : p.prompt),
        studio_prompt: expanded ? false : !!p.studio_prompt,
        bindings: p.studio_prompt && !expanded ? bindingsFor(displayPrompt(p), libraryTags(ids(p))) : {},
        draft: p.prompt_draft || p.original_prompt || "",
        expanded: expanded || undefined,
        version_root: p.version?.root || undefined,
        version_parent: t.id,
        seed: -1,
        scheduled_at: null,
        release_vram: false,
        idle_minutes: 0,
      });
      toast("已使用新种子加入队列");
      closeViewer();
      await refresh();
      break;
    }
    case "closeViewer":
      closeViewer();
      break;
    case "aiOpen":
      // 扩写已并进结构面板：有扩写稿就直接看扩写稿，没有就把光标放进左栏原稿。
      return structurePanel.open({
        source: aiPlan?.text ? "expanded" : "draft",
        focus: "draft",
      });
    case "aiSwitch":
      // 同一枚按钮来回切：扩写稿 ↔ 原稿。
      return showAiView(aiView === "draft" ? "expanded" : "draft");
    case "structure":
      return structurePanel.open();
    case "closeAiSetup":
      aiSetupDialog.close();
      break;
    case "aiSetup":
      return openAiSetup();
    case "aiSave":
      return saveAiSetup();
    case "aiTest":
      return testAiSetup();
    case "verTab": {
      const host = $("#promptBlock");
      if (!host || !current) break;
      const v = el.dataset.v;
      host.querySelectorAll("[data-do=verTab]").forEach((b) => b.classList.toggle("on", b.dataset.v === v));
      host.dataset.v = v || "draft";
      const node = $("#promptText");
      if (node)
        node.innerHTML = versionPromptText(
          current.params || {},
          workReferenceTags(current.params || {}),
          v,
        );
      break;
    }
    case "info":
      viewer.classList.toggle("hideInfo");
      if (innerWidth <= 760 && !viewer.classList.contains("hideInfo"))
        $("aside").scrollIntoView();
      break;
    case "play":
      return togglePlay();
    case "back":
    case "forward": {
      player.pause();
      if(t.params.edit_version===2){
        const index=t.nativeIndex??=(await api("video-timeline/"+encodeURIComponent(t.result.name))).index;
        if(current!==t)return;
        const i=Math.max(0,Math.min(index.frames.length-1,CanvasVideoTimeline.frameAt(index.frames,Math.round(player.currentTime*1e6))+(a==="back"?-1:1)));
        player.currentTime=(index.frames[i]+(index.frames[i+1]??index.duration))/2e6;
        break;
      }
      const frameCount = t.params.total_frames || t.params.frames;
      const i = Math.min(
        frameCount - 1,
        Math.floor(player.currentTime * 24 + 0.001),
      );
      player.currentTime =
        (Math.min(
          frameCount - 1,
          Math.max(0, i + (a === "back" ? -1 : 1)),
        ) +
          0.1) /
        24;
      break;
    }
    case "prev":
    case "next":
      move(a === "next" ? 1 : -1);
      break;
    case "full":
      return full();
    case "mute":
      return toggleMute();
    case "loop":
      player.loop = prefs.loop = !prefs.loop;
      save("prefs", prefs);
      syncPlayer();
      break;
    case "capture":
      return capture();
    case "closeCapture":
      $("#capture").close();
      break;
    case "copyPrompt":
      return copy(workPrompt(t.params));
    case "copySeed":
      if (t.params.seed >= 0) return copy(t.params.seed);
      break;
  }
  controls();
}
document.addEventListener("click", async (e) => {
  const el = e.target.closest("button,[data-open]");
  if (e.target.closest("#listMenu,#planner,#refLightbox,#continuation,#pickLibrary")) return;
  // 其他来源浮层只接管自己的按钮，其余点击仍然穿透给下面的逻辑。
  if (e.target.closest("#sourceMenu") && !e.target.closest("[data-source]")) return;
  // 悬停面板里的下拉是系统下拉菜单，要放行；面板其它位置仍然不接管点击。
  if (e.target.closest("#refPeek") && !e.target.closest("[data-list]")) return;
  if (e.target.closest("#ask") && !el?.dataset.list) return;
  if (!e.target.closest("#popup,.controls,#ask,#seedBar,.structParams") && pop) popup();
  if (!el) return;
  const d = el.dataset;
  if (d.source) return sourceAction(d.source, el);
  if (d.seedUse) return pinSeed(d.seedUse);
  if (d.tag !== undefined) return filterByTag(d.tagScope, d.tag);
  if (d.list) return showList(el);
  if (d.batchStep) return batchStep(Number(d.batchStep));
  if (d.durationStep)
    return durationIndex(+$("#durationSlider").value + Number(d.durationStep));
  if (d.seconds) return durationIndex(stops.indexOf(+d.seconds));
  if (d.do) return action(d.do, el);
  if (d.set) return setChoice(d.set, d.v);
  if (d.pick) return pick(d.pick);
  if (d.open && selecting && !viewer.open) return toggleSelected(d.open);
  if (d.open) return show(historyRows.find((t) => t.id === d.open));
  if (d.mention) return insertReference(d.mention, true);
  if (d.use) {
    const [a] = await upload(
      [
        new File([stillBlob], "frame-" + Date.now() + ".png", {
          type: "image/png",
        }),
      ],
      false,
    );
    $("#capture").close();
    closeViewer();
    frameMode = d.use !== "ref";
    if (frameMode) slot = d.use;
    pick(a.id);
    toast("已添加当前帧");
  }
});
document.addEventListener("change", async (e) => {
  const v = e.target.value;
  switch (e.target.id) {
    case "files": {
      const files = [...e.target.files];
      e.target.value = "";
      if (editingAssets()) await uploadEdit(files);
      else if (uploadIntoPrompt) {
        // 从「其他来源 / 素材库」里上传：直接写进提示词，和 @ 引用同一套动作。
        uploadIntoPrompt = false;
        const made = await upload(files, true);
        closePick();
        (made || []).forEach((a, i) => insertReference(a.id, i === 0));
      } else if (view === "assets" && !continuationDialog.open)
        await uploadToLibrary(files);
      else await upload(files);
      break;
    }

    case "hoverPref":
      prefs.hover = e.target.checked;
      save("prefs", prefs);
      break;
    case "loopPref":
      prefs.loop = e.target.checked;
      save("prefs", prefs);
      break;
    default:
      // A textarea blur fires before the adjacent button's click. Rebuilding
      // its icon here removes the pointer target and swallows that click.
      return;
  }
  controls();
});
document.addEventListener("input", (e) => {
  if (e.target.type === "range") paintRange(e.target);
  if (e.target.id === "durationSlider") return durationIndex(+e.target.value);
  if (e.target.id === "seed") {
    cfg.seed = e.target.value;
    save("config", cfg);
    paintSeedBar();
  }
});
window.addEventListener("resize", resizePrompt);
document.onkeydown = (e) => {
  if (e.isComposing || composing || lightbox.open || e.defaultPrevented) return;
  if (
    $("#planner").open ||
    $("#ask").open ||
    listAnchor ||
    $("#capture").open ||
    continuationDialog.open ||
    pickDialog.open ||
    drawer
  )
    return;
  if (viewer.open) {
    if (e.target.matches("input,select") && e.key !== "Escape" &&
        !(e.target.type === "range" && e.key.toLowerCase() === "m")) return;
    const a =
      {
        " ": "play",
        ArrowLeft: "back",
        ArrowRight: "forward",
        ArrowUp: "prev",
        ArrowDown: "next",
        f: "full",
        m: "mute",
        l: "loop",
      }[e.key] || { f: "full", m: "mute", l: "loop" }[e.key.toLowerCase()];
    if (a) {
      e.preventDefault();
      action(a);
    }
    return;
  }
  if (e.key === "Escape" && pop && $("#popup").closest("dialog")) {
    // 面板里的浮层（@ 列表 / 参数）只收浮层本身，别顺手把整个面板关掉。
    e.preventDefault();
    popup();
    return;
  }
  if (e.key === "Escape") popup();
  if (
    pop === "mention" &&
    ["ArrowDown", "Enter"].includes(e.key) &&
    RefComposer.active()?.isFocused()
  ) {
    e.preventDefault();
    const b = $("#popup button");
    if (e.key === "Enter") b?.click();
    else b?.focus();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    e.preventDefault();
    submit();
  }
};
viewer.oncancel = (e) => {
  e.preventDefault();
  closeViewer();
};
$("#drawer").oncancel = (e) => {
  e.preventDefault();
  closeDrawer();
};
$("#drawer").onclick = (e) => {
  if (
    e.target === $("#drawer") &&
    e.clientX < $("#drawer").getBoundingClientRect().left
  )
    closeDrawer();
};

const canImport = () => !lightbox.open && (continuationDialog.open ? !continuationSettings().hard : !viewer.open && (!drawer || drawer === "assets"));
function clearDrag() {
  document.body.classList.remove("dragging");
  all(".dropTarget").forEach((x) => x.classList.remove("dropTarget"));
  if (!uploading) hint("");
}
document.ondragover = (e) => {
  if (!e.dataTransfer.types.includes("Files")) return;
  e.preventDefault();
  if (!canImport() || uploading) {
    e.dataTransfer.dropEffect = "none";
    return;
  }
  e.dataTransfer.dropEffect = "copy";
  unfoldComposer();
  if (pop) popup();
  document.body.classList.add("dragging");
  const tile = e.target.closest(".tile[data-do=first],.tile[data-do=last]");
  all(".dropTarget").forEach((x) => {
    if (x !== tile) x.classList.remove("dropTarget");
  });
  tile?.classList.add("dropTarget");
  hint(
    tile
      ? "松开填入" + (tile.dataset.do === "first" ? "首帧" : "尾帧")
      : frameMode
        ? "松开添加帧图片"
        : "松开上传并加入参考素材",
  );
};
document.ondragleave = (e) => {
  if (!e.relatedTarget) clearDrag();
};
window.addEventListener("blur", clearDrag);
document.ondragend = clearDrag;
document.ondrop = (e) => {
  e.preventDefault();
  clearDrag();
  if (!canImport()) return;
  const target =
    e.target.closest(".tile[data-do=first],.tile[data-do=last]")?.dataset.do ||
    slot;
  if(continuationDialog.open) uploadEdit(e.dataTransfer.files);
  else if (view === "assets") uploadToLibrary([...e.dataTransfer.files]);
  else upload([...e.dataTransfer.files], true, target);
};
document.onpaste = (e) => {
  if (e.defaultPrevented || !canImport()) return;
  const files = [...e.clipboardData.files];
  if (!files.length) return; // Preserve normal text editing.
  e.preventDefault();
  if(continuationDialog.open) uploadEdit(files);
  else if (view === "assets") uploadToLibrary(files);
  else upload(files);
};
const galleryScroll = $("#galleryScroll"),
  dock = $("#dock"),
  composer = $("#composer"),
  openComposer = $("#openComposer");
let scrollOrigin = galleryScroll.scrollTop,
  previousTop = scrollOrigin,
  lastBrowse = -Infinity,
  lastMovement = -Infinity,
  holdOpenUntil = 0,
  foldTimer;
function resetBrowsing() {
  clearTimeout(foldTimer);
  foldTimer = undefined;
  scrollOrigin = galleryScroll.scrollTop;
  previousTop = scrollOrigin;
  lastMovement = -Infinity;
}
// Count net travel within one browsing gesture. Small corrections cancel out.
function farEnough() {
  const threshold = Math.max(150, Math.min(280, galleryScroll.clientHeight * .22));
  return Math.abs(galleryScroll.scrollTop - scrollOrigin) >= threshold;
}
function editingComposer() {
  return composing || uploading || pop || composer.contains(listAnchor) ||
    document.body.classList.contains("dragging");
}
for (const event of ["pointerdown", "input", "keydown"])
  dock.addEventListener(event, resetBrowsing, true);
// Layout changes and the automatic return to the newest work also fire scroll.
function markBrowsing() {
  lastBrowse = performance.now();
}
galleryScroll.addEventListener("wheel", markBrowsing, { passive: true });
galleryScroll.addEventListener("touchmove", markBrowsing, { passive: true });
galleryScroll.addEventListener("pointerdown", markBrowsing);
galleryScroll.addEventListener("pointermove", (e) => {
  if (e.buttons) markBrowsing();
});
galleryScroll.addEventListener("keydown", (e) => {
  if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(e.key))
    markBrowsing();
});
function unfoldComposer() {
  if (!composer.inert) return;
  resetBrowsing();
  holdOpenUntil = performance.now() + 1200;
  dock.classList.remove("folded");
  composer.inert = false;
  openComposer.inert = true;
  openComposer.setAttribute("aria-expanded", "true");
}
openComposer.onclick = restoreRange;
galleryScroll.addEventListener("scroll", () => {
  if (composer.inert) return;
  const now = performance.now();
  if (now < holdOpenUntil || now - lastBrowse > 500 || editingComposer()) {
    resetBrowsing();
    return;
  }
  if (now - lastMovement > 750) scrollOrigin = previousTop;
  lastMovement = now;
  previousTop = galleryScroll.scrollTop;
  if (!farEnough()) {
    clearTimeout(foldTimer);
    foldTimer = undefined;
    return;
  }
  // Allow a quick reversal or a return to editing, even during momentum scroll.
  foldTimer ??= setTimeout(foldComposer, 240);
});
function foldComposer() {
  foldTimer = undefined;
  if (!farEnough() || editingComposer()) return;
  if (composer.contains(document.activeElement)) {
    promptComposer.remember();
    document.activeElement.blur();
  }
  hidePeek();
  composer.inert = true;
  openComposer.inert = false;
  openComposer.setAttribute("aria-expanded", "false");
  dock.classList.add("folded");
}
// Let the editor and settings handle their own scroll, including at their edges.
$("#dock").addEventListener(
  "wheel",
  (e) => {
    if (e.ctrlKey || e.target.closest("#prompt,#popup") || !e.deltaY) return;
    const strip = e.target.closest("#inputs");
    const delta =
      e.deltaY * (e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? innerHeight : 1);
    if (strip && strip.scrollWidth > strip.clientWidth)
      strip.scrollLeft += delta;
    else {
      markBrowsing();
      galleryScroll.scrollTop += delta;
    }
    e.preventDefault();
  },
  { passive: false },
);
document.addEventListener(
  "error",
  (e) => {
    const im = e.target;
    if (im.tagName !== "IMG" || !im.src.includes("/files/cover/")) return;
    const n = Number(im.dataset.retry || 0);
    if (n >= 3) {
      im.alt = "封面暂不可用，点击播放";
      return;
    }
    im.dataset.retry = String(n + 1);
    setTimeout(
      () => {
        if (im.isConnected) im.src = im.src.split("?")[0] + "?retry=" + (n + 1);
      },
      900 * 2 ** n,
    );
  },
  true,
);

// Keep the last minute in this tab. A missing reading breaks the line.
const metrics = [
  ["CPU", "#bc9aff"],
  ["内存", "#75baff"],
  ["GPU", "#61dbb6"],
  ["显存", "#ffb77e"],
];
let samples = [],
  lastHost = {},
  lastGpu = {};
try {
  samples = JSON.parse(sessionStorage.getItem("tela.load") || "[]").filter(
    (s) => s.t > Date.now() - 62000 && Array.isArray(s.values),
  );
} catch {
  samples = [];
}
function sampleLoad(h, g) {
  lastHost = h;
  lastGpu = g;
  const t = Date.now();
  samples.push({
    t,
    values: [
      h.cpu,
      h.ram,
      g.gpu,
      g.total_mb ? (100 * g.used_mb) / g.total_mb : null,
    ],
  });
  samples = samples.filter((s) => s.t >= t - 62000 && s.t <= t);
  try {
    sessionStorage.setItem("tela.load", JSON.stringify(samples));
  } catch {}
  paintLoad();
}
function paintLoad() {
  const button = $("#gpu"),
    detail = $("#ask").open ? $("#loadCharts") : null;
  const labels = metrics.map(([name], i) => {
    const v = samples.at(-1)?.values[i];
    return Number.isFinite(v) ? Math.round(v) + "%" : "—";
  });
  for (const root of [button, detail]) {
    if (!root) continue;
    if (!root.querySelector(".meter"))
      root.innerHTML = metrics
        .map(
          ([name, color], i) =>
            `<span class="meter meter${i}" style="--tone:${color}"><span>${name}<b></b></span><canvas aria-hidden="true" data-series="${i}"></canvas></span>`,
        )
        .join("");
    labels.forEach(
      (v, i) => (root.children[i].querySelector("b").textContent = v),
    );
  }
  button.classList.remove("off");
  button.title = [
    lastGpu.name,
    ...metrics.map(([name], i) => name + " " + labels[i]),
    "点击查看最近一分钟和已加载模型",
  ]
    .filter(Boolean)
    .join(" · ");
  button.setAttribute("aria-label", button.title);
  if (detail)
    $("#hostSummary").textContent = lastHost.total
      ? "系统内存可用 " +
        (lastHost.available / 2 ** 30).toFixed(1) +
        " / " +
        (lastHost.total / 2 ** 30).toFixed(1) +
        " GiB"
      : "系统负载暂不可用";
  drawLoad();
}
function drawLoad() {
  if (document.hidden) return;
  const now = Date.now();
  const span = Math.min(
    60000,
    Math.max(10000, now - (samples[0]?.t || now) + 700),
  );
  const windowLabel = $("#ask[open] #loadWindow");
  if (windowLabel)
    windowLabel.textContent =
      "最近 " + Math.round(span / 1000) + " 秒 · 0–100%";
  for (const canvas of document.querySelectorAll(
    "#gpu canvas,#ask[open] canvas[data-series]",
  )) {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) continue;
    const ratio = Math.min(devicePixelRatio || 1, 2),
      i = +canvas.dataset.series,
      color = metrics[i][1];
    if (
      canvas.width !== Math.round(w * ratio) ||
      canvas.height !== Math.round(h * ratio)
    ) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    const c = canvas.getContext("2d");
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.clearRect(0, 0, w, h);
    const large = h > 40;
    c.fillStyle = "#ffffff14";
    for (const f of large ? [0, 0.5, 1] : [0])
      c.fillRect(0, Math.round(h - 4 - f * (h - 8)), w, 1);
    const fill = c.createLinearGradient(0, 0, 0, h);
    fill.addColorStop(0, color + "66");
    fill.addColorStop(1, color + "08");
    let line = [],
      prev = 0;
    function flush() {
      if (!line.length) return;
      c.beginPath();
      for (const [x, y] of line) c.lineTo(x, y);
      c.lineJoin = "round";
      c.lineCap = "round";
      c.strokeStyle = color;
      c.lineWidth = large ? 2 : 1.6;
      c.stroke();
      c.lineTo(line.at(-1)[0], h);
      c.lineTo(line[0][0], h);
      c.closePath();
      c.fillStyle = fill;
      c.fill();
      line = [];
    }
    for (const s of samples) {
      const v = s.values[i];
      if (s.t - prev > 4500 || !Number.isFinite(v)) flush();
      prev = s.t;
      if (!Number.isFinite(v)) continue;
      line.push([
        w - 4 - ((now - s.t) * (w - 8)) / span,
        h - 4 - (v * (h - 8)) / 100,
      ]);
    }
    const end = line.at(-1);
    flush();
    if (end && now - prev < 4500) {
      c.beginPath();
      c.arc(...end, large ? 3 : 2.4, 0, 2 * Math.PI);
      c.fillStyle = color;
      c.fill();
    }
  }
}
setInterval(() => {
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) drawLoad();
}, 200);
window.addEventListener("resize", drawLoad);

let refreshCount = 0,
  running = false;
async function refresh() {
  if (running) return;
  running = true;
  try {
    const page = drawer === "queue" ? taskPage : shownTaskPage;
    const [q, state] = await Promise.all([
      api("tasks?include_active=true&limit=" + taskPageSize + "&offset=" + page * taskPageSize),
      api("queue/state"),
    ]);
    const sig = () =>
      JSON.stringify([
        paused,
        moreTasks,
        tasks.map((t) => [
          t.id,
          t.status,
          t.scheduled_at,
          t.params.release_vram,
          t.params.idle_minutes,
          t.queue_rank ?? "",
          t.output_available,
        ]),
      ]);
    const old = sig();
    const wasActive = new Set(active().map((t) => t.id));
    const pageChanged = shownTaskPage !== page;
    shownTaskPage = page;
    moreTasks = q.has_more;
    tasks = q.tasks;
    paused = state.paused;
    idleSeconds = state.idle_seconds;
    idleGpu = state.idle_gpu;
    sampleLoad(state.host || {}, idleGpu || {});
    inspectModels();
    paintIdleGpu();
    if (planner.open && draftPlan?.kind === "idle") updatePlanSummary();
    const changed = old !== sig();
    if (changed || refreshCount % 12 === 0) {
      historyRows = (
        await api("history?limit=5000&compact=true")
      ).history.filter((t) => t.result?.url?.endsWith(".mp4"));
      const previous = assets;
      const newer = (await api("assets")).assets;
      if (assets === previous && JSON.stringify(newer) !== JSON.stringify(previous)) {
        syncAssetList(newer);
        controls();
        if (drawer === "assets") drawDrawer();
        if (view === "assets") assetGallery(true);
      }
    }
    if (tasks.some((t) => t.status === "failed" && wasActive.has(t.id)))
      toast("任务失败，请在任务列表查看原因");
    if (drawer === "queue") {
      if (changed || pageChanged) {
        drawDrawer();
        if (pageChanged) $("#drawerBody").scrollTop = 0;
      }
      else
        for (const t of active()) {
          const el = $('[data-task="' + t.id + '"] .live');
          if (el) el.innerHTML = status(t);
          // 预览块里的计时和进度条跟着刷，不用整块重绘
          const clockEl = $('[data-task="' + t.id + '"] .taskClock');
          if (clockEl) clockEl.textContent = clock(t.elapsed);
          const barEl = $('[data-task="' + t.id + '"] .taskBar b');
          if (barEl && t.prog) barEl.style.width = Math.min(100, Math.round(t.prog.pct)) + "%";
        }
    }
    if (changed) refreshAt = 0;
    gallery();
    // 历史/任务列表更新后，种子历史才有内容
    paintSeedBar();
    refreshCount++;
  } catch (e) {
    idleGpu = null;
    sampleLoad({}, {});
    inspectModels();
    $("#gpu").classList.add("off");
    $("#gpu").title = e.message;
    refreshCount = 0;
  } finally {
    running = false;
  }
}
async function init() {
  if (cfg.layoutVersion !== 2) {
    cfg.aspect = "智能";
    cfg.tier = 1;
    cfg.layoutVersion = 2;
    delete cfg.exact;
  }
  cfg.frames = stops.find((n) => n >= cfg.frames) || stops.at(-1);
  staticLists();
  all("input[type=range]").forEach(paintRange);
  presets = await api("presets");
  await loadModelInventory(presets);
  assets = presets.assets;
  tags = await api("tags").catch(() => ({ works: {}, assets: {} }));
  names = await api("names").catch(() => ({ works: {}, assets: {} }));
  if(presets.installed?.gpu?.mb && presets.installed.gpu.mb<15000){defaults.tier=0;if(!storage("config",null))cfg.tier=0}
  const saved = JSON.parse(sessionStorage.getItem("tela.draft") || "null");
  if (saved) {
    refs = saved.refs.filter(asset);
    first = asset(saved.first)?.id || null;
    last = asset(saved.last)?.id || null;
    frameMode = saved.frameMode;
    prompt.value = remap(saved.text, saved.bindings, referenceTags(refs));
    // 刷新前存下的扩写稿/原稿一起接回来，不然一刷新就只剩框里那一份了。
    if (saved.plan?.text) {
      aiPlan = { text: saved.plan.text, draft: saved.plan.draft || "", root: "", parent: "",
                 mode: saved.plan.mode || "" };
      aiView = saved.view === "draft" ? "draft" : "expanded";
    }
    aiChip();
  }
  // 打开页面先记一份快照：之后手改镜头时间，才认得出改的是哪一镜的边界。
  snapshotTimeline();
  columns();
  controls();
  gallery(true);
  await refresh();
  setInterval(refresh, 1500);
  // 页面一打开就备好局域网状态，之后一分钟内反复开设置都不再请求
  void readLanShare();
  if (sessionStorage.getItem("studio.reopenPrefs")) {
    sessionStorage.removeItem("studio.reopenPrefs");
    openDrawer("prefs");
  }
}

// A shared keyboard-accessible floating menu for toolbar, settings and playback.
const listMenu = document.createElement("div");
listMenu.id = "listMenu";
listMenu.setAttribute("popover", "manual");
listMenu.setAttribute("role", "listbox");
let listAnchor = null;
// 有些下拉不是「换掉按钮上的值」，而是拿选中项去改别的元素（运镜芯片就是这么用的）：
// openList 时挂一个回调，选中就直接交给它，不再去动按钮的文字。
let listPick = null;
const filters = [
  ["", "全部"],
  ["t2v", "文生视频"],
  ["ref2va", "参考生视频"],
  ["fl2va", "首尾帧"],
];
const rates = ["0.25", "0.5", "1", "1.5", "2"].map((v) => [v, v + "×"]);
function paintRange(el) {
  const n =
    (100 * (+el.value - Number(el.min || 0))) /
    (Number(el.max || 100) - Number(el.min || 0));
  // 时长滑杆的填充从滑块圆心算起，和刻度共用同一个缩进，才不会差半颗滑块。
  // 注意不能写 calc(... * 数字)：Chrome 不认 calc 里的乘法，整条背景会失效。
  const p = n / 100;
  el.style.setProperty(
    "--fill",
    el.id === "durationSlider"
      ? `calc(${(100 * p).toFixed(3)}% + ${(8.5 - 17 * p).toFixed(2)}px)`
      : n + "%",
  );
}
function staticLists() {
  const f = $("#filter"),
    r = $("#rate"),
    af = $("#assetFilter");
  f.innerHTML =
    filters.find((x) => x[0] === f.value)[1] + icon("chevron-down", "chev");
  if (!r.value) r.value = "1";
  r.innerHTML = r.value + "×" + icon("chevron-down", "chev");
  if (af) {
    af.value = af.value || "";
    af.innerHTML =
      (assetFilters.find((x) => x[0] === af.value) || assetFilters[0])[1] +
      icon("chevron-down", "chev");
    af.dataset.items = JSON.stringify(assetFilters);
  }
}
function listButton(k, items, value, attrs = "") {
  return `<button type="button" class="listButton" data-list="${k}"${attrs} data-items="${esc(JSON.stringify(items))}" value="${esc(value)}" aria-haspopup="listbox">${esc(items.find((x) => x[0] === value)?.[1] || value)}${icon("chevron-down", "chev")}</button>`;
}
function closeList(focus = false) {
  const a = listAnchor;
  listAnchor = null;
  if (listMenu.matches(":popover-open")) listMenu.hidePopover();
  listMenu.remove();
  a?.setAttribute("aria-expanded", "false");
  if (focus) a?.focus({ preventScroll: true });
}
function positionList() {
  if (!listAnchor?.isConnected) return closeList();
  // 下拉如果在弹窗里，可用空间要按弹窗边界算，否则会从面板底部探出去。
  const scope = listAnchor.closest("dialog");
  const box = scope ? scope.getBoundingClientRect() : null;
  const topEdge = box ? box.top : 0;
  const bottomEdge = box ? box.bottom : innerHeight;
  const leftEdge = box ? box.left : 0;
  const rightEdge = box ? box.right : innerWidth;
  const r = listAnchor.getBoundingClientRect(),
    below = bottomEdge - r.bottom - 12,
    above = r.top - topEdge - 12;
  // 面板里的下拉如果落在下半屏，优先向上展开，免得压住底部按钮。
  const preferUp = box ? r.top - topEdge > bottomEdge - r.bottom : false;
  const up = listAnchor.id === "mode" || preferUp ||
    (below < Math.min(310, listMenu.scrollHeight + 10) && above > below);
  const minWidth = listAnchor.dataset.wide
    ? 236
    : listMenu.dataset.key === "camera"
      ? 280
      : listMenu.dataset.key?.startsWith("camera")
        ? 190
      : listAnchor.id === "mode"
        ? 202
        : 156;
  const w = Math.min(rightEdge - leftEdge - 24, Math.max(minWidth, r.width));
  Object.assign(listMenu.style, {
    width: w + "px",
    maxHeight: Math.min(324, Math.max(96, up ? above : below)) + "px",
    left: Math.max(leftEdge + 12, Math.min(rightEdge - w - 12, r.left)) + "px",
    top: up ? "auto" : r.bottom + 7 + "px",
    bottom: up ? innerHeight - r.top + 7 + "px" : "auto",
    transformOrigin: up ? "bottom" : "top",
  });
}
function showList(el) {
  const items =
    el.id === "filter"
      ? filters
      : el.id === "rate"
        ? rates
        : JSON.parse(el.dataset.items);
  openList(el, el.dataset.list, items, el.value);
}
function openList(el, key, items, value, onPick) {
  $("#toast").hidden = true;
  if (el === listAnchor) {
    closeList();
    return;
  }
  closeList();
  listAnchor = el;
  listPick = typeof onPick === "function" ? onPick : null;
  el.setAttribute("aria-expanded", "true");
  el.setAttribute("aria-haspopup", "listbox");
  listMenu.dataset.key = key;
  listMenu.setAttribute(
    "aria-label",
    el.getAttribute("aria-label") || el.textContent,
  );
  // items 形如 [值, 文字] 或 [值, 文字, 说明]；值写 null 就是一条分组标题。
  listMenu.innerHTML = items
    .map(
      ([v, label, desc]) =>
        v === null
          ? `<div class="listGroup" role="presentation">${esc(label)}</div>`
          : `<button role="option" aria-selected="${v === value}" data-value="${esc(v)}">${key === "mode" ? icon(v === "auto" ? "reference" : "keyframes") : ""}${esc(label)}${desc ? `<small>${esc(desc)}</small>` : ""}<span class="grow"></span>${v === value ? icon("check") : ""}</button>`,
    )
    .join("");
  (document.fullscreenElement || el.closest("dialog") || document.body).append(
    listMenu,
  );
  listMenu.showPopover();
  positionList();
  const selected =
    listMenu.querySelector("[aria-selected=true]") ||
    listMenu.querySelector("button[role=option]") || listMenu.firstElementChild;
  selected.focus({ preventScroll: true });
  // 选中项已经在首屏里就别滚：滚了反而会把菜单最上面的两项挤出去（运镜菜单的幅度/速度入口）。
  const beyond = selected.offsetTop + selected.offsetHeight > listMenu.clientHeight;
  listMenu.scrollTop = beyond
    ? Math.max(0, selected.offsetTop - listMenu.clientHeight / 2 + selected.offsetHeight / 2)
    : 0;
}

// ================================================================ 其他来源
// @ 列表底部的「其他来源」：悬停（或点击）在右侧弹出一层菜单，和右键菜单一个感觉。
// 用 popover 挂到 top-layer，才不会被 #popup 的滚动容器裁掉。
const sourceMenu = document.createElement("div");
sourceMenu.id = "sourceMenu";
sourceMenu.setAttribute("popover", "manual");
sourceMenu.setAttribute("role", "menu");
sourceMenu.setAttribute("aria-label", "其他来源");
let sourceAnchor = null,
  sourceOpenTimer,
  sourceHideTimer;
function sourceHide() {
  clearTimeout(sourceOpenTimer);
  clearTimeout(sourceHideTimer);
  sourceAnchor = null;
  if (sourceMenu.matches(":popover-open")) sourceMenu.hidePopover();
  sourceMenu.remove();
}
function sourceHideSoon() {
  clearTimeout(sourceHideTimer);
  sourceHideTimer = setTimeout(sourceHide, 220);
}
function sourceOpen(anchor, now = false, place = "right") {
  if (!anchor?.isConnected) return;
  clearTimeout(sourceOpenTimer);
  clearTimeout(sourceHideTimer);
  if (sourceAnchor === anchor && sourceMenu.matches(":popover-open")) return;
  const render = () => {
    if (!anchor.isConnected) return;
    closeList();
    sourceAnchor = anchor;
    sourceMenu.innerHTML =
      `<button role="menuitem" data-source="upload">${icon("upload")}<span class="srcText"><b>上传文件</b><small>从电脑选图片、视频或音频</small></span></button>` +
      `<button role="menuitem" data-source="library">${icon("grid-3x3")}<span class="srcText"><b>素材库</b><small>挑已有的创作和素材</small></span></button>`;
    (anchor.closest("dialog") || document.fullscreenElement || document.body).append(sourceMenu);
    sourceMenu.showPopover();
    const r = anchor.getBoundingClientRect(),
      w = sourceMenu.offsetWidth,
      h = sourceMenu.offsetHeight;
    // 两种摆放：@ 面板里贴在行右侧；素材格上方的加号按钮则向上展开。
    const left =
      place === "above"
        ? r.left
        : r.right + 8 + w > innerWidth - 8
          ? r.left - w - 8
          : r.right + 8;
    const top = place === "above" ? r.top - h - 8 : r.bottom - h;
    Object.assign(sourceMenu.style, {
      left: Math.max(8, Math.min(innerWidth - w - 8, left)) + "px",
      top: Math.max(8, Math.min(innerHeight - h - 8, top)) + "px",
    });
    // 悬停展开时不抢焦点，免得提示词的输入光标被打断；点击展开才聚焦。
    if (now) sourceMenu.querySelector("[data-source=upload]")?.focus({ preventScroll: true });
  };
  if (now) render();
  else sourceOpenTimer = setTimeout(render, 110);
}

// ================================================================ 素材库弹窗
// 挑素材专用：把主页的「创作 / 素材库」两栏搬进弹窗，支持搜索，选中即写进提示词。
const pickDialog = $("#pickLibrary");
let pickTab = "assets",
  uploadIntoPrompt = false,
  pickQuery = "";
function pickCard(item, isWork) {
  const label = isWork ? workName(item) : assetName(item);
  const kind = isWork ? "video" : item.kind;
  return `<button type="button" class="pickCard" data-pick-id="${esc(item.id)}" data-pick-kind="${isWork ? "work" : "asset"}" aria-label="选择 ${esc(label)}">
    <span class="pickArt">${
      isWork
        ? `<span class="thumbMedia">${icon("video")}<img class="thumbCover" loading="lazy" src="${cover(item)}" alt="" onerror="this.remove()"></span>`
        : thumb(item)
    }<span class="pickKind">${kindIcon(kind)}</span></span>
    <span class="pickLabel">${esc(label.slice(0, 44) || "未命名")}</span>
  </button>`;
}
function pickMatches(parts) {
  return (
    !pickQuery || parts.join(" ").toLowerCase().includes(pickQuery)
  );
}
function pickRender() {
  if (!pickDialog.open) return;
  const works = historyRows.filter(
    (t) =>
      t.result?.url &&
      pickMatches([
        workName(t),
        raw(t.params),
        t.params?.seed,
        names.works[t.id] || "",
        tagList("works", t.id).join(" "),
      ]),
  );
  const listed = assets.filter((a) =>
    pickMatches([
      assetName(a),
      a.name,
      a.name.replace(/\.[^.]+$/, ""),
      a.tag,
      names.assets[a.id] || "",
      tagList("assets", a.id).join(" "),
    ]),
  );
  $("#pickWorkCount").textContent = works.length;
  $("#pickAssetCount").textContent = listed.length;
  all("[data-pick]", pickDialog).forEach((b) => {
    const on = b.dataset.pick === pickTab;
    b.setAttribute("aria-selected", on);
    b.tabIndex = on ? 0 : -1;
  });
  const isWork = pickTab === "works",
    items = (isWork ? works : listed).slice(0, 300);
  $("#pickGrid").innerHTML =
    items.map((x) => pickCard(x, isWork)).join("") ||
    `<div class="empty">${icon("search")}没找到匹配的内容</div>`;
  reveal($("#pickGrid"), 6);
  $("#pickGrid").scrollTop = 0;
  bindHover(
    "#pickGrid .pickCard",
    (el) => {
      const id = el.dataset.pickId;
      if (el.dataset.pickKind === "work") {
        const t = historyRows.find((x) => x.id === id);
        return t?.result?.url ? { url: t.result.url, poster: cover(t) } : null;
      }
      const a = asset(id);
      return a?.kind === "video" ? { url: assetUrl(a), poster: assetCover(a) } : null;
    },
    true,
  );
}
function openPick(tab = "assets") {
  pickTab = tab === "works" ? "works" : "assets";
  pickQuery = "";
  $("#pickSearch").value = "";
  popup();
  sourceHide();
  closeDrawer();
  pickRender();
  if (!pickDialog.open) pickDialog.showModal();
  pickRender();
  $("#pickSearch").focus({ preventScroll: true });
}
function closePick() {
  if (pickDialog.open) pickDialog.close();
  $("#files").dataset.intent = "";
}
async function pickChoose(card) {
  const id = card.dataset.pickId;
  closePick();
  if (card.dataset.pickKind === "work") {
    const t = historyRows.find((x) => x.id === id);
    if (!t) return toast("这条作品已不存在");
    if (frameMode) return toast("首尾帧只接受图片，引用成片请先切回参考生视频");
    const r = await api("assets/from-work", { id: t.id });
    syncAssetList(r.all);
    assetKey = "";
    controls();
    insertReference(r.asset.id, true);
    return toast("已引用 " + (referenceTags(refs).get(r.asset.id) || "成片"));
  }
  insertReference(id, true);
  toast("已引用 " + (referenceTags(refs).get(id) || "素材"));
}
function sourceAction(kind, el) {
  if (kind === "more") return sourceOpen(el, true);
  sourceHide();
  popup();
  if (kind === "upload") {
    uploadIntoPrompt = true;
    $("#files").click();
    return;
  }
  if (kind === "library") openPick("assets");
}
// 悬停展开、移开收起；移进浮层时取消收起，鼠标能顺着斜着划过去。
$("#popup").addEventListener("pointerover", (e) => {
  const row = e.target.closest("[data-source=more]");
  if (row) sourceOpen(row);
});
$("#popup").addEventListener("pointerout", (e) => {
  if (e.target.closest("[data-source=more]")) sourceHideSoon();
  else if (sourceAnchor && !e.target.closest("#sourceMenu")) sourceHideSoon();
});
sourceMenu.addEventListener("pointerenter", () => {
  clearTimeout(sourceHideTimer);
});
sourceMenu.addEventListener("pointerleave", sourceHideSoon);
// 文件选择框取消时不会有 change 事件：回到页面的 1.2 秒后自动放弃这次的「写进提示词」意图。
let uploadIntentTimer;
window.addEventListener("focus", () => {
  if (!uploadIntoPrompt) return;
  clearTimeout(uploadIntentTimer);
  uploadIntentTimer = setTimeout(() => (uploadIntoPrompt = false), 1200);
});

pickDialog.addEventListener("click", async (e) => {
  e.stopPropagation();
  const upload = e.target.closest("[data-do=pickUpload]");
  if (upload) {
    uploadIntoPrompt = true;
    $("#files").click();
    return;
  }
  if (e.target.closest("[data-do=closePick]")) return closePick();
  const tab = e.target.closest("[data-pick]");
  if (tab) {
    pickTab = tab.dataset.pick === "works" ? "works" : "assets";
    return pickRender();
  }
  const card = e.target.closest("[data-pick-id]");
  if (card) {
    try {
      await pickChoose(card);
    } catch (err) {
      toast(err.message || "引用失败");
    }
    return;
  }
  if (e.target === pickDialog) closePick();
});
pickDialog.oncancel = (e) => {
  e.preventDefault();
  closePick();
};
$("#pickSearch").oninput = () => {
  pickQuery = $("#pickSearch").value.toLowerCase().trim();
  pickRender();
};
pickDialog.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const card = e.target.closest("[data-pick-id]") || pickDialog.querySelector(".pickCard");
  if (card) {
    e.preventDefault();
    card.click();
  }
});

function changeColumns(count) {
  const grid = view === "assets" ? $("#assetGrid") : $("#grid");
  const viewport = galleryScroll.getBoundingClientRect();
  const visible = (r) => r.bottom > viewport.top && r.top < viewport.bottom;
  const cards = [...grid.querySelectorAll(".card")];
  // Capture the current frame so another choice can interrupt a running reflow.
  const before = cards.map((card) => card.getBoundingClientRect());
  const anchor = before.findIndex(visible);
  for (const card of cards)
    for (const animation of card.getAnimations())
      if (animation.id === "columns") animation.cancel();

  preferredColumns = count;
  save("columns", count);
  const scrolled = galleryScroll.scrollTop > 0;
  columns();
  if (scrolled && anchor >= 0) {
    const old = before[anchor];
    const next = cards[anchor].getBoundingClientRect();
    const offset = old.top - viewport.top;
    // Keep the same part of a partially visible card in view as it resizes.
    const target = offset < 0 ? offset * next.height / old.height : offset;
    galleryScroll.scrollTop += next.top - viewport.top - target;
  }
  lastBrowse = -Infinity;
  resetBrowsing();
  if (reducedMotion()) return;

  const after = cards.map((card) => card.getBoundingClientRect());
  cards.forEach((card, i) => {
    const from = before[i], to = after[i];
    if ((!visible(from) && !visible(to)) || !to.width || !to.height) return;
    const dx = from.left - to.left, dy = from.top - to.top;
    if (!dx && !dy && from.width === to.width && from.height === to.height) return;
    card.animate(
      [
        {
          transformOrigin: "top left",
          transform: `translate(${dx}px, ${dy}px) scale(${from.width / to.width}, ${from.height / to.height})`,
        },
        { transformOrigin: "top left", transform: "none" },
      ],
      { id: "columns", duration: 460, easing: "cubic-bezier(.32, 0, .2, 1)" },
    );
  });
}
listMenu.onclick = (e) => {
  e.stopPropagation();
  const item = e.target.closest("[data-value]");
  if (!item) return;
  const key = listMenu.dataset.key,
    v = item.dataset.value,
    a = listAnchor;
  const pick = listPick;
  closeList(true);
  // 自定义下拉（运镜芯片等）：选中项直接交给回调，按钮本身不用改文字。
  if (pick) return pick(v);
  if (key === "columns") return changeColumns(Number(v));
  if (key === "mode") return action(v, a);
  if (key === "assetFilter") {
    a.value = v;
    assetKind = v;
    staticLists();
    assetGallery(true);
    return;
  }
  if (key === "filter" || key === "rate") {
    a.value = v;
    staticLists();
    if (key === "filter") gallery(true);
    else player.playbackRate = +v;
    return;
  }
  // 其它下拉（参考角色等）：换掉按钮上的文字和值，再抛 change 交给调用方处理，
  // 这样别处照旧监听 onchange，不必为每个下拉写一套选择逻辑。
  const options = JSON.parse(a.dataset.items || "[]");
  a.value = v;
  a.innerHTML =
    esc(options.find((x) => x[0] === v)?.[1] || v) + icon("chevron-down", "chev");
  a.dispatchEvent(new Event("change", { bubbles: true }));
};
document.addEventListener(
  "pointerdown",
  (e) => {
    if (
      listAnchor &&
      !listMenu.contains(e.target) &&
      !listAnchor.contains(e.target)
    )
      closeList();
  },
  true,
);
document.addEventListener(
  "keydown",
  (e) => {
    if (!listAnchor) return;
    const choices = [...listMenu.children],
      i = choices.indexOf(document.activeElement);
    if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeList(true);
      return;
    }
    const pos = {
      ArrowDown: i + 1,
      ArrowUp: i - 1,
      Home: 0,
      End: choices.length - 1,
    }[e.key];
    if (pos !== undefined) {
      e.preventDefault();
      e.stopImmediatePropagation();
      choices[(pos + choices.length) % choices.length].focus();
    }
  },
  true,
);
window.addEventListener("resize", () => closeList());
document.addEventListener(
  "scroll",
  (e) => {
    if (listAnchor && !listMenu.contains(e.target)) positionList();
  },
  true,
);
document.addEventListener("close", () => closeList(), true);
document.addEventListener("fullscreenchange", () => closeList());
const two = (n) => String(n).padStart(2, "0");
function localTime(t) {
  return (
    t.getFullYear() +
    "-" +
    two(t.getMonth() + 1) +
    "-" +
    two(t.getDate()) +
    "T" +
    two(t.getHours()) +
    ":" +
    two(t.getMinutes())
  );
}
const reducedMotion = () =>
  matchMedia("(prefers-reduced-motion: reduce)").matches;
function reveal(el, dy = 6) {
  if (!el || reducedMotion()) return;
  el.animate(
    [
      { opacity: 0.55, transform: dy ? "translateY(" + dy + "px)" : "none" },
      { opacity: 1, transform: "none" },
    ],
    { duration: 200, easing: "cubic-bezier(.2,.7,.2,1)" },
  );
}
const planner = $("#planner");
let draftPlan = null, plannerAnchor = null;
const planLabel = () =>
  schedule === "now"
    ? "马上"
    : schedule === "idle"
      ? "闲时 · " + idleMinutes + " 分钟"
      : "定时 · " + when.slice(5).replace("T", " ");
function planPayload(kind, value, minutes, release = false) {
  if (kind === "idle") return { idle_minutes: minutes, scheduled_at: null };
  if (kind === "now") return { idle_minutes: 0, scheduled_at: null };
  const t = new Date(value);
  if (!Number.isFinite(+t) || localTime(t) !== value || +t <= Date.now())
    throw Error("请选择有效的未来时间");
  return {
    scheduled_at: String(+t / 1000),
    idle_minutes: 0,
    release_vram: release,
  };
}
function dayString(t) {
  return localTime(t).slice(0, 10);
}
function monthOf(value) {
  return new Date(value.slice(0, 7) + "-01T12:00");
}
function defaultStart() {
  return localTime(
    new Date(Math.ceil((Date.now() + 3600000) / 1800000) * 1800000),
  );
}
function openPlanner(task = null, anchor = null) {
  popup();
  closeList();
  $("#toast").hidden = true;
  const kind = task
    ? task.params.idle_minutes
      ? "idle"
      : task.scheduled_at
        ? "at"
        : "now"
    : schedule;
  let value = task?.scheduled_at
    ? localTime(new Date(task.scheduled_at * 1000))
    : when;
  if (!(Date.parse(value) > Date.now())) value = defaultStart();
  draftPlan = {
    task,
    kind,
    value,
    month: monthOf(value),
    minutes: task?.params.idle_minutes || idleMinutes,
    release: task?.scheduled_at ? !!task.params.release_vram : releaseVram,
  };
  plannerAnchor = anchor;
  planner.classList.toggle("aboveControl", Boolean(anchor));
  planner.showModal();
  renderPlan();
  positionComposerMenus();
}
function calendar() {
  const { month, value } = draftPlan,
    y = month.getFullYear(),
    m = month.getMonth();
  const today = dayString(new Date()),
    offset = (month.getDay() + 6) % 7;
  const cells = Array.from({ length: 42 }, (_, i) => {
    const date = new Date(y, m, i - offset + 1, 12),
      day = dayString(date);
    return date.getMonth() !== m
      ? "<span></span>"
      : '<button data-day="' +
          day +
          '" aria-label="' +
          day +
          '" aria-pressed="' +
          (day === value.slice(0, 10)) +
          '" class="' +
          (day === today ? "today" : "") +
          '" ' +
          (day < today ? "disabled" : "") +
          ">" +
          date.getDate() +
          "</button>";
  }).join("");
  return (
    '<div class="calendar"><div class="between"><button data-month="-1" title="上个月" ' +
    (month <= monthOf(today) ? "disabled" : "") +
    ">" +
    icon("chevron-left") +
    "</button><strong>" +
    y +
    " 年 " +
    (m + 1) +
    ' 月</strong><button data-month="1" title="下个月">' +
    icon("chevron-right") +
    '</button></div><div class="days">' +
    [..."一二三四五六日"].map((d) => "<small>" + d + "</small>").join("") +
    cells +
    "</div></div>"
  );
}
function shortcuts() {
  const now = new Date();
  return [
    [0, 12, "今天中午"],
    [0, 18, "今天傍晚"],
    [0, 22, "今晚"],
    [1, 0, "明天凌晨"],
    [1, 9, "明早"],
    [1, 18, "明晚"],
  ]
    .map(([d, h, label]) => {
      const t = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + d,
        h,
      );
      return t <= now
        ? ""
        : '<button data-stamp="' +
            localTime(t) +
            '">' +
            label +
            " " +
            two(h) +
            ":00</button>";
    })
    .join("");
}
function timeGrid() {
  const day = draftPlan.value.slice(0, 10);
  return Array.from({ length: 48 }, (_, i) => {
    const time = two(Math.floor(i / 2)) + ":" + (i % 2 ? "30" : "00"),
      stamp = day + "T" + time;
    return (
      '<button data-stamp="' +
      stamp +
      '" aria-pressed="' +
      (stamp === draftPlan.value) +
      '" ' +
      (Date.parse(stamp) <= Date.now() ? "disabled" : "") +
      ">" +
      time +
      "</button>"
    );
  }).join("");
}
let inventoryAt = 0,
  inventoryText = "正在识别本机模型…",
  scanning = false;
async function inspectModels() {
  const panel =
    planner.open && draftPlan?.release ? $("#modelInventory") : null;
  const standalone = $("#ask").open && $("#gpuInventory");
  if (!panel && !standalone) return;
  const free = idleGpu?.total_mb
    ? "当前可用 " + (idleGpu.free_mb / 1024).toFixed(1) + " GiB"
    : "显存读数不可用";
  if (panel) {
    $("#freeMemory").textContent = free;
    panel.textContent = inventoryText;
  }
  if (standalone) {
    const activeTela = tasks.find((t) => t.status === "running");
    $("#gpuSummary").textContent =
      (idleGpu?.total_mb
        ? `${idleGpu.name} · 已用 ${(idleGpu.used_mb / 1024).toFixed(1)} / ${(idleGpu.total_mb / 1024).toFixed(1)} GiB · `
        : "") + free;
    standalone.textContent =
      (activeTela
        ? "Tela 正在生成 · " + modes[activeTela.mode]
        : "Tela 当前没有生成任务") +
      "\n" +
      inventoryText;
  }
  if (scanning || Date.now() - inventoryAt < 8000) return;
  scanning = true;
  try {
    const rows = (await api("local-models")).services.filter(
      (r) => r.state !== "offline",
    );
    inventoryText =
      rows
        .map((r) => {
          const name = r.app + " · " + r.port + "　";
          if (r.state === "unknown") return name + "无法识别或需要授权";
          const list = (r.details || r.models).join("、");
          if (r.app === "ComfyUI")
            return (
              name +
              (r.state === "busy" ? "有任务，等待完成 · " : "") +
              (r.detailed
                ? list || "未发现已加载模型"
                : "可检查队列，无法列出模型")
            );
          return (
            name +
            (list
              ? (r.app === "LM Studio" ? "已加载，显存未知 · " : "") + list
              : "未发现需卸载的模型")
          );
        })
        .join("\n") || "未检测到已连接的模型服务";
  } catch {
    inventoryText = "暂时无法识别模型服务";
  } finally {
    inventoryAt = Date.now();
    scanning = false;
    inspectModels();
  }
}
function memoryEditor() {
  return (
    '<section class="memoryPlan"><div class="between"><b>到点自动清理显存</b><button type="button" role="switch" aria-label="到点自动清理显存" aria-checked="' +
    draftPlan.release +
    '" data-release></button></div><div id="releaseDetails" ' +
    (draftPlan.release ? "" : "hidden") +
    '><small>显卡持续低负载 30 秒后，尝试卸载 ComfyUI、Ollama 和 LM Studio 模型。可用显存达到总量的 80% 后开始，门槛最高 20 GiB。不会关闭程序或删除文件。低负载仍可能有请求在运行，共享服务时可关闭此选项。</small><details><summary>本机模型 · <span id="freeMemory"></span></summary><small id="modelInventory"></small></details></div></section>'
  );
}
function dateEditor() {
  return (
    '<div class="quickTimes">' +
    shortcuts() +
    '</div><div class="calendarLayout">' +
    calendar() +
    '<div class="clockPanel"><h3>开始时间</h3><input id="timeText" aria-label="开始时间，可输入完整日期时间" autocomplete="off" spellcheck="false" value="' +
    draftPlan.value.slice(11) +
    '" placeholder="如 19:45"><div class="timeGrid">' +
    timeGrid() +
    "</div></div></div>" +
    "<small>可直接输入 19:45，或粘贴完整日期和时间。按当前浏览器所在时区安排。</small>"
  );
}
function renderPlan() {
  const { kind, minutes, task } = draftPlan;
  const modes = [
    ["now", "马上", "play"],
    ["idle", "闲时", "moon"],
    ["at", "定时", "calendar-days"],
  ];
  const content =
    kind === "at"
      ? dateEditor() + memoryEditor()
      : kind === "idle"
        ? '<h3>键鼠连续空闲多久？</h3><div class="choices idleTimes">' +
          [1, 5, 10, 15, 30]
            .map(
              (n) =>
                '<button data-idle="' +
                n +
                '" aria-pressed="' +
                (minutes === n) +
                '">' +
                n +
                " 分钟</button>",
            )
            .join("") +
          '</div><h3>显卡也需空闲</h3><p id="idleRule"></p><strong id="idleGpu"></strong><p id="idleMetrics"></p><small>两项同时满足才会开始。恢复操作不会中断生成。</small>'
        : '<div class="nowPlan">' + icon("play") + "<h3>按队列顺序生成</h3><p>没有其他任务时立即开始。有任务正在运行时，等待它完成。已到点的定时任务和普通任务优先于闲时任务。</p></div>";
  planner.dataset.kind = kind;
  planner.innerHTML =
    '<div class="between"><h2 id="planTitle">' +
    (task ? "更改开始方式" : "安排生成") +
    '</h2><button data-plan-close title="关闭">' +
    icon("x") +
    "</button></div>" +
    '<div class="planModes">' +
    modes
      .map(
        ([v, label, i]) =>
          '<button data-kind="' +
          v +
          '" aria-pressed="' +
          (kind === v) +
          '">' +
          icon(i) +
          label +
          "</button>",
      )
      .join("") +
    "</div>" +
    '<div class="planBody">' +
    content +
    '</div><footer><small id="planSummary" aria-live="polite"></small><button data-plan-close>取消</button><button class="primary" data-plan-save>' +
    (task ? "保存" : "确定") +
    "</button></footer>";
  paintIdleGpu();
  inspectModels();
  reveal(planner.querySelector(".planBody"), 0);
  updatePlanSummary();
  centerTime();
}
function centerTime() {
  const grid = planner.querySelector(".timeGrid");
  if (!grid) return;
  const target =
    grid.querySelector("[aria-pressed=true]") ||
    [...grid.children].find(
      (b) => b.dataset.stamp >= draftPlan.value && !b.disabled,
    );
  if (target)
    grid.scrollTop =
      target.offsetTop -
      grid.offsetTop -
      grid.clientHeight / 2 +
      target.offsetHeight / 2;
}
function updatePlanSummary() {
  const { kind, minutes, value } = draftPlan;
  const label = $("#planSummary"),
    saveButton = planner.querySelector("[data-plan-save]");
  let error = "";
  try {
    planPayload(kind, value, minutes);
  } catch (e) {
    error = e.message;
  }
  if (kind === "idle" && idleSeconds == null)
    error = "无法读取本机空闲状态，请选择其他方式";
  if (kind === "at" && $("#timeText")?.dataset.invalid)
    error = "请输入有效时间，如 19:45";
  label.textContent =
    error ||
    (kind === "at"
      ? value.replace("T", " ") + " 起可执行"
      : kind === "idle"
        ? "键鼠空闲 " + minutes + " 分钟且显卡空闲"
        : "马上排队");
  label.classList.toggle("invalid", !!error);
  saveButton.disabled = !!error;
}
function setStamp(stamp, keepTimePosition = false) {
  draftPlan.value = stamp;
  draftPlan.month = monthOf(stamp);
  const input = $("#timeText");
  input.value = stamp.slice(11);
  delete input.dataset.invalid;
  planner.querySelector(".calendar").outerHTML = calendar();
  const grid = planner.querySelector(".timeGrid");
  if (keepTimePosition) {
    for (const button of grid.children) {
      button.setAttribute("aria-pressed", String(button.dataset.stamp === stamp));
      button.disabled = Date.parse(button.dataset.stamp) <= Date.now();
    }
  } else {
    grid.innerHTML = timeGrid();
    centerTime();
  }
  updatePlanSummary();
}
planner.addEventListener("input", (e) => {
  if (e.target.id !== "timeText") return;
  const input = e.target,
    match = input.value
      .trim()
      .replaceAll("：", ":")
      .match(
        /^(?:(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})[ T]+)?(\d{1,2}):?(\d{2})$/,
      );
  input.dataset.invalid = "1";
  if (match) {
    const [, y, m, d, h, min] = match,
      day = y ? y + "-" + two(m) + "-" + two(d) : draftPlan.value.slice(0, 10);
    const value = day + "T" + two(h) + ":" + min,
      t = new Date(value);
    if (Number.isFinite(+t) && localTime(t) === value) {
      delete input.dataset.invalid;
      draftPlan.value = value;
      draftPlan.month = monthOf(value);
      planner.querySelector(".calendar").outerHTML = calendar();
      planner.querySelector(".timeGrid").innerHTML = timeGrid();
      centerTime();
    }
  }
  updatePlanSummary();
});
planner.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.id === "timeText") {
    e.preventDefault();
    planner.querySelector("[data-plan-save]").click();
  }
});
planner.addEventListener("click", async (e) => {
  const b = e.target.closest("button");
  if (!b) {
    if (e.target === planner) {
      const r = planner.getBoundingClientRect();
      if (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      )
        planner.close();
    }
    return;
  }
  const d = b.dataset;
  if ("release" in d) {
    draftPlan.release = !draftPlan.release;
    b.setAttribute("aria-checked", String(draftPlan.release));
    $("#releaseDetails").hidden = !draftPlan.release;
    inspectModels();
    return;
  }
  if ("planClose" in d) return planner.close();
  if (d.kind) {
    if (draftPlan.kind === d.kind) return;
    draftPlan.kind = d.kind;
    renderPlan();
    planner.querySelector('[data-kind][aria-pressed="true"]').focus({preventScroll: true});
    return;
  }
  if (d.idle) {
    draftPlan.minutes = +d.idle;
    for (const option of planner.querySelectorAll("[data-idle]")) {
      option.setAttribute("aria-pressed", String(option === b));
    }
    return updatePlanSummary();
  }
  if (d.month) {
    draftPlan.month.setMonth(draftPlan.month.getMonth() + Number(d.month));
    planner.querySelector(".calendar").outerHTML = calendar();
    reveal(planner.querySelector(".days"), 0);
    return;
  }
  if (d.day) return setStamp(d.day + draftPlan.value.slice(10));
  if (d.stamp) return setStamp(d.stamp, !!b.closest(".timeGrid"));
  if ("planSave" in d) {
    updatePlanSummary();
    if (b.disabled) return;
    const { kind, value, minutes, task } = draftPlan;
    if (task) {
      b.disabled = true;
      try {
        await api(
          "tasks/" + task.id + "/reschedule",
          planPayload(kind, value, minutes, draftPlan.release),
        );
      } finally {
        b.disabled = false;
      }
      planner.close();
      await refresh();
    } else {
      if (kind === "at") {
        releaseVram = draftPlan.release;
        save("releaseVram", releaseVram);
      }
      schedule = kind;
      when = value;
      idleMinutes = minutes;
      save("idleMinutes", minutes);
      planner.close();
      controls();
    }
  }
});

function syncAssetList(next) {
  const available = new Set(next.map((a) => a.id));
  if (refs.some((id) => !available.has(id)))
    changeReferences(refs.filter((id) => available.has(id)));
  if (!available.has(first)) first = null;
  if (!available.has(last)) last = null;
  assets = next;
  assetKey = "";
}
async function changeAsset(file, action) {
  const r = await api(
    "trash/assets/" + encodeURIComponent(file) + "/" + action,
    {},
  );
  syncAssetList(r.all);
  controls();
  if (drawer === "trash") await showTrash();
  if (drawer === "assets") drawDrawer();
  toast(action === "restore" ? "素材已恢复" : "素材已永久删除");
}
let selecting = false,
  selectedWorks = new Set();
function toggleSelected(id) {
  selectedWorks.has(id) ? selectedWorks.delete(id) : selectedWorks.add(id);
  selectionUI();
}
function selectionUI() {
  const bar = $("#selectionBar");
  bar.hidden = !selecting;
  $("#grid").classList.toggle("selecting", selecting);
  $("#selectMode").textContent = selecting ? "完成" : "选择";
  if (!selecting) {
    all("#grid [aria-pressed]").forEach((el) =>
      el.removeAttribute("aria-pressed"),
    );
    return;
  }
  bar.innerHTML = `<strong>已选 ${selectedWorks.size} 项</strong>${btn("selectAll", "全选筛选结果")}${btn("clearSelection", "取消选择")}<span class="grow"></span>${btn("bulkTrash", icon("trash-2") + " 移入回收站", "", "danger")}`;
  bar.querySelector("[data-do=bulkTrash]").disabled = !selectedWorks.size;
  all("#grid [data-open]").forEach((el) =>
    el.setAttribute("aria-pressed", String(selectedWorks.has(el.dataset.open))),
  );
}
async function showTrash() {
  const { items, assets: removed = [] } = await api("trash");
  if (drawer !== "trash") openDrawer("trash");
  reveal($("#drawerBody"), 5);
  $("#drawerBody").innerHTML =
    '<p class="muted">作品和素材可恢复，仍占用磁盘。点击永久删除将立即删除文件，无法撤销。</p>' +
    removed
      .map(
        (x) =>
          `<section class="task" data-file="${esc(x.file)}"><p>${esc(x.name)}</p><small>素材 · ${(x.size / 1048576).toFixed(1)} MB</small><div class="wrap">${btn("restoreAsset", "恢复")}${btn("purgeAsset", "永久删除", "无法撤销", "danger")}</div></section>`,
      )
      .join("") +
    (items
      .map(
        (x) =>
          `<section class="task" data-deleted="${esc(x.id)}"><p>${esc(readable(x.prompt, []))}</p><small>${esc(x.name)} · ${(x.size / 1048576).toFixed(1)} MB</small><div class="wrap">${btn("restore", "恢复")}${btn("purge", "永久删除", "", "danger")}</div></section>`,
      )
      .join("") || (removed.length ? "" : '<p class="empty">回收站为空</p>'));
}
async function changeWorks(keys, actionName) {
  if (!keys.length) return;
  const purge = actionName === "purge";
  stopHover();
  if (viewer.open) closeViewer();
  const result = await api("works", {
    ids: keys,
    action: actionName,
    confirm_permanent: purge,
  });
  for (const id of result.done) {
    selectedWorks.delete(id);
    if (purge) favorites.delete(id);
  }
  save("stars", [...favorites]);
  if (!selectedWorks.size) selecting = false;
  historyRows = (await api("history?limit=5000&compact=true")).history.filter(
    (t) => t.result?.url?.endsWith(".mp4"),
  );
  gallery(true);
  if (drawer === "trash") await showTrash();
  toast(
    result.failed.length
      ? "有 " + result.failed.length + " 项未处理：" + result.failed[0].error
      : { trash: "已移入回收站", restore: "已恢复", purge: "已永久删除视频" }[
          actionName
        ],
    actionName === "trash" && result.done.length
      ? () => changeWorks(result.done, "restore")
      : null,
  );
}
const tagPattern = /@(?:图|视频|音频)\d+/g;
const referenceLabels = { image: "图", video: "视频", audio: "音频" };
const referenceName = (tag) => tag?.replace(/^@/, "") || "";
function referenceTags(selected) {
  const tags = new Map();
  const counts = { image: 0, video: 0, audio: 0 };
  for (const id of selected) {
    const a = asset(id);
    if (a && !tags.has(id)) tags.set(id, "@" + referenceLabels[a.kind] + ++counts[a.kind]);
  }
  return tags;
}
function libraryTags(selected) {
  return new Map(selected.filter(asset).map((id) => [id, asset(id).tag]));
}
const headings = {
  subject_definitions: "主体",
  summary: "概述",
  retention_analysis: "保留要求",
  detailed_description: "画面",
  integrated_multimodal_description: "画面",
  overall_soundscape: "环境声",
  non_diegetic_music: "配乐",
};
function readable(text, selected, tags = libraryTags(selected)) {
  const labels = { Picture: "image", Video: "video", Audio: "audio" };
  return String(text || "")
    .replace(/<(Picture|Video|Audio) (\d+)>/g, (_, kind, n) => {
      const id = selected.filter((id) => asset(id)?.kind === labels[kind])[
        +n - 1
      ];
      return tags.get(id) || "【缺失参考" + n + "】";
    })
    .replace(
      /^(subject_definitions|summary|retention_analysis|detailed_description|integrated_multimodal_description|overall_soundscape|non_diegetic_music):[ \t]*/gim,
      (_, k) => "【" + headings[k.toLowerCase()] + "】",
    )
    .replace(/\[reference generation\]\s*/gi, "")
    .replace(/\[Shot (\d+)\]/gi, "【镜头$1】")
    .replace(/<Subject (\d+)>/gi, "【主体$1】")
    .replaceAll("<d>", "【对白】")
    .replaceAll("</d>", "【对白结束】");
}
function remap(text, bindings, tags) {
  return text.replace(tagPattern, (tag) =>
    bindings?.[tag]
      ? (tags ? tags.get(bindings[tag]) : asset(bindings[tag])?.tag) || "【素材已缺失】"
      : tag,
  );
}
function displayPrompt(p) {
  if (p.edit_version) return remap(p.original_prompt || editLabels[p.direction],p.bindings);
  if (p.studio_prompt) return remap(p.original_prompt || "", p.bindings);
  let text = p.mode === "ref2va" ? p.prompt : p.original_prompt || p.prompt;
  if (p.mode === "fl2va") {
    const frames = [p.first_frame && "首帧", p.last_frame && "尾帧"].filter(
      Boolean,
    );
    text = text.replace(/<Picture (\d+)>/g, (m, n) => frames[n - 1] || m);
  }
  return readable(text, p.refs || []);
}
function workReferenceTags(p) {
  return p.edit_version ? editReferenceTags(p) : referenceTags(p.refs || []);
}
function workPrompt(p) {
  const tags = workReferenceTags(p);
  if (p.edit_version && p.bindings)
    return remap(p.original_prompt || editLabels[p.direction], p.bindings, tags);
  const text = displayPrompt(p);
  return remap(text, bindingsFor(text, libraryTags(p.refs || [])), tags);
}
// 缩略图：图片用原图，视频用抽帧封面（抽不出来时退回图标），音频保留音量图标。
// 抽帧偶尔会超时：封面加载失败自动补拉一次，仍然失败才把图摘掉露出底下同尺寸图标。
const kindIcon = (kind, cls = "") =>
  icon(kind === "image" ? "camera" : kind === "video" ? "video" : "volume-2", cls);
const thumb = (a) =>
  a.kind === "image"
    ? '<img draggable="false" src="' + assetUrl(a) + '" alt="">'
    : a.kind === "video"
      ? '<span class="thumbMedia">' + kindIcon("video") +
        '<img class="thumbCover" draggable="false" loading="lazy" src="' +
        assetCover(a) + '" alt=""></span>'
      : '<span class="thumbMedia">' + kindIcon("audio") + "</span>";
document.addEventListener(
  "error",
  (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.matches(".thumbCover"))
      return;
    if (img.dataset.retry) return img.remove();
    img.dataset.retry = "1";
    const url = img.src.split("?")[0];
    setTimeout(() => {
      if (img.isConnected) img.src = url + "?r=" + Date.now();
    }, 1200);
  },
  true,
);
// label 是芯片上显示的字：素材芯片显示「图1」，主体芯片显示「主体 3」，
// 两种都带同一张缩略图、同一套外观，只是读到的原文不同（data-chip-raw 负责还原）。
function chipHTML(a, label) {
  const name = label == null ? a.tag.slice(1) : String(label);
  return (
    '<span class="refChip" contenteditable="false" tabindex="0" role="button" aria-label="预览' +
    esc(name) +
    '" data-ref="' +
    esc(a.id) +
    '">' +
    thumb(a) +
    "<span>" +
    esc(name) +
    "</span></span>"
  );
}
// 面板右栏（结构化卡片 / 扩写稿）里的素材名，要和左边提示词框里长得一模一样：
// 直接把 chipHTML 拼成节点交给 PromptChips，不再自己造一套外观。
function chipNode(a, tag, label) {
  const box = document.createElement("span");
  box.innerHTML = chipHTML({ ...a, tag }, label);
  return box.firstElementChild;
}
function assetOfTag(tag) {
  const name = referenceName(String(tag || ""));
  for (const [id, value] of referenceTags(refs)) {
    if (referenceName(value) === name) return { id, a: asset(id) };
  }
  return null;
}
PromptChips?.setMediaChip?.((tag, label) => {
  const hit = assetOfTag(tag);
  return hit?.a ? chipNode(hit.a, "@" + referenceName(tag), label) : null;
});
function previewButton(a, label, className, thumbnailOnly = false) {
  return `<button type="button" class="${className}" data-preview-asset="${esc(a.id)}" data-preview-label="${esc(label)}" aria-label="预览 ${esc(label)}" title="${esc(assetName(a))}">${thumb(a)}${thumbnailOnly ? "" : `<span>${esc(label)}</span>`}</button>`;
}
function promptMarkup(text, tags) {
  const bindings = bindingsFor(text, tags);
  return esc(text).replace(tagPattern, (tag) => {
    const a = asset(bindings[tag]);
    return a ? chipHTML({ ...a, tag }) : tag;
  });
}
// Serialize atomic references by asset identity, including partial selections.
function plain(root, tags = referenceTags(refs)) {
  let out = "";
  for (const node of root.childNodes) {
    if (node.nodeType === 3) {
      out += node.data;
      continue;
    }
    if (node.nodeType !== 1) continue;
    if (node.dataset.ref) {
      out += tags.get(node.dataset.ref) || "【素材已缺失】";
      continue;
    }
    if (node.tagName === "BR") {
      if (node.nextSibling) out += "\n";
      continue;
    }
    if (/^(DIV|P)$/.test(node.tagName) && node.previousSibling) out += "\n";
    out += plain(node, tags);
  }
  return out.replace(/\u00a0/g, " ");
}
// 提示词编辑器：@ 插入、芯片原子化、纯文本复制交给 RefComposer 工厂。
// 创作栏的 #prompt 是第一个实例，结构面板左栏会复用同一个工厂。
let composing = false,
  replacing = "",
  previewAnchor = null,
  openTimer,
  closeTimer;
function bindingsFor(text, tags = referenceTags(refs)) {
  const used = new Set(text.match(tagPattern) || []);
  return Object.fromEntries([...tags].filter(([, tag]) => used.has(tag)).map(([id, tag]) => [tag, id]));
}

// @ 弹窗 / 参数浮层在 #dock 里是绝对定位；进了面板必须搬进 dialog，
// 否则会被 top layer 盖住。anchored 版本按锚点位置浮在按钮上方。
let mentionOwner = null;
const mentionEditors = new Map();
// popup() 每次都会重写 #popup 的 className，所以「挂在哪」单独记着，
// 画完内容再贴一次，不然 inPanel 会被 className 冲掉。
function applyPopupHome() {
  const box = $("#popup");
  const host = popupHome.host || dock;
  if (host === dock) {
    if (box.parentElement !== dock) dock.insertBefore(box, dock.firstChild);
  } else if (box.parentElement !== host) host.append(box);
  const inPanel = host !== dock;
  box.classList.toggle("inPanel", inPanel);
  box.classList.toggle("anchored", inPanel && popupHome.anchored);
  // 锚定浮层量过宽度，回到自由布局（@ 列表按 left/right 居中）前先清掉。
  if (!popupHome.anchored) box.style.width = "";
}
function mountPopup(anchor, { anchored = false } = {}) {
  const dialog = anchor?.closest("dialog") || null;
  popupHome = { host: dialog || dock, anchored: Boolean(dialog) && anchored };
  applyPopupHome();
  return dialog;
}
function mountMentionPopup(editor) {
  mountPopup(editor?.host || null);
}
function openMention(editor) {
  mentionOwner = editor;
  mountMentionPopup(editor);
  popup("mention");
}
function closeMention() {
  if (pop === "mention") popup();
}

function createMentionEditor(host, hooks = {}) {
  const editor = RefComposer.create({
    host,
    getTags: () => (frameMode ? new Map() : referenceTags(refs)),
    getAsset: (id) => asset(id),
    thumbHTML: (a) => thumb(a),
    readable: (text) =>
      readable(text, frameMode ? [] : refs, frameMode ? new Map() : referenceTags(refs)),
    canMention: () => !frameMode,
    isMentionOpen: () => pop === "mention" && mentionOwner === editor,
    onMention: () => openMention(editor),
    onMentionClose: () => {
      if (mentionOwner === editor) closeMention();
    },
    onChipClick: (chip) => hooks.onChipClick?.(chip, editor),
    onComposition: (on) => {
      composing = on;
    },
    onBeforeFocus: () => {
      if (host === prompt) unfoldComposer();
    },
    onChange: () => hooks.onChange?.(editor),
    onResize: () => hooks.onResize?.(editor),
    onFocus: () => hooks.onFocus?.(editor),
    onBlur: () => hooks.onBlur?.(editor),
    onKeyDown: (event, instance) => hooks.onKeyDown?.(event, instance),
  });
  mentionEditors.set(host, editor);
  return editor;
}

const promptComposer = createMentionEditor(prompt, {
  onChange: () => resizePrompt(),
  onResize: () => resizePrompt(),
});

function restoreRange() {
  return promptComposer.restore(true);
}
// 面板开着时，@ / 悬停引用 / 素材库选中都往左栏原稿里写；否则照旧写创作栏。
// 两个框是同一份编辑器代码，只是当前目标不同。
function structureOpen() {
  return Boolean(document.querySelector(".structPanel[open]") && panelComposer);
}
function targetComposer() {
  if (structureOpen()) return panelComposer;
  return RefComposer.active() || promptComposer;
}
function insertReference(id, mention = false) {
  const a = asset(id);
  if (!a || frameMode) return;
  if (!refs.includes(id)) refs.push(id);
  targetComposer().insertRef(id, { mention });
  popup();
  controls();
  if (structureOpen()) structurePanel?.refresh?.();
}
function chipify() {
  promptComposer.chipify();
}
function removeReference(id) {
  changeReferences(refs.filter((x) => x !== id));
  if (structureOpen()) structurePanel?.refresh?.();
}
function changeReferences(next, replacement) {
  // 面板开着时改的是左栏原稿，别去动背后创作栏里的那份。
  const ed = targetComposer();
  const text = ed.value;
  const bindings = bindingsFor(text);
  refs = next;
  const tags = referenceTags(refs);
  ed.value = text.replace(tagPattern, (tag) => {
    const id = bindings[tag];
    if (!id) return tag;
    return tags.get(replacement?.get(id) || id) || "";
  });
  if (ed === promptComposer) resizePrompt();
}
function replaceReference(old, id) {
  if (!asset(id) || !refs.includes(old))
    throw Error("原参考已变化，请重新选择");
  if (id !== old && refs.includes(id))
    throw Error("这份素材已在使用，请选择另一份");
  if (asset(old)?.kind !== asset(id).kind) throw Error("请选择同类型素材");
  changeReferences(refs.map((x) => x === old ? id : x), new Map([[old, id]]));
  closeDrawer();
  controls();
  if (structureOpen()) structurePanel?.refresh?.();
  else reveal($("#inputs"), 4);
}
function updateReferenceMarkers() {
  const strip = $("#inputs");
  const used = new Set(
    [...prompt.querySelectorAll(".refChip")].map((el) => el.dataset.ref),
  );
  for (const tile of strip.querySelectorAll(".filled"))
    tile.classList.toggle("mentioned", used.has(tile.dataset.id));
  strip.classList.toggle("many", !frameMode && refs.length >= 4);
}
function mediaHTML(a, large = false, label = referenceName(a.tag)) {
  const url = assetUrl(a);
  if (a.kind === "image")
    return '<img draggable="false" src="' + url + '" alt="' + esc(label) + '">';
  if (a.kind === "video")
    return (
      "<video playsinline " +
      (large ? "controls" : "muted autoplay") +
      ' poster="' +
      assetCover(a) +
      '" src="' +
      url +
      '"></video>'
    );
  return '<audio controls src="' + url + '"></audio>';
}
const peek = document.createElement("div"),
  lightbox = document.createElement("dialog");
peek.id = "refPeek";
peek.setAttribute("popover", "manual");
lightbox.id = "refLightbox";
lightbox.setAttribute("aria-labelledby", "refLightboxTitle");
lightbox.innerHTML = `
  <div class="refLightboxHeader">
    <strong id="refLightboxTitle" aria-live="polite"></strong>
    <span class="grow"></span>
    <div class="refLightboxActions" role="group" aria-label="素材操作">
      <button type="button" class="pBtn" data-lb="cite" title="引用到提示词">${icon("at-sign")}<span>引用</span></button>
      <button type="button" class="pBtn" data-lb="tag" title="加标签">${icon("tag")}<span>标签</span></button>
      <button type="button" class="pBtn" data-lb="rename" title="重命名">${icon("pencil")}<span>重命名</span></button>
    </div>
    <button type="button" data-close-preview aria-label="关闭预览" autofocus>${icon("x")}</button>
  </div>
  <div class="refLightboxStage"><div class="refLightboxMedia"></div></div>
  <div class="refLightboxToolbar">
    <div class="refLightboxNav" role="group" aria-label="切换素材">
      <button type="button" data-preview-step="-1" aria-label="上一项">${icon("chevron-left")}</button>
      <span class="refLightboxPosition"></span>
      <button type="button" data-preview-step="1" aria-label="下一项">${icon("chevron-right")}</button>
    </div>
    <div class="refLightboxZoom" role="group" aria-label="缩放预览">
      <button type="button" data-preview-zoom="-1" aria-label="缩小">−</button>
      <button type="button" data-preview-zoom="0" aria-label="恢复适应窗口" title="恢复适应窗口"></button>
      <button type="button" data-preview-zoom="1" aria-label="放大">+</button>
    </div>
  </div>`;
document.body.append(peek, lightbox);
const previewStage = lightbox.querySelector(".refLightboxStage"),
  previewMedia = lightbox.querySelector(".refLightboxMedia"),
  previewNav = lightbox.querySelector(".refLightboxNav"),
  previewZoom = lightbox.querySelector(".refLightboxZoom"),
  zoomLevels = [.5, .75, 1, 1.25, 1.5, 2, 3, 4],
  fitZoom = zoomLevels.indexOf(1);
let fadeOut, previewFocus, previewItems = [], previewIndex = 0, zoomIndex = fitZoom,
  previewScale = 1, zoomFrame, wheelZoomed = false, resumePlayer = false,
  lastZoomWheel = -Infinity, previewDrag;

function previewEntry(anchor) {
  const { previewAsset, previewLabel, ref, id } = anchor.dataset;
  const a = asset(previewAsset || ref || id);
  if (a) return {
    a,
    label: previewLabel || anchor.querySelector("span")?.textContent || referenceName(a.tag),
  };
}
function showLightbox(anchor) {
  const entry = previewEntry(anchor);
  if (!entry || lightbox.open) return;
  const selector = anchor.closest("#drawer")
    ? "#drawer .assetPreview"
    : anchor.closest("#assetGrid")
      ? "#assetGrid [data-preview-asset]"
      : viewer.contains(anchor)
      ? "#details .workRefPreview"
      : continuationDialog.contains(anchor)
        ? "#editRefs .tile.filled"
        : "#inputs .tile.filled";
  previewItems = all(selector).map(previewEntry).filter(Boolean);
  previewIndex = previewItems.findIndex(({ a, label }) => a.id === entry.a.id && label === entry.label);
  if (previewIndex < 0) previewIndex = previewItems.findIndex(({ a }) => a.id === entry.a.id);
  if (previewIndex < 0) {
    previewItems = [entry];
    previewIndex = 0;
  }
  previewFocus = anchor;
  hidePeek();
  resumePlayer = viewer.open && !player.paused;
  if (resumePlayer) player.pause();
  renderPreview();
  lightbox.showModal();
  sizePreview();
  reveal(lightbox, 7);
}
function renderPreview() {
  const { a, label } = previewItems[previewIndex];
  cancelAnimationFrame(zoomFrame);
  $("#refLightboxTitle").textContent = label;
  previewNav.hidden = previewItems.length < 2;
  previewNav.querySelector(".refLightboxPosition").textContent =
    (previewIndex + 1) + " / " + previewItems.length;
  const previous = previewNav.querySelector('[data-preview-step="-1"]');
  const next = previewNav.querySelector('[data-preview-step="1"]');
  const focused = document.activeElement;
  previous.disabled = previewIndex === 0;
  next.disabled = previewIndex === previewItems.length - 1;
  if (focused === previous && previous.disabled) next.focus();
  if (focused === next && next.disabled) previous.focus();
  previewZoom.hidden = a.kind === "audio";
  previewStage.classList.toggle("audio", a.kind === "audio");
  previewStage.classList.remove("pannable");
  wheelZoomed = false;
  previewMedia.style.padding = "";
  previewMedia.innerHTML = mediaHTML(a, true, label);
  previewStage.scrollTo(0, 0);
  lastZoomWheel = -Infinity;
  const media = previewMedia.firstElementChild;
  media.addEventListener(a.kind === "video" ? "loadedmetadata" : "load", () => sizePreview(), { once: true });
  zoomIndex = fitZoom;
  previewScale = 1;
  updateZoomControls();
  sizePreview();
}
function previewPoint(clientX, clientY) {
  const box = previewMedia.firstElementChild?.getBoundingClientRect();
  if (!box?.width || !box.height) return;
  return { clientX, clientY, x: (clientX - box.left) / box.width, y: (clientY - box.top) / box.height };
}
function sizePreview(point) {
  const media = previewMedia.firstElementChild;
  const w = media?.naturalWidth || media?.videoWidth;
  const h = media?.naturalHeight || media?.videoHeight;
  const { left, top, width, height } = previewStage.getBoundingClientRect();
  if (!w || !h || !width || !height) return;
  point ??= previewPoint(left + width / 2, top + height / 2);
  // Keep room to pan even when the scaled image still fits on one axis.
  previewMedia.style.padding = wheelZoomed ? `${height / 2}px ${width / 2}px` : "";
  const scale = Math.min(1, width / w, height / h) * previewScale;
  media.style.width = Math.max(1, Math.floor(w * scale)) + "px";
  media.style.height = Math.max(1, Math.floor(h * scale)) + "px";
  if (point) {
    const box = media.getBoundingClientRect();
    previewStage.scrollLeft += box.left + point.x * box.width - point.clientX;
    previewStage.scrollTop += box.top + point.y * box.height - point.clientY;
  }
  previewStage.classList.toggle("pannable", media.matches("img") &&
    (previewStage.scrollWidth > previewStage.clientWidth || previewStage.scrollHeight > previewStage.clientHeight));
}
function updateZoomControls() {
  previewZoom.querySelector('[data-preview-zoom="-1"]').disabled = zoomIndex === 0;
  previewZoom.querySelector('[data-preview-zoom="1"]').disabled = zoomIndex === zoomLevels.length - 1;
  previewZoom.querySelector('[data-preview-zoom="0"]').textContent = zoomLevels[zoomIndex] * 100 + "%";
}
function zoomPreview(step, pointer) {
  if (previewZoom.hidden) return;
  if (!pointer) lastZoomWheel = -Infinity;
  const target = step ? Math.max(0, Math.min(zoomIndex + step, zoomLevels.length - 1)) : fitZoom;
  if (step && target === zoomIndex) return;
  const box = previewStage.getBoundingClientRect();
  const point = pointer
    ? previewPoint(pointer.clientX, pointer.clientY)
    : previewPoint(box.left + box.width / 2, box.top + box.height / 2);
  wheelZoomed = Boolean(pointer || (step && wheelZoomed));
  zoomIndex = target;
  updateZoomControls();
  cancelAnimationFrame(zoomFrame);
  const from = previewScale;
  const to = zoomLevels[zoomIndex];
  if (from === to || reducedMotion()) {
    previewScale = to;
    sizePreview(point);
    return;
  }
  const start = performance.now();
  function animateZoom(now) {
    const progress = Math.min(1, Math.max(0, now - start) / 180);
    previewScale = to + (from - to) * (1 - progress) ** 3;
    sizePreview(point);
    if (progress < 1) zoomFrame = requestAnimationFrame(animateZoom);
  }
  zoomFrame = requestAnimationFrame(animateZoom);
}
function movePreview(step) {
  const next = previewIndex + step;
  if (!previewItems[next]) return;
  previewIndex = next;
  renderPreview();
}
function keepPeek() {
  clearTimeout(closeTimer);
  fadeOut?.cancel();
  fadeOut = null;
}
function fadePeek() {
  // 面板里的下拉菜单开着时不收面板，否则点选项的瞬间规则面板就没了。
  if (listAnchor) return;
  if (reducedMotion() || !peek.matches(":popover-open")) return hidePeek();
  fadeOut = peek.animate(
    [
      { opacity: 1, transform: "translateY(0)" },
      { opacity: 0, transform: "translateY(5px)" },
    ],
    { duration: 125, easing: "ease-in" },
  );
  fadeOut.onfinish = hidePeek;
}
function hidePeek() {
  clearTimeout(openTimer);
  keepPeek();
  if (listAnchor && peek.contains(listAnchor)) closeList();
  previewAnchor = null;
  if (peek.matches(":popover-open")) peek.hidePopover();
  peek.replaceChildren();
}
function placePeek() {
  if (!previewAnchor?.isConnected) return hidePeek();
  const r = previewAnchor.getBoundingClientRect(),
    w = peek.offsetWidth,
    h = peek.offsetHeight;
  // 浮层挂在面板 / 成片续写弹窗里时，按那个 dialog 的边界收一收，
  // 免得 popover 跑到面板外面、压在背后被遮罩的页面上。
  const box = previewAnchor.closest("dialog")?.getBoundingClientRect() || null;
  const minLeft = box ? box.left + 8 : 10;
  const maxLeft = box ? box.right - w - 8 : innerWidth - w - 10;
  const preferred = r.left + r.width / 2 - w / 2;
  peek.style.left =
    Math.max(10, Math.min(innerWidth - w - 10, Math.max(minLeft, Math.min(maxLeft, preferred)))) +
    "px";
  const topBound = box ? Math.max(8, box.top + 8) : 8;
  const bottomBound = box ? Math.min(innerHeight - 8, box.bottom - 8) : innerHeight - 8;
  let top = r.top >= h + 16 ? r.top - h - 9 : r.bottom + 9;
  if (top + h > bottomBound) top = bottomBound - h;
  peek.style.top = Math.max(topBound, Math.min(innerHeight - h - 8, top)) + "px";
}
// 素材使用规则：悬停素材时直接写「这条素材在片子里干什么」。
// 词表与写法都走主站那份规范（reference-rules.js → VideoPromptStructure / ReferencePreparation）：
// 保留方式按素材类型给（图/视频：完整保留…；音频：完整沿用…），参考角色用素材参考预置。
// 读写的是「你正在看的那份稿子」：面板右栏卡片 / 扩写视图下的提示词框 → 扩写稿，
// 面板左栏原稿 / 原稿视图 → 原稿；两份稿子里都有这条规则时一起对齐。
function referenceRuleLabel(id) {
  return referenceTags(refs).get(id) || asset(id)?.tag || "";
}
function shotNumbers(text) {
  // 镜头号取并集：正文里排过时码的镜头，加上任何地方出现过的 [Shot N] / 【镜头 N】
  // （参考保留行里引用到的镜头也要能勾选，不然那条规则就改不全）。
  const value = String(text || "");
  const nodes = [{type: "text", text: value}];
  const timing = VideoPromptStructure?.shotTimes?.(nodes);
  const found = new Set((timing?.shots || []).map((_, i) => i + 1));
  for (const m of value.matchAll(/【镜头\s*(\d+)】|\[Shot\s*(\d+)\]/g))
    found.add(Number(m[1] || m[2]));
  return [...found].filter(Number.isFinite).sort((a, b) => a - b);
}
/** 悬停的芯片属于哪份稿子。 */
function retentionTarget(anchor) {
  // 面板里分两栏：右栏卡片跟着面板当前内容（扩写稿 / 原稿），左栏永远是原稿。
  if (anchor?.closest?.(".structPanel")) {
    if (anchor.closest('[data-struct="sections"]'))
      return structurePanel?.currentSource?.() === "expanded" ? "expanded" : "draft";
    return "draft";
  }
  return aiPlan?.text && aiView !== "draft" ? "expanded" : "draft";
}
/** 原稿那份文字：面板开着时永远是左栏编辑器（左栏就是原稿），否则看创作栏现在显示哪份。 */
function draftTextNow() {
  if (structureOpen() && structurePanel?.editor) return structurePanel.editor.value;
  return aiPlan?.text && aiView !== "draft" ? aiPlan.draft || "" : prompt.value;
}
function retentionDraftText() {
  return draftTextNow();
}
function writeRetentionDraft(text) {
  // 原稿只有一份：显示在原稿视图时它就在提示词框里，显示在扩写稿时它在 aiPlan.draft 里，
  // 两个地方都要跟着改，不然切个视图就丢。
  if (aiPlan?.text) aiPlan.draft = text;
  if (structureOpen()) {
    structurePanel?.replaceSource?.(text, "draft");
    return;
  }
  if (aiPlan?.text && aiView !== "draft") {
    draft();
    aiChip();
    return;
  }
  prompt.value = text;
  resizePrompt();
}
function writeRetentionExpanded(text) {
  if (!aiPlan?.text) return;
  aiPlan.text = text;
  if (aiView !== "draft") {
    prompt.value = text;
    resizePrompt();
  }
  draft();
  aiChip();
  if (structureOpen()) structurePanel?.replaceSource?.(text, "expanded");
}
/** 这条素材在扩写稿里被哪些主体引用（规范里的「定义来源」）。 */
function subjectScopeText() {
  const text = aiPlan?.text || "";
  const start = /^[ \t]*subject_definitions[ \t]*:/mi.exec(text);
  if (!start) return "";
  const rest = text.slice(start.index + start[0].length);
  const end = rest.search(
    /^[ \t]*(?:summary|retention_analysis|detailed_description|integrated_multimodal_description|overall_soundscape|non_diegetic_music)[ \t]*:/mi,
  );
  return end < 0 ? rest : rest.slice(0, end);
}
function subjectOwners(id) {
  const label = referenceRuleLabel(id);
  if (!label || !aiPlan?.text) return [];
  const body = subjectScopeText();
  if (!body) return [];
  const tag = ReferenceRules.englishOwner(label).toLowerCase();
  const heads = [...body.matchAll(/<Subject\s+([1-9]\d*)>/gi)];
  const out = [];
  heads.forEach((head, index) => {
    const to = index + 1 < heads.length ? heads[index + 1].index : body.length;
    const block = body.slice(head.index, to);
    if (block.toLowerCase().includes(tag) && !out.includes(+head[1])) out.push(+head[1]);
  });
  return out;
}
/** 写进哪一行：中文稿用 @图1，英文稿优先用引用它的主体 <Subject N>。 */
function ruleOwnerFor(id, label, target) {
  if (target !== "expanded") return "@" + label;
  const subjects = subjectOwners(id);
  if (subjects.length) return "<Subject " + subjects[0] + ">";
  return ReferenceRules.englishOwner(label);
}
/** 一份稿子里这条素材的规则（没有就是 null）。 */
function ruleIn(text, keys) {
  const map = ReferenceRules.parse(text);
  const key = keys.find((item) => map.has(item));
  return key ? { key, rule: map.get(key) } : null;
}
/**
 * 这条素材的「一份数据」：中文稿那条规则 + 英文稿那条规则 + 合并后的结果。
 * 素材使用规则从始至终只有一条，分在几个地方显示而已 ——
 * 悬停卡片、正文的参考保留段、面板各个卡片读的都是这里。
 */
function assetRuleState(id, label) {
  const keys = [ReferenceRules.ownerKey("@" + label), ReferenceRules.ownerKey(label)];
  subjectOwners(id).forEach((n) => keys.push("主体" + n));
  const draft = draftTextNow();
  const expanded = aiPlan?.text || "";
  const zh = ruleIn(draft, keys);
  const en = ruleIn(expanded, keys);
  return { keys, draft, expanded, zh, en, merged: ReferenceRules.merge(zh?.rule, en?.rule) };
}
function rulesPanel(a, anchor) {
  if (typeof ReferenceRules === "undefined" || typeof ReferenceRules.parse !== "function") return null;
  // 素材标签本身可能带 @（@图1），规则行里再拼一次就成了 @@图1，这里先去掉。
  const label = String(referenceRuleLabel(a.id) || "").replace(/^@/, "");
  if (!label) return null;
  const target = retentionTarget(anchor);
  const st = assetRuleState(a.id, label);
  // 合并后的那一条：两份稿子各写了一半也当成一条看，空缺的字段由另一份补上。
  const merged = st.merged || { shots: [], mode: "", role: "", note: "" };
  // 备注按语言存，但同一份数据：当前这份稿子没有说明时用另一份的顶上。
  const ownNote = target === "expanded" ? st.en?.rule.note : st.zh?.rule.note;
  const otherNote = target === "expanded" ? st.zh?.rule.note : st.en?.rule.note;
  const noteValue = ownNote || otherNote || "";
  const found = Boolean(st.zh || st.en);

  const kind = a.kind === "audio" ? "audio" : "image";
  const modeOptions = ReferenceRules.modesFor(kind);
  // 旧稿里写的是另一组词（比如图片写了「完整沿用」）也要能看见、能保留。
  if (merged.mode && !modeOptions.some(([key]) => key === merged.mode))
    modeOptions.push([merged.mode, ReferenceRules.modeLabel(merged.mode)]);
  const roleItems = ReferenceRules.roleOptions().map(([value, name, group]) => [value, group + " · " + name]);
  const roleValue = merged.role || "";
  // 适用镜头取两份稿子的并集：时间轴是同一根，镜头号当然也是同一套。
  const shots = [...new Set([...shotNumbers(st.draft), ...shotNumbers(st.expanded)])].sort((x, y) => x - y);
  // 规则行没写镜头范围＝整条时间线都用（H3 里就是 throughout all shots），默认三个镜头全亮。
  const activeShots = merged.shots.length ? merged.shots : shots;
  const hint = roleValue ? ReferenceRules.roleInstruction(roleValue) : "";

  const wrap = document.createElement("div");
  wrap.className = "peekRules";
  wrap.innerHTML =
    '<div class="prRow"><span>保留方式</span><div class="prChoices" data-pr="modes">' +
    modeOptions
      .map(
        ([key, name]) =>
          `<button type="button" data-mode="${esc(key)}" class="${merged.mode === key ? "on" : ""}">${esc(name)}</button>`,
      )
      .join("") +
    "</div></div>" +
    '<div class="prRow"><span>参考角色</span>' +
    listButton("role", [["", "不指定"], ...roleItems], roleValue, ' data-pr="role"') +
    "</div>" +
    (shots.length
      ? '<div class="prRow"><span>适用镜头</span><div class="prShots" data-pr="shots">' +
        shots
          .map(
            (n) =>
              `<button type="button" data-shot="${n}" class="${activeShots.includes(n) ? "on" : ""}">镜头 ${n}</button>`,
          )
          .join("") +
        "</div></div>"
      : "") +
    '<label class="prRow"><span>备注</span><input data-pr="note" spellcheck="false" placeholder="' +
    esc(hint || "保留哪些特征…") +
    '" value="' + esc(noteValue) + '"></label>' +
    '<p class="prHint" data-pr="hint"' + (hint ? "" : " hidden") + ">" + esc(hint) + "</p>" +
    '<div class="prActions"><button type="button" data-pr="save" class="primary">写入参考保留</button>' +
    (found ? '<button type="button" data-pr="remove">移除</button>' : "") +
    "</div>";

  const state = {shots: [...activeShots], mode: merged.mode || "", role: roleValue};
  const modes = wrap.querySelector('[data-pr="modes"]');
  modes.onclick = (e) => {
    const b = e.target.closest("[data-mode]");
    if (!b) return;
    state.mode = state.mode === b.dataset.mode ? "" : b.dataset.mode;
    modes
      .querySelectorAll("[data-mode]")
      .forEach((x) => x.classList.toggle("on", x.dataset.mode === state.mode));
  };
  wrap.querySelector('[data-pr="role"]').onchange = (e) => {
    state.role = e.target.value;
    const hintNode = wrap.querySelector('[data-pr="hint"]');
    const instruction = state.role ? ReferenceRules.roleInstruction(state.role) : "";
    if (hintNode) {
      hintNode.textContent = instruction;
      hintNode.hidden = !instruction;
    }
    const note = wrap.querySelector('[data-pr="note"]');
    if (note) note.placeholder = instruction || "保留哪些特征…";
  };
  const shotsHost = wrap.querySelector('[data-pr="shots"]');
  if (shotsHost)
    shotsHost.onclick = (e) => {
      const b = e.target.closest("[data-shot]");
      if (!b) return;
      const n = +b.dataset.shot;
      state.shots = state.shots.includes(n)
        ? state.shots.filter((v) => v !== n)
        : [...state.shots, n].sort((x, y) => x - y);
      shotsHost
        .querySelectorAll("[data-shot]")
        .forEach((x) => x.classList.toggle("on", state.shots.includes(+x.dataset.shot)));
    };
  const write = (remove) => {
    const note = wrap.querySelector('[data-pr="note"]').value.trim();
    // 选满整条时间线就等于「没限定范围」：不写镜头范围，正文和卡片都干净。
    const scope = shots.length && state.shots.length === shots.length ? [] : state.shots;
    // 说明按语言存：正在改的那份用输入框里的新值，另一份保留它自己的（没写过就空着，
    // 显示时用另一份顶上），别把英文说明塞进中文稿、也别把中文说明塞进英文稿。
    const zhNote = target === "draft" ? note : st.zh?.rule.note || "";
    const enNote = target === "expanded" ? note : st.en?.rule.note || "";
    // 中文稿：@图1（[镜头 1]）：参考角色 · 完整保留 - 说明
    const nextDraft = ReferenceRules.apply(
      st.draft,
      {owner: "@" + label, label, shots: scope, mode: state.mode, role: state.role, note: zhNote},
      {remove, dialect: "chinese"},
    );
    writeRetentionDraft(nextDraft);
    // 英文稿：<Subject 1> (appears in [Shot 1]): fully_preserved - note
    // 两份一起写，这样不管从哪个地方看，读到的都是同一条规则。
    if (st.expanded) {
      const nextEn = ReferenceRules.apply(
        st.expanded,
        {
          owner: ruleOwnerFor(a.id, label, "expanded"),
          label,
          shots: scope,
          mode: state.mode,
          role: "",
          note: enNote,
        },
        {remove, dialect: "english"},
      );
      writeRetentionExpanded(nextEn);
    }
    // 卡片不收起：就地重画成刚写进去的样子，接着还能改（同一份数据，改哪都一样）。
    refreshPeek();
    toast(remove ? "已移除 " + label + " 的使用规则" : "已写入 " + label + " 的使用规则");
  };
  wrap.querySelector('[data-pr="save"]').onclick = () => write(false);
  wrap.querySelector('[data-pr="remove"]')?.addEventListener("click", () => write(true));
  return wrap;
}

/** 开着的浮层就地重画规则卡：同一份数据，改一处别处立刻跟上。 */
function refreshPeek() {
  if (!previewAnchor?.isConnected || !peek.matches(":popover-open")) return;
  const a = asset(previewAnchor.dataset.ref || previewAnchor.dataset.id);
  const old = peek.querySelector(".peekRules");
  if (!a || !old) return;
  const next = rulesPanel(a, previewAnchor);
  if (!next) return;
  old.replaceWith(next);
  placePeek();
}

/** 素材标签 → 素材（规则行里的「主体 N」要反查是哪份素材定义出来的）。 */
function assetOfRuleKey(key) {
  const media = /^(图|视频|音频)(\d+)$/u.exec(String(key || ""));
  if (media) return assetOfTag(media[1] + media[2])?.a || null;
  const subject = /^主体(\d+)$/u.exec(String(key || ""));
  if (!subject) return null;
  const number = Number(subject[1]);
  for (const id of refs) {
    const a = asset(id);
    if (a && subjectOwners(id).includes(number)) return a;
  }
  return null;
}

/** 这枚芯片属于哪条规则：往前把同一行的正文读出来，行首写着素材名。 */
function ruleOfChip(node) {
  if (typeof ReferenceRules === "undefined") return null;
  const prefix = window.PromptChips?.textBefore?.(node) || "";
  const raw = String(node?.dataset?.chipRaw || "");
  const line = prefix.slice(prefix.lastIndexOf("\n") + 1) + raw;
  return ReferenceRules.parseLine(line);
}

/** 保留方式改了：另一份稿子里同一素材那条规则也改（素材一份，规则也就一条）。 */
function syncRetentionMode(which, key, mode) {
  const a = assetOfRuleKey(key);
  if (!a) return;
  const other = which === "expanded" ? "draft" : "expanded";
  const text = other === "expanded" ? aiPlan?.text || "" : draftTextNow();
  if (!text) return;
  const label = String(referenceRuleLabel(a.id) || "").replace(/^@/, "");
  const keys = [ruleOwnerFor(a.id, label, other), "@" + label, label].map((item) =>
    ReferenceRules.ownerKey(item),
  );
  subjectOwners(a.id).forEach((n) => keys.push("主体" + n));
  const map = ReferenceRules.parse(text);
  const hit = keys.find((item) => map.has(item));
  if (!hit) return;
  const prev = map.get(hit);
  if (prev.mode === mode) return;
  const next = ReferenceRules.apply(
    text,
    {...prev, owner: prev.owner, mode},
    {dialect: other === "expanded" ? "english" : "chinese"},
  );
  if (next !== text) applyTimelineText(other, next);
}

/** 保留方式芯片换词：只改这一枚芯片的文字，正文其余字符一个都不动。 */
function applyRetention(node, value) {
  // 先认清楚这枚芯片属于哪条规则，再动它自己的文字。
  const rule = ruleOfChip(node);
  const raw = String(node?.dataset?.chipRaw || "");
  const localized = /^【/.test(raw);
  const english = /^[a-z_]+$/i.test(raw);
  const label = ReferenceRules.modeLabel(value);
  const nextRaw = english ? value : localized ? "【" + label + "】" : label;
  node.dataset.chipRaw = nextRaw;
  if (node.dataset.videoPromptMarker !== undefined) node.dataset.videoPromptMarker = nextRaw;
  node.textContent = label;
  node.dispatchEvent(new Event("input", {bubbles: true}));
  if (rule) syncRetentionMode(currentScript(node.closest(".structChipEditor")), rule.key, value);
  refreshPeek();
  toast("保留方式改为「" + label + "」");
}

/** 点保留方式芯片出的菜单：词表还是主站那一份（图片/视频一组、音频一组）。 */
function retentionMenu(node) {
  if (typeof ReferenceRules === "undefined") return;
  const rule = ruleOfChip(node);
  if (!rule) return toast("这枚保留方式不在一行「参考保留」里");
  const a = assetOfRuleKey(rule.key);
  const items = [[null, "保留方式"]];
  ReferenceRules.modesFor(a?.kind === "audio" ? "audio" : "image").forEach(([key, name]) =>
    items.push([key, name]),
  );
  openList(node, "retention", items, rule.mode, (value) => applyRetention(node, value));
}

function showPeek(anchor) {
  const id = anchor.dataset.ref || anchor.dataset.id,
    a = asset(id);
  if (!a || lightbox.open) return;
  clearTimeout(openTimer);
  keepPeek();
  if (previewAnchor === anchor && peek.matches(":popover-open")) return;
  previewAnchor = anchor;
  const history = viewer.contains(anchor);
  const editing=continuationDialog.contains(anchor);
  const label =
    anchor.querySelector("span")?.textContent || referenceName(a.tag);
  // peek 是 popover：挂在 modal dialog 外面时会被判成 inert，showPopover 会抛错，
  // 所以谁在 top layer，就挂到谁身上（面板 / 成片续写弹窗）。
  const inDialog = anchor.closest("dialog");
  const parent = inDialog || (history ? viewer : document.body);
  if (peek.parentNode !== parent) parent.append(peek);
  // 名字和素材编号不摆在浮层里；点顶部画面就直接走现有的预览弹窗。
  const openable = a.kind !== "audio";
  peek.innerHTML =
    (openable
      ? '<button type="button" class="peekMedia" data-peek="view" title="点击预览" aria-label="预览 ' +
        esc(assetName(a)) +
        '">'
      : '<div class="peekMedia">') +
    mediaHTML(a, false, label) +
    (openable ? "</button>" : "</div>") +
    '<div class="peekActions"><button data-peek="view">' +
    icon("maximize-2") +
    "预览</button>" +
    (editing || !frameMode ? '<button data-peek="insert">引用</button>' : "") +
    '<button data-peek="replace">替换</button><button data-peek="remove" aria-label="移除引用">' +
    icon("x") +
    "</button></div>";
  if (history)
    peek
      .querySelectorAll("[data-peek]:not([data-peek=view])")
      .forEach((b) => b.remove());
  // 创作栏里的素材可以就地写使用规则；成片详情里只做预览。
  const composer = !history && !editing;
  const rules = composer ? rulesPanel(a, anchor) : null;
  if (rules) peek.append(rules);
  peek.dataset.sticky = rules ? "1" : "";
  if (!peek.matches(":popover-open")) peek.showPopover();
  placePeek();
  reveal(peek, 7);
}
const anchorSelector =
  "#inputs .tile.filled,#editRefs .tile.filled,#continuationPrompt .refChip[data-ref],#prompt .refChip,#details .refChip,.structCompose .tile.filled,.structCompose .refChip,.structChipEditor .refChip[data-ref]";
document.addEventListener("focusin", (e) => {
  const a = e.target.closest(anchorSelector);
  if (a && a !== previewFocus && a.matches(":focus-visible")) showPeek(a);
});
document.addEventListener("pointerover", (e) => {
  if (e.pointerType === "touch") return;
  const a = e.target.closest(anchorSelector);
  if (a || peek.contains(e.target)) keepPeek();
  if (a && !a.contains(e.relatedTarget)) {
    clearTimeout(openTimer);
    openTimer = setTimeout(() => showPeek(a), 150);
  }
});
document.addEventListener("pointerout", (e) => {
  const a = e.target.closest(anchorSelector) || e.target.closest("#refPeek");
  if (!a || a.contains(e.relatedTarget)) return;
  clearTimeout(openTimer);
  clearTimeout(closeTimer);
  closeTimer = setTimeout(fadePeek, 160);
});
document.addEventListener(
  "click",
  (e) => {
    const preview = e.target.closest('[data-preview-asset],[data-peek="view"]');
    const anchor = preview && peek.contains(preview) ? previewAnchor : preview || e.target.closest(anchorSelector);
    if (anchor) {
      e.preventDefault();
      e.stopPropagation();
      showLightbox(anchor);
    } else if (!peek.contains(e.target) && !listMenu.contains(e.target)) hidePeek();
  },
  true,
);
document.addEventListener("keydown", (e) => {
  // 事件目标不一定是元素（合成事件可能落在 document 上），先兜住再找锚点。
  const a = e.target instanceof Element ? e.target.closest(anchorSelector) : null;
  if (a && !a.matches("button") && ["Enter", " "].includes(e.key)) {
    e.preventDefault();
    a.click();
  }
  if (e.key === "Escape" && previewAnchor) {
    e.preventDefault();
    hidePeek();
  }
});
peek.onclick = (e) => {
  const op = e.target.closest("[data-peek]")?.dataset.peek;
  if (!op || !previewAnchor) return;
  const anchor = previewAnchor,
    id = anchor.dataset.ref || anchor.dataset.id,
    a = asset(id),
    side = anchor.dataset.do;
  hidePeek();
  if (!a) return;
  if(continuationDialog.open){
    if(op==="insert") return insertEditTag(id);
    if(op==="replace"){replacing=id;openDrawer("assets");return}
    changeEditReference(continuationSettings().opt,id);
    updateContinuation();
    return;
  }
  if (op === "insert") return insertReference(id);
  if (op === "replace") {
    if (frameMode) slot = side;
    else replacing = id;
    openDrawer("assets");
    return;
  }
  if (frameMode) {
    if (side === "first") first = null;
    else last = null;
  } else removeReference(id);
  controls();
};
lightbox.onclick = (e) => {
  if (e.target === lightbox || e.target.closest("[data-close-preview]")) {
    lightbox.close();
    return;
  }
  const action = e.target.closest("[data-lb]");
  if (action) {
    const { a } = previewItems[previewIndex];
    if (!a) return;
    if (action.dataset.lb === "cite") {
      lightbox.close();
      citeIntoPrompt(a.id);
      return;
    }
    return action.dataset.lb === "tag"
      ? openTagEditor("assets", a.id, action)
      : openNameEditor("assets", a.id, action);
  }
  const button = e.target.closest("button");
  if (button?.dataset.previewStep) movePreview(Number(button.dataset.previewStep));
  if (button?.dataset.previewZoom) zoomPreview(Number(button.dataset.previewZoom));
};
lightbox.onkeydown = (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches("video,audio")) return;
  const steps = { ArrowLeft: -1, ArrowRight: 1 };
  const zoom = { "+": 1, "=": 1, "-": -1, "0": 0 };
  if (e.key in steps) {
    e.preventDefault();
    movePreview(steps[e.key]);
  } else if (e.key in zoom && !previewZoom.hidden) {
    e.preventDefault();
    zoomPreview(zoom[e.key]);
  }
};
previewStage.addEventListener("wheel", (e) => {
  if (!previewMedia.querySelector("img") || !e.deltaY || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  if (e.timeStamp - lastZoomWheel < 100) return;
  lastZoomWheel = e.timeStamp;
  zoomPreview(e.deltaY < 0 ? 1 : -1, e);
}, { passive: false });
previewStage.onpointerdown = (e) => {
  if (e.pointerType !== "mouse" || e.button || !e.target.matches("img") ||
      !previewStage.classList.contains("pannable")) return;
  previewDrag = { x: e.clientX + previewStage.scrollLeft, y: e.clientY + previewStage.scrollTop };
  previewStage.setPointerCapture(e.pointerId);
  previewStage.classList.add("panning");
};
previewStage.onpointermove = (e) => {
  if (previewDrag) previewStage.scrollTo(previewDrag.x - e.clientX, previewDrag.y - e.clientY);
};
previewStage.onlostpointercapture = () => {
  previewDrag = null;
  previewStage.classList.remove("panning");
};
lightbox.onclose = () => {
  if (lightbox.open) return;
  cancelAnimationFrame(zoomFrame);
  previewMedia.replaceChildren();
  previewItems = [];
  if (resumePlayer && viewer.open) player.play().catch(() => {});
  previewFocus?.focus({ preventScroll: true });
  previewFocus = null;
};
window.addEventListener("resize", hidePeek);
window.addEventListener("resize", () => sizePreview());
$("#inputs").addEventListener("scroll", hidePeek);
let timelineTimer = null; // 手改正文后延后一拍再补位，别在打字途中动正文
prompt.addEventListener("scroll", hidePeek);
prompt.addEventListener("input", () => {
  // 补位排在前面：还没有扩写稿的时候也要能补。
  clearTimeout(timelineTimer);
  timelineTimer = setTimeout(normalizeTimeline, 600);
  if (!aiPlan?.text) return;
  // 在原稿上改就更新原稿，在扩写稿上改就更新扩写稿：两份都留着，切回来还是自己那份。
  if (aiView === "draft") aiPlan.draft = prompt.value;
  else if (prompt.value.trim() !== aiPlan.text.trim()) {
    aiPlan.text = prompt.value;
    aiPrevious = prompt.value;
  }
});

/**
 * 分镜是时间线上首尾相接的片段，任何一处改动都重新铺一遍时间线：
 *   · 删了一镜 → 后面整串补位（编号 1..N，时间无缝接上）；
 *   · 改某镜时间 → 左边那镜按新边界调长度，它自己和后面按各自长度顺延；
 * 总长跟着变，系统时长吸附到不小于总长的最近档位（5+17i 帧）。
 */
let timelineSeen = {draft: null, expanded: null}; // 上一次的镜头快照，用来分辨「删了一镜」和「改了哪一镜的起点」
/** 记下两份稿子当前的镜头快照：改之前先有一份，才认得出改的是哪一条边界。 */
function snapshotTimeline() {
  const T = window.H3Timeline;
  if (!T) return;
  const sources = {draft: aiPlan?.draft || prompt.value, expanded: aiPlan?.text || ""};
  for (const [key, text] of Object.entries(sources)) {
    const shots = T.parse(text || "");
    timelineSeen[key] = shots.map((shot) => ({number: shot.number, start: shot.start, dur: shot.dur}));
  }
}
function normalizeTimeline() {
  const T = window.H3Timeline;
  if (!T) return;
  // 只有一份稿子的时候，改的就是「原稿」——别当成扩写稿写进不存在的 aiPlan 里。
  const which = aiView === "draft" || !aiPlan?.text ? "draft" : "expanded";
  const text = prompt.value;
  const shots = T.parse(text);
  const seen = Array.isArray(timelineSeen[which]) ? timelineSeen[which] : null;
  if (shots.length < 2) {
    timelineSeen[which] = shots.map((shot) => ({number: shot.number, start: shot.start, dur: shot.dur}));
    return;
  }
  // 镜头数变少＝删掉了一镜（整串补位）；起点变了＝改了某一镜的边界；只改时长＝后面顺延。
  const shift = Boolean(seen) && shots.length < seen.length;
  let edited = -1;
  if (!shift && seen && seen.length === shots.length) {
    edited = shots.findIndex(
      (shot, index) => seen[index].number === shot.number && Math.abs(seen[index].start - shot.start) > 1,
    );
  }
  const fixed = T.renumber(text, {shift, edited});
  if (fixed && fixed.text !== text) {
    applyTimelineText(which, fixed.text);
    const otherText = which === "expanded" ? draftNow() : aiPlan?.text || "";
    // 两份稿子的镜头数对不上（刚删了一镜）时先不同步：按镜头号硬套会把另一份的时间改乱。
    if (otherText && otherText !== fixed.text && T.parse(otherText).length === fixed.shots.length)
      syncOtherTimeline(which, fixed.shots);
    if (shift) {
      const before = shots.map((shot) => shot.number).join(",");
      toast("镜头补位：" + before + " → " + fixed.shots.map((shot) => shot.number).join(","));
    }
  }
  const rows = T.parse(prompt.value);
  timelineSeen[which] = rows.map((shot) => ({number: shot.number, start: shot.start, dur: shot.dur}));
  const totalSec = T.total(rows) / 1000;
  if (totalSec > 0) syncSystemDuration(totalSec);
}

init();
document.querySelector("#editTheme").onclick=()=>continuationDialog.classList.toggle("light");

/* ================================================================
   AI 扩写 + 版本谱系
   ================================================================ */
let aiPrevious = "";      // 上一次扩写稿：修订时的基线（保留未改动部分）
let aiPreviousDraft = ""; // 上一次的原稿：只在修订时帮模型理解意图，不照抄
let aiConfig = null;      // {active, providers}
let aiProvider = "";      // 当前选中的扩写供应商（结构面板顶部的下拉）

const aiSetupDialog = $("#aiSetup");

// 扩写稿和原稿不再各占一条横幅：清空按钮旁边一枚小按钮，
// 显示当前是哪一份，点一下换成另一份——对比着看，比两条命令直观。
// ================================================================ 芯片交互
// 提示词里的芯片不只是看的：
//   · 运镜芯片点一下换「运动 / 幅度 / 速度」，词条全部取自官方词表；
//   · 镜头时长框改一镜，其余镜头长度不动、后面顺延，系统参数里的时长跟着吸附。
// 时间轴的算法在 port/h3-timeline.js，这里只负责「改哪份稿子、怎么落盘」。

/** 按 H3 官方写法把运镜参数拼回去：Motion Type + amplitude + speed。 */
function composeCamera(V, hit) {
  let out = hit.motion?.en || "";
  if (hit.amplitudeKey) out += " with " + hit.amplitudeKey + " amplitude";
  if (hit.speedKey) out += " at " + hit.speedKey + " speed";
  return out;
}

/** 把菜单选中的一项写回芯片。 */
function applyCamera(node, value) {
  const V = window.H3Vocabulary;
  const hit = V?.parse(node?.dataset?.chipRaw || "");
  if (!hit) return;
  const cut = value.indexOf(":");
  const kind = value.slice(0, cut);
  const word = value.slice(cut + 1);
  const next = { ...hit };
  if (kind === "m") {
    const motion = V.findMotion(word);
    if (!motion) return;
    next.motion = motion;
  } else if (kind === "a") next.amplitudeKey = word;
  else if (kind === "s") next.speedKey = word;
  const out = composeCamera(V, next);
  window.PromptChips.replaceChip(node, out);
  toast("运镜改为「" + V.label(out) + "」");
}

/** 幅度 / 速度的小菜单：运动类型有 20 条，这两个参数单独一层，省得滚到底。 */
function cameraParamMenu(node, kind) {
  const V = window.H3Vocabulary;
  const hit = V?.parse(node?.dataset?.chipRaw || "");
  if (!hit) return;
  const name = kind === "a" ? "幅度" : "速度";
  const list = kind === "a" ? V.amplitudes : V.speeds;
  const current = kind === "a" ? hit.amplitudeKey : hit.speedKey;
  const items = [[null, name], [kind + ":", "不写" + name]];
  list.forEach((item) => items.push([kind + ":" + item.en, item.zh, item.en]));
  openList(node, "camera-" + kind, items, kind + ":" + (current || ""), (value) => applyCamera(node, value));
}

function cameraMenu(node) {
  const V = window.H3Vocabulary;
  const hit = V?.parse(node?.dataset?.chipRaw || "");
  if (!hit) return;
  // 第一层：先放「幅度 / 速度」两个入口（各自还能再进来改），再列运动类型。
  const items = [
    ["a:menu", "幅度 · " + (hit.amplitude ? hit.amplitude.zh : "不写"), "改幅度"],
    ["s:menu", "速度 · " + (hit.speed ? hit.speed.zh : "不写"), "改速度"],
    [null, "运动"],
  ];
  V.motions.forEach((m) => items.push(["m:" + m.en, m.zh, m.en + " · " + m.desc]));
  openList(node, "camera", items, "m:" + hit.motion.en, (value) => {
    if (value === "a:menu") return cameraParamMenu(node, "a");
    if (value === "s:menu") return cameraParamMenu(node, "s");
    applyCamera(node, value);
  });
}

/** 这块编辑器在改哪份稿子：面板右栏跟 source、面板左栏永远是原稿、别处按「扩写 / 原稿」视图。 */
function currentScript(host) {
  if (host?.closest?.(".structPanel")) {
    const inCards = host.closest('[data-struct="sections"]');
    return inCards && structurePanel?.currentSource?.() === "expanded" ? "expanded" : "draft";
  }
  return aiPlan?.text && aiView !== "draft" ? "expanded" : "draft";
}

function draftNow() {
  return aiPlan?.text && aiView !== "draft" ? aiPlan.draft || "" : prompt.value;
}

/** 时间轴改完把正文写回去：只换那一份的文字，不切视图、不动另一份的内容。 */
function applyTimelineText(which, text) {
  const value = String(text || "");
  if (which === "expanded") {
    if (aiPlan) {
      aiPlan.text = value;
      if (!aiPlan.draft) aiPlan.draft = aiView === "draft" ? prompt.value : "";
      if (aiView !== "draft") {
        prompt.value = value;
        resizePrompt();
      }
      aiChip();
    } else {
      // 没有扩写稿时只有一份正文，写回去就好。
      prompt.value = value;
      resizePrompt();
    }
  } else if (aiPlan?.text) {
    aiPlan.draft = value;
    // 提示词框正显示原稿时，改的就是框里这段文字，别只改 aiPlan 里那份副本。
    if (aiView === "draft") {
      prompt.value = value;
      resizePrompt();
    }
    aiChip();
  } else {    prompt.value = value;
    resizePrompt();
  }
  structurePanel?.replaceSource?.(value, which);
  draft();
}

/** 另一份稿子按镜头号对齐同一组时长：同一镜长度一样，后面的照样顺延。 */
function syncOtherTimeline(which, shots) {
  const T = window.H3Timeline;
  if (!T) return;
  const other = which === "expanded" ? "draft" : "expanded";
  const text = other === "expanded" ? aiPlan?.text || "" : draftNow();
  const own = which === "expanded" ? aiPlan?.text || "" : draftNow();
  // 只有一份稿子时「另一份」就是它自己，别把自己按别的镜头号重排一遍。
  if (!text || text === own) return;
  const rows = T.parse(text);
  if (!rows.length) return;
  const lengths = new Map(shots.map((shot) => [shot.number, shot.dur]));
  // 起点以正在改的这一份为准：两份稿子必须落在同一条时间轴上，总长才对得上。
  let cursor = shots.length ? shots[0].start : 0;
  const aligned = rows.map((row) => {
    const dur = lengths.has(row.number) ? lengths.get(row.number) : row.end - row.start;
    const start = cursor;
    cursor = start + dur;
    return { ...row, start, end: cursor, dur };
  });
  const next = T.rewrite(text, aligned);
  if (next !== text) applyTimelineText(other, next);
}

/** 镜头总长 → 参数里的「时长」：取不小于总长的最近档位（17k+5 帧），免得后面的镜头被截掉。 */
function syncSystemDuration(seconds) {
  if (!(seconds > 0)) return;
  const need = Math.ceil(seconds * 24 + 1 - 1e-6);
  const frames = stops.find((value) => value >= need) || stops.at(-1);
  if (frames === cfg.frames) return;
  cfg.frames = frames;
  const slider = $("#durationSlider");
  if (slider) durationIndex(stops.indexOf(frames));
  else controls();
  structurePanel?.refreshParams?.();
}

function applyShotDuration(input, host) {
  const T = window.H3Timeline;
  if (!T) return;
  const typed = Number(String(input.value || "").replace(/[^\d.]/g, ""));
  if (!(typed > 0)) return;
  const which = currentScript(host);
  const base = which === "expanded" ? aiPlan?.text || "" : draftNow();
  const before = T.parse(base);
  const number = Number(input.closest("[data-chip-shot]")?.dataset.chipShot);
  if (!before.length || !Number.isFinite(number)) return;
  const next = T.respace(before, number, typed * 1000);
  const text = T.rewrite(base, next);
  if (text === base) return;
  applyTimelineText(which, text);
  syncOtherTimeline(which, next);
  const totalSec = T.total(next) / 1000;
  syncSystemDuration(totalSec);
  const limit = (stops.at(-1) - 1) / 24;
  toast(
    "镜头 " + number + " 改成 " + T.secondsText(typed * 1000) + " 秒 · 总长 " +
      T.secondsText(T.total(next)) + " 秒" +
      (totalSec > limit + 0.01 ? "（超过模型最长 " + limit.toFixed(1) + " 秒）" : ""),
  );
}

if (window.PromptChips) {
  // 点芯片先看它是什么：保留方式换词，运镜换运动/幅度/速度。
  PromptChips.setChipMenu((node) =>
    node?.dataset?.chipKind === "retention" ? retentionMenu(node) : cameraMenu(node),
  );
  PromptChips.setDurationHandler(applyShotDuration);
}

function aiChip() {
  const host = $("#aiSwitch");
  if (!host) return;
  const on = !!aiPlan?.text;
  host.hidden = !on;
  if (!on) return;
  const expanded = aiView !== "draft";
  host.querySelector('[data-ai="label"]').textContent = expanded ? "扩写" : "原稿";
  host.classList.toggle("draft", !expanded);
  host.setAttribute("aria-pressed", String(expanded));
  host.title = expanded ? "当前显示扩写稿 · 点一下切回原稿" : "当前显示原稿 · 点一下看扩写稿";
}

// 在扩写稿 / 原稿之间切：正文换成另一份，光标落到末尾，接着就能改。
function showAiView(view) {
  if (!aiPlan?.text) return;
  aiView = view === "draft" ? "draft" : "expanded";
  const text = aiView === "draft" ? aiPlan.draft || "" : aiPlan.text;
  prompt.value = text;
  resizePrompt();
  aiChip();
  controls();
  snapshotTimeline();
  prompt.focus({ preventScroll: true });
  const range = document.createRange();
  range.selectNodeContents(prompt);
  range.collapse(false);
  const selection = getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

async function loadAiConfig(force) {
  if (aiConfig && !force) return aiConfig;
  const cfg = await api("prompt/settings");
  aiConfig = cfg;
  if (!aiProvider || !(cfg.providers || []).some((p) => p.slug === aiProvider)) {
    aiProvider = cfg.active;
  }
  return cfg;
}

/** 结构面板顶部的「扩写」按钮走这里：只负责请求，结果由面板落成六段卡片。 */
async function requestExpand({ draft, provider, previous, previousDraft, includePrevious }) {
  const p = params();
  const wanted = promptMode();
  const data = await api("prompt/expand", {
    draft,
    mode: wanted,
    seconds: (p.frames || 73) / 24,
    size: p.size,
    refs: frameMode ? [] : [...refs].map((id) => referencePayload(id, draft)).filter(Boolean),
    keyframes: frameMode ? { first: first || null, last: last || null } : {},
    previous: previous || null,
    previous_draft: previousDraft || null,
    include_previous: !!includePrevious,
    provider: provider || undefined,
  });
  if (!data?.text || /^```/.test(String(data.text).trim())) {
    throw Error("扩写稿格式不对（带代码块或为空），再扩一次");
  }
  // 扩写挑了另一种模式（两张图更像前后状态之类）：现场把素材搬进对应槽位，
  // 素材原样记在 aiModeSwitch 里，用户用上面的模式按钮换回去时按原样还原。
  const moved = applyExpandedMode(data, wanted);
  aiPendingMode = data.mode || "";
  return { ...data, movedMode: moved };
}

/** 一份素材要告诉模型什么：标签由后端编号，这里只带它自己的身份与用户规则。 */
function referencePayload(id, draftText) {
  const a = asset(id);
  if (!a) return null;
  let rule = null;
  try {
    const rules = window.ReferenceRules?.parse?.(String(draftText || "")) || null;
    const key = window.ReferenceRules?.ownerKey?.(a.tag);
    rule = key && rules ? rules.get(key) || null : null;
  } catch (e) {
    rule = null;
  }
  return {
    id,
    role: rule?.role || "",
    retention: rule?.mode || "",
    shots: rule?.shots || [],
    note: rule?.note || "",
  };
}

/** 把素材搬到扩写选中的模式要求的槽位；返回是否有动作。 */
function applyExpandedMode(data, was) {
  const target = data?.mode;
  if (!target || target === was || !PromptMode) return null;
  const before = { refs: [...refs], first, last, frameMode };
  const next = PromptMode.retarget(target, before, (id) => asset(id)?.kind || "");
  if (!next) return null;
  frameMode = next.frameMode;
  refs = [...next.refs];
  first = next.first;
  last = next.last;
  aiModeSwitch = { from: was, to: target, before, reason: data.switch_reason || "" };
  controls();
  if (structureOpen()) structurePanel?.refresh?.();
  const why = data.switch_reason ? "（" + data.switch_reason + "）" : "";
  toast("已按「" + (PROMPT_MODE_LABELS[target] || target) + "」扩写" + why + " · 点模式按钮可换回");
  return target;
}

// 扩写一完成就把内容交回提示词框（不用再点「采用」），
// 原稿留在 aiPlan.draft 里，点「扩写 / 原稿」那颗按钮随时切回去对比。
function adoptExpanded(text, { run, brief, quiet } = {}) {
  const value = String(text || "").trim();
  if (!value) return;
  const draft = String(brief ?? "").trim() ||
    (aiView === "draft" ? prompt.value.trim() : aiPlan?.draft || "");
  aiPlan = {
    text: value,
    draft,
    root: aiPlan?.root || "",
    parent: aiPlan?.parent || "",
    // 这份稿子是按哪种提示词模式写的：提交时用来防止「按首尾帧写、用全能参考发」。
    mode: aiPendingMode || aiPlan?.mode || "",
  };
  aiPendingMode = "";
  aiPrevious = value;
  aiView = "expanded";
  prompt.value = value;
  resizePrompt();
  aiChip();
  controls();
  if (run) return submit();
  if (!quiet) toast("扩写稿已放进提示词框 · 点「扩写 / 原稿」可以来回对比");
}

async function openAiSetup() {
  if ($("#drawer").open) closeDrawer();
  const cfg = await loadAiConfig(true);
  const pick = $("#aiPick");
  pick.innerHTML = cfg.providers
    .map((p) => `<option value="${esc(p.slug)}">${esc(p.name)}${p.has_key ? " ✓" : ""}</option>`)
    .join("");
  pick.value = aiProvider || cfg.active;
  fillAiSetup();
  $("#aiSetupNote").textContent = cfg.env_only
    ? "当前通过环境变量读取，界面里的值不会覆盖它。"
    : "密钥只保存在本机 config/llm.json，不会进入 git。";
  if (!aiSetupDialog.open) aiSetupDialog.showModal();
}

function aiEntry() {
  const slug = $("#aiPick").value;
  return (aiConfig?.providers || []).find((p) => p.slug === slug) || {};
}
function fillAiSetup() {
  const p = aiEntry();
  $("#aiBase").value = p.base_url || "";
  $("#aiPath").value = p.path_prefix || "/v1";
  $("#aiModel").value = p.model || "";
  $("#aiKey").value = "";
  $("#aiKey").placeholder = p.has_key ? "已保存，留空则不修改" : "粘贴 API Key";
  $("#aiProxy").value = p.proxy || "";
}

async function saveAiSetup() {
  const body = {
    slug: $("#aiPick").value,
    active: $("#aiPick").value,
    base_url: $("#aiBase").value.trim(),
    path_prefix: $("#aiPath").value.trim() || "/v1",
    model: $("#aiModel").value.trim(),
    api_key: $("#aiKey").value.trim(),
    proxy: $("#aiProxy").value.trim(),
  };
  aiProvider = body.slug;
  aiConfig = await api("prompt/settings", body);
  aiSetupDialog.close();
  await loadAiConfig(true);
  structurePanel.refreshProviders();
  toast("扩写接口已保存");
}

async function testAiSetup() {
  const slug = $("#aiPick").value;
  const body = {
    slug,
    base_url: $("#aiBase").value.trim(),
    path_prefix: $("#aiPath").value.trim() || "/v1",
    model: $("#aiModel").value.trim(),
    proxy: $("#aiProxy").value.trim(),
  };
  if ($("#aiKey").value.trim()) body.api_key = $("#aiKey").value.trim();
  const note = $("#aiSetupNote");
  note.textContent = "正在测试…";
  try {
    // 先在内存里保存，再探活，避免用户为了测试还得先点保存
    aiConfig = await api("prompt/settings", body);
    const r = await api("prompt/test", { provider: slug });
    note.textContent = `连通 · ${r.model} · ${r.seconds} 秒 · ${r.reply}`;
  } catch (e) {
    note.textContent = "失败：" + e.message;
  }
}

async function renderVersions(t) {
  const host = $("#versionPanel");
  if (!host || !t) return;
  let data;
  try {
    data = await api("versions/" + encodeURIComponent(t.id));
  } catch {
    host.innerHTML = "";
    return;
  }
  if (current?.id !== t.id || !document.body.contains(host)) return;
  const p = t.params || {};
  const draft = p.prompt_draft || p.original_prompt || "";
  const expanded = p.prompt_expanded || "";
  const rows = data.versions || [];
  host.dataset.draft = draft;
  host.dataset.expanded = expanded;
  host.innerHTML =
    rows.length > 1
      ? `<div class="pSection"><div class="pCapRow">${pCap("版本")}<small>${rows.length} 个版本</small></div>` +
        `<ol class="versionList">` +
        rows
          .map(
            (r) =>
              `<li class="${r.id === t.id ? "on" : ""}"><button data-task="${esc(r.id)}" data-do="viewTask">` +
              `<b>第 ${r.index} 版</b><small>${esc(date(r.created))} · ${
                { done: "成片", running: "生成中", queued: "排队", failed: "失败", cancelled: "已取消" }[r.status] || r.status
              }${r.expanded ? " · 扩写" : " · 原稿直出"}</small></button></li>`,
          )
          .join("") +
        `</ol></div>`
      : "";
}

$("#aiPick")?.addEventListener("change", fillAiSetup);
aiChip();
