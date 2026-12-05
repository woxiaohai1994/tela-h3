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
const icon = (n, cls = "") =>
  `<svg class="icon ${cls}" aria-hidden="true"><use href="/ui/icons.svg#${n}"/></svg>`;
all("[data-i]").forEach((el) => (el.outerHTML = icon(el.dataset.i)));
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
const speeds = {
  turbo4: "Turbo · 4 步",
  turbo8: "Turbo · 8 步",
  pika_fl2va: "Pika · 6 步",
  pika_ref2va: "Pika · 6 步",
  none: "基础模型 · 25 步",
};
const defaults = {
  aspect: "智能",
  tier: 1,
  layoutVersion: 2,
  size: [1280, 704],
  frames: 73,
  audio: "generate",
  family:{},
  fidelity: "fast",
  speed: { t2v: "turbo4", ref2va: "pika_ref2va", fl2va: "turbo4" },
  samplingVersion: 1,
  seed: "",
  batch: 1,
};
const storedConfig = storage("config", {});
let cfg = { ...structuredClone(defaults), ...storedConfig, batch: 1 },
  prefs = { hover: true, loop: false, ...storage("prefs", {}) };
// Older configs saved the default and manual choices in the same field.
if (!storedConfig.samplingVersion && cfg.speed.fl2va === "turbo8") {
  cfg.speed.fl2va = defaults.speed.fl2va;
}
let presets,
  assets = [],
  historyRows = [],
  tasks = [],
  paused = false,
  refs = [],
  first = null,
  last = null,
  frameMode = false,
  slot = "",
  pop = "",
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
  expanded = false;
const prompt = $("#prompt"),
  player = $("#player"),
  viewer = $("#viewer");
const asset = (id) => assets.find((a) => a.id === id),
  assetUrl = (a) =>
    "/files/upload/" + encodeURIComponent(a.path.split(/[\\/]/).pop());
const cover = (t) => "/files/cover/" + encodeURIComponent(t.result.name);
const mode = () => (frameMode ? "fl2va" : refs.length ? "ref2va" : "t2v");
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
function params() {
  return {
    mode: mode(),
    prompt: prompt.value.trim(),
    size: cfg.size,
    frames: cfg.frames,
    seed: cfg.seed === "" ? -1 : Number(cfg.seed),
    audio: cfg.audio,
    family:activeFamily(),fidelity:activeFamily()==="nvfp4"?cfg.fidelity:"fast",
    lora: cfg.speed[mode()],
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
function columns() {
  const grid = $("#grid"),
    button = $("#columns");
  const gap = parseFloat(getComputedStyle(grid).columnGap) || 16;
  const limit = Math.max(
    1,
    Math.min(8, Math.floor((grid.clientWidth + gap) / (184 + gap))),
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
    " 个视频" +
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
new ResizeObserver(columns).observe($("#grid"));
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
      [raw(t.params), t.params.seed, t.result.name]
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
function card(t) {
  return `<article class="card"><button class="cover" data-open="${t.id}" aria-label="播放 ${esc(title(t.params))}"><img loading="lazy" src="${cover(t)}" alt="视频封面"><span class="badge">${clock((t.params.total_frames || t.params.frames) / 24)}</span></button><div class="quick">${btn("star", icon("heart"), "收藏", favorites.has(t.id) ? "starred" : "")}${ib("reuse", "copy", "复用参数")}<a download href="${t.result.url}" title="下载视频" aria-label="下载视频">${icon("download")}</a>${ib("removeWork", "trash-2", "移入回收站")}</div><span class="caption" title="${esc(raw(t.params))}">${esc(title(t.params))}</span></article>`;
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
    if (!ahead.length || waits.some((x) => x == null)) return "等待生成" + own;
    const wait = waits.reduce((a, b) => a + b, 0);
    const duration = t.forecast?.mid;
    const finish = duration
      ? new Date((now + wait + duration) * 1000).toLocaleTimeString("zh-CN", {
          hour12: false,
          hour: "2-digit",
          minute: "2-digit",
        })
      : "";
    return `等待生成${own}<br><small>预计排队 ${sec(wait)}${finish ? " · 约 " + finish + " 完成" : ""}</small>`;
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
function gallery(force = false) {
  const jobs = active().reverse(),
    items = visible().slice(0, limit),
    key = [...jobs, ...items].map((t) => t.id + t.status).join(",");
  if (force || key !== gridKey) {
    stopHover();
    gridKey = key;
    $("#grid").innerHTML =
      jobs
        .map((t) => {
          const a = asset(ids(t.params)[0]);
          return `<article class="card"><button class="cover job" data-do="queue">${a?.kind === "image" ? `<img class="busyArt" src="${assetUrl(a)}" alt="">` : ""}<div class="jobText" id="job${t.id}"></div></button><span class="caption">${esc(title(t.params))}</span></article>`;
        })
        .join("") + items.map(card).join("") ||
      '<div class="empty">这里将展示你的作品<br>在下方输入提示词，或添加参考素材开始创作</div>';
    reveal($("#grid"), 7);
    $("#more").hidden = items.length >= visible().length;
    all("[data-open]").forEach((el) => {
      el.onpointerenter = (ev) => {
        if (!prefs.hover || ev.pointerType === "touch" || viewer.open || drawer)
          return;
        stopHover();
        hoverTimer = setTimeout(() => {
          const t = historyRows.find((x) => x.id === el.dataset.open);
          if (!t) return;
          const v = document.createElement("video");
          hoverVideo = v;
          v.muted = true;
          v.playsInline = true;
          v.src = t.result.url;
          v.poster = cover(t);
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
  jobs.forEach((t) => ($("#job" + t.id).innerHTML = status(t)));
  selectionUI();
  $("#count").textContent = jobs.length;
  timing();
}
$("#search").oninput = $("#filter").onchange = () => gallery(true);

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
    }),
  );
}
function resizePrompt() {
  draft();
  updateReferenceMarkers();
  prompt.classList.toggle("empty", !prompt.value);
  prompt.classList.toggle("large", expanded);
  const toggle = $("[data-do=expand]");
  if (toggle.getAttribute("aria-expanded") === String(expanded)) return;
  toggle.setAttribute("aria-expanded", String(expanded));
  toggle.title = expanded ? "收起提示词" : "展开提示词";
  toggle.innerHTML = icon(expanded ? "minimize-2" : "maximize-2");
}
function tile(id, label, action) {
  const a = asset(id);
  return `<button type="button" class="tile ${a ? "filled" : ""}" aria-label="${esc(label || a?.tag || "添加素材")}" data-do="${action}" data-id="${id || ""}" title="${esc(a ? "" : label)}">${a?.kind === "image" ? `<img src="${assetUrl(a)}" alt="">` : icon(a ? "file" : "plus")}${label || a ? `<span>${label || esc(a.tag)}</span>` : ""}</button>`;
}
function referenceTiles(selected,label=()=>"",action="remove"){
  return selected.map(id=>tile(id,label(id),action)).join("")+tile(null,"","assets");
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
  const keys = taskMode === "ref2va" ? [...(inventory?.edit_turbo || []),"pika_ref2va"] :
    taskMode === "fl2va" ? ["turbo4", "turbo8", ...(presets?.pika_lcm ? ["pika_fl2va"] : [])] :
    ["turbo4", "turbo8", "pika_fl2va"];
  return [...keys.filter(k => inventory?.adapters.includes(k)), "none"];
}
function modelControls(taskMode = mode(), config = cfg, inventory = presets?.installed) {
  const key = taskMode === "ref2va" ? "ref2va" : "fl2va";
  return {
    key, taskMode, config, inventory, available: families(key, inventory),
    family: activeFamily(key, config, inventory), options: sampling(taskMode, inventory),
    speed: config.speed[taskMode], fidelity: config.fidelity,
  };
}
function selectModel({key, taskMode, config}, field, value) {
  if (field === "family") config.family[key] = value;
  if (field === "speed") config.speed[taskMode] = value;
  if (field === "precision") config.fidelity = value;
}
function precisionLabel(f,quality){return f==="nvfp4"&&quality==="high"?"NVFP4A8":modelNames[f]||"未安装"}
function quality(){
 if(!presets?.installed)return presets?"状态未知":"检测中";
 if(presets.installed.missing.length)return "缺少组件";
 if(!activeFamily())return "缺少模型";
 return speeds[cfg.speed[mode()]].replace("基础模型", "基础").replace(" · ", " ");
}
function chip(i, label, dropdown = true) {
  return icon(i) + '<span class="chipLabel">' + esc(label) + '</span>' +
    (dropdown ? icon("chevron-down", "chev") : "");
}
function renderGenerationControls(size, duration, model, labels) {
  size.innerHTML = chip("rectangle-horizontal", labels.size, !labels.locked);
  if (labels.locked)
    size.insertAdjacentHTML("beforeend", '<svg class="icon chev" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>');
  duration.innerHTML = chip("clock", labels.duration);
  model.innerHTML = chip("layers", labels.model);
  model.title = labels.title;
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
    : referenceTiles(refs);
  $("#mode").innerHTML = chip(
    frameMode ? "keyframes" : "reference",
    frameMode ? "首尾帧" : "全能参考",
  );
  renderGenerationControls($("#size"), $("#duration"), $("#quality"), {
    size: cfg.aspect + " · " + (sizePending ? "读取中" : cfg.size.join("×")),
    duration: secondsLabel(cfg.frames), model: quality(),
    title: "推理质量 · " + precisionLabel(activeFamily(), cfg.fidelity),
  });
  $("#audio").innerHTML = icon(cfg.audio === "none" ? "volume-x" : "volume-2");
  $("#audio").title =
    cfg.audio === "none" ? "无声，点击生成声音" : "生成声音，点击静音";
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
  $("#generate").textContent =
    (schedule === "now" ? "生成" : "加入队列") +
    (cfg.batch > 1 ? " ×" + cfg.batch : "") +
    " ↑";
  $("#generate").disabled = busy || uploading || sizePending;
  resizePrompt();
  timing();
}
const choice = (key, v, label, on) =>
  `<button data-set="${key}" data-v="${v}" aria-pressed="${!!on}" class="${on ? "on" : ""}">${label}</button>`;
const group = (label, body) =>
  `<div class="group"><span>${label}</span><div>${body}</div></div>`;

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
      ? "跟随 " + a.tag + (aspect ? " · " + aspect : "")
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
function sizeDescription() {
  return sizeNote + (sizeNote && !sizePending ? "　·　" : "") +
    (sizePending ? "" : cfg.size.join(" × ") + " px");
}

function syncSizeChoices() {
  for (const button of all('#popup [data-set="aspect"], #popup [data-set="tier"]')) {
    const { set, v } = button.dataset;
    const selected = set === "aspect" ? cfg.aspect === v : !cfg.exact && cfg.tier === +v;
    button.classList.toggle("on", selected);
    button.setAttribute("aria-pressed", String(selected));
  }
  const note = $("#popup .sizeNote");
  if (note) note.textContent = sizeDescription();
}

function sizePanel() {
  const choices =
    choice(
      "aspect",
      "智能",
      '<span class="shape">' + icon("sparkles") + "</span>智能",
      cfg.aspect === "智能",
    ) +
    Object.keys(dimensions)
      .map((r) => {
        const [w, h] = r.split(":").map(Number),
          scale = 22 / Math.max(w, h);
        return choice(
          "aspect",
          r,
          `<span class="shape"><b style="width:${w * scale}px;height:${h * scale}px"></b></span>${r}`,
          cfg.aspect === r,
        );
      })
      .join("");
  return (
    group("画面比例", `<div class="choices ratios">${choices}</div>`) +
    group(
      "清晰度",
      `<div class="choices clarity">${tiers.map((v, i) => choice("tier", i, v, !cfg.exact && cfg.tier === i)).join("")}</div><small class="sizeNote">${esc(sizeDescription())}</small>`,
    )
  );
}

const stops = Array.from({ length: 36 }, (_, i) => 5 + 17 * i);
function secondsLabel(n) {
  return Number((n / 24).toFixed(1)) + " 秒";
}
function durationControl(id, label, min, max, value, text, ticks, format) {
  return `<div class="durationBox">
    <div class="between"><button type="button" data-duration-step="-1" title="缩短">−</button>
    <output ${id === "durationSlider" ? 'id="seconds"' : ""}>${text}</output>
    <button type="button" data-duration-step="1" title="延长">＋</button></div>
    <input type="range" id="${id}" min="${min}" max="${max}" step="1" value="${value}" aria-label="${label}" aria-valuetext="${text}">
    <div class="between ticks">${ticks.map(n => `<button type="button" data-seconds="${n}">${format(n)}</button>`).join("")}</div></div>`;
}
function timePanel() {
  return group("视频时长", durationControl("durationSlider", "视频时长", 0, stops.length - 1,
    Math.max(0, stops.indexOf(cfg.frames)), secondsLabel(cfg.frames),
    [5, 124, 243, 362, 481, stops.at(-1)], secondsLabel));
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

// Match the bundled LightX2V v1.0 and Pika Flex adapters. These are
// selection hints based on the authors' goals, not a quality ranking.
const samplingHints = {
  turbo4: "优先速度，适合快速试稿",
  turbo8: "换一种效果，通常比 4 步慢",
  pika_fl2va: "关注画面风格、构图和音画同步",
  pika_ref2va: "结合素材，参考风格和运镜",
  none: "不加载加速 LoRA，通常较慢",
};
function qualityOptions(label, key, current, choices) {
  const impact = { speed: "步数影响耗时，不能据此判断画质", precision: "影响计算精度，不改变分辨率", family: "可选权重取决于显卡和已安装模型" };
  return `<div class="qSection" role="group" aria-label="${label}">
    <div class="qLabel">${label}<span>${impact[key]}</span></div>
    <div class="qChoices q-${key}">${choices.map(([value, title, hint]) =>
      `<button type="button" data-set="${key}" data-v="${value}" aria-pressed="${value === current}">
        <span>${title}</span>${icon("check")}${hint ? `<small>${hint}</small>` : ""}
      </button>`).join("")}</div></div>`;
}
function qualityPanel(state = modelControls()) {
  const {family, available, options, speed, fidelity, key, inventory} = state;
  if (!inventory)
    return "<p>未能读取模型状态。请重启工作台并刷新页面，暂时无需重新下载。</p>";
  const engine = key === "ref2va" ? "Ref2VA" : "FL2VA";
  if (inventory.missing.length)
    return "<p>缺少公共组件，请运行安装助手补齐后刷新页面。</p>";
  if (!family)
    return `<p>当前模式需要 ${engine}，请在安装助手中选择该模型，安装后刷新页面。</p>`;
  const note = inventory.legacy ? "旧版后台仅支持当前权重，切换其他主模型需重启工作台" : "当前模式使用的主模型";
  const model = available.length === 1
    ? `<div class="qModel" title="${note}"><span>主模型</span><strong>${engine} · ${modelNames[family]}</strong></div>`
    : qualityOptions("主模型 · " + engine, "family", family, available.map(f => [f, modelNames[f],
        {int4:"通用轻量，适合 30、40 系",nvfp4:"50 系原生加速",int8:"权重较大，适合对照"}[f]]));
  const sampler = qualityOptions("采样方案", "speed", speed,
    options.map(k => [k, speeds[k], samplingHints[k]]));
  const precision = available.includes("nvfp4") ? qualityOptions("推理精度", "precision", fidelity, [
    ["fast", "速度优先", "NVFP4 · 适合日常生成"],
    ["high", "更高精度", "NVFP4A8 · 可能更慢"],
  ]) : "";
  const advice = {
    turbo4: "LightX2V 的快速方案。想先看构图、试提示词或一次生成多个版本，可以从这里开始。",
    turbo8: "LightX2V 的另一套加速权重。通常比 4 步慢，构图和动作可能不同。对 4 步的效果不满意时可以试试。",
    pika_fl2va: "Pika Flex 训练时兼顾画面美感和指令跟随。重视人物构图、镜头风格或声音与动作的配合时，可以试试。",
    pika_ref2va: "Pika Flex 支持组合图片、视频和声音。想参考场景风格、镜头运动或主体外观时，可以选它。",
    none: "沿用当前 H3 主模型，关闭加速 LoRA。25 步是工作台的设置，无需另下主模型。",
  };
  if(key==="ref2va" && inventory.edit_turbo){
    for(const k of inventory.edit_turbo)
      advice[k]="使用现有首尾帧 Turbo 加速全能参考，支持图片、视频和音频。跨模型使用，效果可能随素材变化。";
  }
  if (!presets.pika_lcm) {
    const notice = "当前后台使用旧版采样。重启更新后的工作台并刷新，即可使用 Pika 六步新参数和首尾帧。";
    if (state.taskMode === "fl2va") for (const key of options) advice[key] = notice;
    else advice.pika_fl2va = advice.pika_ref2va = notice;
  }
  // Stack all applicable descriptions in one grid cell. The longest wrapped
  // message determines the height at the current width and font size.
  const tips = options.map(k => `<span data-tip="${k}" aria-hidden="${k !== speed}">${advice[k]}</span>`).join("");
  return `<section class="qualityOptions">${model}${sampler}${precision}<p class="qAdvice" aria-live="polite" aria-atomic="true">${tips}</p></section>`;
}

function syncQualityChoices(root = $("#popup"), {family, speed, fidelity} = modelControls()) {
  const selected = {family, speed, precision: family === "nvfp4" ? fidelity : null};
  for (const button of root.querySelectorAll(".qChoices [data-set]")) {
    const {set, v} = button.dataset;
    button.setAttribute("aria-pressed", String(selected[set] === v));
    button.disabled = set === "precision" && family !== "nvfp4";
  }
  const label = root.querySelector(".q-precision")?.previousElementSibling?.querySelector("span");
  if (label) label.textContent = family === "nvfp4" ? "影响计算精度，不改变分辨率" : "当前模型使用固定精度，仅 NVFP4 可切换";
  for (const tip of root.querySelectorAll("[data-tip]")) {
    const hidden = String(tip.dataset.tip !== selected.speed);
    if (tip.getAttribute("aria-hidden") !== hidden) tip.setAttribute("aria-hidden", hidden);
  }
}
function advanced(){
 return `<details id="advanced"><summary>高级参数</summary>
 <label>随机种子<input id="seed" type="number" min="0" max="2147483647" placeholder="留空随机" value="${esc(cfg.seed)}">${ib("random", "dices", "清空，生成时随机")}</label>
 <label>批量数量<input id="batch" type="number" min="1" max="20" value="${cfg.batch}"></label><small>固定种子会用于整批。想要不同结果，请留空种子。</small>

 <div class="wrap">${btn("clear", "清空提示词", "", "link")}</div></details>`;
}
function popup(name = "", keep = false) {
  if (name) $("#toast").hidden = true;
  const box = $("#popup"),
    was = keep && $("#advanced")?.open,
    top = keep ? box.scrollTop : 0;
  const previous = pop;
  pop = name;
  $("#quality").setAttribute("aria-expanded", String(name === "quality"));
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
    if (previous && animate)
      box.animate([open, folded], {
        duration: 135,
        easing: "ease-in",
      }).onfinish = hide;
    else hide();
    return;
  }
  box.hidden = false;
  if (!keep && animate)
    box.animate([folded, open], {
      duration: 215,
      easing: "cubic-bezier(.2,.8,.2,1)",
    });
  box.className = ["mode", "mention"].includes(name) ? "compact" : "";
  if (name === "mention")
    box.innerHTML =
      assets
        .map(
          (a) =>
            `<button class="menu" data-mention="${a.id}">${thumb(a)}${esc(a.tag)}　${esc(a.name.slice(0, 24))}</button>`,
        )
        .join("") || menu("assets", "添加素材");
  else
    box.innerHTML =
      `<div class="bar" style="padding:0 0 10px"><h2>${name === "duration" ? "视频时长" : name === "quality" ? "推理质量" : "生成设置"}</h2><span class="grow"></span>${name === "settings" ? btn("reset", "恢复默认", "", "link") : ""}${ib("dismiss", "x", "收起")}</div>` +
      (name === "settings"
        ? sizePanel() + timePanel() + qualityPanel() + advanced()
        : name === "duration"
          ? timePanel()
          : qualityPanel()) +
      `<small>${mode() === "ref2va" ? "Ref2VA" : "FL2VA"} · ${precisionLabel(activeFamily(),cfg.fidelity)} · ${speeds[cfg.speed[mode()]]}</small>`;
  if (name === "quality" && box.querySelector(".qModel")) {
    box.querySelector(".bar .grow").after(box.querySelector(".qModel"));
  }
  if (was && $("#advanced")) $("#advanced").open = true;
  box.classList.toggle("shortPanel", name === "duration" || name === "quality");
  box.classList.toggle("qualityPanel", name === "quality");
  syncQualityChoices();
  if (!keep || previous !== name) positionShortPanel();
  box.querySelectorAll("input[type=range]").forEach(paintRange);
  box.scrollTop = top;
}

function positionShortPanel() {
  const name = pop, box = $("#popup");
  if (name === "duration" || name === "quality") {
    const r = $("#" + name).getBoundingClientRect(),
      d = $("#dock").getBoundingClientRect();
    box.style.left =
      Math.max(
        0,
        Math.min(
          d.width - box.offsetWidth,
          r.left - d.left + r.width / 2 - box.offsetWidth / 2,
        ),
      ) + "px";
  } else box.style.left = "";
}
window.addEventListener("resize", positionShortPanel);
function setSize(w, h) {
  cfg.aspect = nearest(w / h) || "智能";
  const i =
    dimensions[cfg.aspect]?.findIndex(([a, b]) => a === w && b === h) ?? -1;
  cfg.tier = i < 0 ? 1 : i;
  cfg.exact = i < 0 ? [w, h] : null;
}
function setChoice(k, v) {
  if (k === "aspect" || k === "tier") {
    cfg.exact = null;
    if (k === "aspect") cfg.aspect = v;
    else cfg.tier = Number(v);
  }

  if (k === "frames") cfg.frames = +v;
  if (["family", "speed", "precision"].includes(k)) {
    selectModel(modelControls(), k, v);
    controls();
    syncQualityChoices();
    return;
  }
  controls();
  if (pop === "settings") syncSizeChoices();
  else popup();
}
function changeEditReference(opt,id,next=null){
  const old=editTag(opt,id),index=opt.refs.indexOf(id);
  if(index<0 || next===id)return;
  opt.refs.splice(index,1);
  if(next){
    addReference(opt,next);
    opt.refs.splice(opt.refs.indexOf(next),1);
    opt.refs.splice(index,0,next);
  }
  opt.text=(opt.text||"").replace(/@(?:图|视频|音频)\d+/g,t=>t===old?(next?editTag(opt,next):""):t);
  if(!opt.text.trim()) opt.text="";
  if(continuationSettings().opt===opt) editStory.value=opt.text;
}
function editingAssets(){return continuationDialog.open && drawer==="assets"}
function pick(id) {
  if(editingAssets()){
    const {opt}=continuationSettings();
    if(replacing){changeEditReference(opt,replacing,id);closeDrawer();updateContinuation();return}
    if(editStory.value[editStory.selectionStart-1]==="@"){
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
function openDrawer(k) {
  stopHover();
  popup();
  drawer = k;
  if(editingAssets()) $("#drawer").append($("#files"));
  drawDrawer();
  $("#drawer").showModal();
}
function drawDrawer() {
  $("#drawerTitle").textContent = {
    assets: replacing ? "替换 " + asset(replacing)?.tag : "素材库",
    queue: "任务队列",
    prefs: "工作台设置",
    trash: "回收站",
  }[drawer];
  let html = "";
  const editing=editingAssets(), selected=editing?continuationSettings().opt.refs:refs;
  const frames=!editing && frameMode;
  if (drawer === "assets")
    html =
      `<div class="assetTools"><button class="dropZone" data-do="upload">${icon("upload")}<strong id="uploadLabel">拖入素材或点击上传</strong><small>图片、视频、音频 · 支持多选和 Ctrl + V 粘贴</small></button>
 <div class="between"><small>${replacing ? "选择或上传同类型素材，正文引用会同步替换" : frames ? "选择图片填入" + (slot === "last" ? "尾帧" : "首帧") : "已选 " + selected.length + " 个 · 按选择顺序引用"}</small>
 ${replacing ? "" : slot && ((slot === "first" && last) || (slot === "last" && first)) ? btn("copyOtherFrame", slot === "first" ? "使用尾帧图" : "使用首帧图", "", "link") : ""}${slot ? btn("emptySlot", "清空该帧") : selected.length ? btn("clearRefs", "取消全选") : ""}${btn("closeDrawer", "完成", "", "primary")}</div></div>` +
      assets
        .filter((a) => !replacing || a.kind === asset(replacing)?.kind)
        .slice()
        .reverse()
        .map(
          (a) =>
            `<div class="asset"><button data-pick="${a.id}" class="${(frames?ids(params()):selected).includes(a.id) ? "on" : ""}">${a.kind === "image" ? `<img loading="lazy" src="${assetUrl(a)}" alt="">` : icon("file")}<span>${esc(a.tag)}<br><small>${esc(a.name)}</small></span>${!frames && selected.includes(a.id) ? '<b class="order">✓ ' + (selected.indexOf(a.id) + 1) + "</b>" : ""}</button>${editing?"":btn("delete", icon("trash-2"), "删除素材")}</div>`,
        )
        .join("");
  if (drawer === "prefs")
    html = `<label class="field">悬停静音预览<input id="hoverPref" type="checkbox" ${prefs.hover ? "checked" : ""}></label><label class="field">播放器循环播放<input id="loopPref" type="checkbox" ${prefs.loop ? "checked" : ""}></label><p class="muted">悬停预览只播放一次。播放器中按空格暂停，左右逐帧，上下切换作品，F 全屏，M 静音，L 切换循环。</p>`;
  if (drawer === "queue")
    html =
      btn("pause", paused ? "继续队列" : "暂停后续任务") +
      tasks
        .map(
          (t) =>
            `<section class="task" data-task="${t.id}"><h3>${modes[t.mode]} · ${{ queued: "排队", running: "生成中", failed: "失败", done: "已完成", cancelled: "已取消" }[t.status]}</h3><p>${esc(title(t.params))}</p><div class="live">${["queued", "running"].includes(t.status) ? status(t) : esc(t.error || sec(t.elapsed))}</div><div class="wrap">${t.status === "queued" ? btn("reschedule", "改时间") : ""}${["queued", "running"].includes(t.status) ? btn("cancel", "取消任务") : btn("reuse", "复用参数")}${t.status === "done" && historyRows.some((x) => x.id === t.id) ? btn("viewTask", "查看") : ""}</div></section>`,
        )
        .join("");
  if(drawer==="prefs")html+='<h3>关于 Tela H3</h3><p>原作者 · 小海（woxiaohai1994）</p><a href="https://github.com/woxiaohai1994/tela-h3" target="_blank" rel="noopener noreferrer">项目主页与使用许可 ↗</a>';
  $("#drawerBody").innerHTML = html;
  reveal($("#drawerBody"), 4);
}
function reuse(t) {
  const p = t.params;
  if (p.mode === "continuation") return openContinuation(t, p);
  if (ids(p).some((id) => !asset(id)))
    throw Error("原素材已缺失，无法完整复用。可复制提示词后重新选图。");
  frameMode = p.mode === "fl2va";
  refs = [...(p.refs || [])];
  first = p.first_frame;
  last = p.last_frame;
  setSize(...p.size);
  cfg.frames = p.frames;
  cfg.audio = p.audio;
  if(p.family)cfg.family[modelKey()]=p.family;
  cfg.fidelity = p.fidelity;
  cfg.speed[p.mode] = p.lora || "none";
  cfg.seed = p.seed < 0 ? "" : p.seed;
  cfg.batch = 1;
  schedule = "now";
  prompt.value = displayPrompt(p);
  closeViewer();
  closeDrawer();
  popup();
  controls();
  restoreRange();
}
async function submit() {
  if (!presets?.installed) throw Error("未能读取模型状态，请刷新页面或重启工作台");
  if (!activeFamily() || presets.installed.missing.length) throw Error("当前模式缺少模型或公共组件，请检查安装");
  chipify();
  if (sizePending) throw Error("正在读取参考画幅");
  if (uploading) throw Error("素材正在上传，请稍候");
  if (busy) return;
  const p = params();
  p.studio_prompt = true;
  p.bindings = bindingsFor(p.prompt);
  if (p.prompt.includes("【素材已缺失】") || p.prompt.includes("【缺失参考"))
    throw Error("请重新选择缺失的参考素材");
  if (frameMode && p.prompt.match(tagPattern))
    throw Error("首尾帧模式请直接描述画面，或切回全能参考使用引用");
  if (!p.prompt) throw Error("请先填写提示词");
  if (frameMode && !first && !last) throw Error("请至少选择一张首帧或尾帧");
  if (!Number.isInteger(p.seed) || p.seed < -1 || p.seed > 2147483647)
    throw Error("种子请输入 0 至 2147483647 的整数，或留空");
  if (!Number.isInteger(cfg.batch) || cfg.batch < 1 || cfg.batch > 20)
    throw Error("批量数量为 1 至 20");
  Object.assign(p, planPayload(schedule, when, idleMinutes, releaseVram));
  if (presets.installed.legacy) delete p.family;
  if (p.mode === "t2v" && /@(?:图|视频|音频)\d+/.test(p.prompt))
    throw Error("提示词含素材标签，请先选择参考素材");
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
const continuationForm = $("#continuationForm");
let continuationInfo;
const frameVideos = all("#framePair video");
const timeline = continuationForm.elements.timeline;
let stripVideo, previewRequest, stripObserver;

function releasePreviews() {
  stripObserver?.disconnect();
  stripObserver = null;
  cancelAnimationFrame(previewRequest);
  for (const video of [...frameVideos, stripVideo].filter(Boolean)) {
    video.onloadedmetadata = video.onseeked = video.onerror = null;
    video.removeAttribute("src");
    video.load();
  }
  stripVideo = null;
}
continuationDialog.addEventListener("close", releasePreviews);

// Seek inside each frame, away from timestamp rounding at the frame boundary.
function frameTime(index) {
  return (index + 0.5) / continuationInfo.fps;
}
function loadPreviews(source) {
  releasePreviews();
  $("#frameError").hidden = true;
  const url = "/files/output/" + encodeURIComponent(source);
  for (const video of frameVideos) {
    video.onerror = () => ($("#frameError").hidden = false);
    video.onloadedmetadata = () => (video.currentTime = frameTime(+video.dataset.frame));
    video.src = url;
  }
  // One independent decoder fills the overview without moving either preview.
  const canvas = $("#frameTrack canvas"), ctx = canvas.getContext("2d");
  const video = stripVideo = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  const count = Math.min(continuationInfo.frames, Math.max(1, Math.round(editTrack.clientWidth / 80)));
  // Cache small samples once. Zoom changes the number of tiles, never their aspect ratio.
  const samples = [];
  function paintStrip() {
    canvas.width = Math.max(1, canvas.clientWidth * 2);
    canvas.height = Math.max(1, canvas.clientHeight * 2);
    const tiles = Math.min(count, Math.max(1, Math.round(canvas.clientWidth / 80)));
    const width = canvas.width / tiles;
    for (let j = 0; j < tiles; j++) {
      const sample = samples[Math.round(j * (count - 1) / Math.max(1, tiles - 1))];
      if (!sample) continue;
      const scale = Math.max(width / sample.width, canvas.height / sample.height);
      const w = width / scale, h = canvas.height / scale;
      ctx.drawImage(sample, (sample.width - w) / 2, (sample.height - h) / 2,
        w, h, j * width, 0, width, canvas.height);
    }
  }
  stripObserver = new ResizeObserver(paintStrip);
  stripObserver.observe(canvas);
  let i = 0;
  function seekSample() {
    const index = Math.round(i * (continuationInfo.frames - 1) / Math.max(1, count - 1));
    video.currentTime = frameTime(index);
  }
  video.onloadedmetadata = seekSample;
  video.onseeked = () => {
    const sample = document.createElement("canvas");
    const scale = 200 / Math.min(video.videoWidth, video.videoHeight);
    sample.width = Math.round(video.videoWidth * scale);
    sample.height = Math.round(video.videoHeight * scale);
    sample.getContext("2d").drawImage(video, 0, 0, sample.width, sample.height);
    samples.push(sample);
    paintStrip();
    if (++i < count) seekSample();
    else {
      video.removeAttribute("src");
      video.load();
    }
  };
  video.src = url;
}

const track = $("#frameTrack");
const handles = $("#cutHandles");
// Cuts are shared frame boundaries. Only the selected interval is rendered.
function clipAt(cuts,frame) {
  return Math.max(0,cuts.findIndex(n=>n>frame)-1);
}
function hasEdit(clip) { return !!clip.text?.trim() || clip.refs.length>0 }
function activateClip(info) {
  const text=info.clips[info.selected].text||"";
  if(info.direction==="replace" && editStory.value!==text) editStory.value=text;
}
function rememberCuts(info) {
  info.undo.push({clips:[...info.clips],cuts:[...info.cuts],selected:info.selected,cursor:info.cursor});
  if(info.undo.length>100) info.undo.shift();
}
function scrubClip(frame) {
  const info=continuationInfo;
  info.cursor=Math.max(0,Math.min(info.frames-1,Math.round(frame)));
  info.selected=clipAt(info.cuts,info.cursor);
  activateClip(info);
  updateContinuation();
}
function splitClip() {
  stopFramePlayback();
  const info=continuationInfo, at=info.cursor;
  if(!at) return;
  rememberCuts(info);
  const i=info.cuts.indexOf(at);
  if(i>0){
    const left=info.clips[i-1],right=info.clips[i];
    info.clips.splice(i-1,2,hasEdit(right)?right:left);
    info.cuts.splice(i,1);
  } else {
    const j=clipAt(info.cuts,at);
    info.clips.splice(j+1,0,structuredClone(info.clips[j]));
    info.cuts.splice(j+1,0,at);
  }
  scrubClip(at);
}
$("#splitClip").onclick=splitClip;
$("#undoCut").onclick=()=>{
  stopFramePlayback();
  const info=continuationInfo;
  if(info.undo.length) Object.assign(info,info.undo.pop());
  activateClip(info);
  updateContinuation();
};
function paintCuts({split,resume,frames}) {
  const info=continuationInfo, cuts=info.cuts;
  track.style.setProperty("--cut-a",100*split/frames+"%");
  track.style.setProperty("--cut-b",100*resume/frames+"%");
  track.classList.toggle("narrowClip",(resume-split)*track.clientWidth/frames<38);
  const edited=$("#editedMarks"), visible=[];
  info.clips.forEach((clip,i)=>{
    if(i!==info.selected && hasEdit(clip)) visible.push([cuts[i],cuts[i+1]]);
  });
  const signature=frames+"/"+JSON.stringify(visible);
  if(edited.dataset.key!==signature){
    edited.dataset.key=signature;
    edited.innerHTML=visible.map(([a,b])=>'<span title="已编辑 · '+continuationSeconds(a)+'–'+continuationSeconds(b)+' 秒" style="left:'+100*a/frames+'%;width:'+100*(b-a)/frames+'%"><b>✓ 已编辑</b></span>').join("");
  }
  const marks=$("#clipCuts"), key=frames+"/"+cuts.join(",");
  if(marks.dataset.key!==key){
    marks.dataset.key=key;
    marks.innerHTML=cuts.slice(1,-1).map(n=>'<i style="left:'+100*n/frames+'%"></i>').join("");
  }
  for(const side of ["left","right"]){
    const grip=handles.querySelector('[data-side='+side+']'), range=grip.querySelector("input");
    const left=side==="left",pos=left?split:resume;
    grip.style.left=100*pos/frames+"%";
    range.min=left?(cuts[info.selected-1]??0):split+1;
    range.max=left?resume-1:(cuts[info.selected+2]??frames);
    range.value=pos;
    range.setAttribute("aria-valuetext",continuationSeconds(pos)+" 秒");
    grip.title=left?"拖动调整起点":"拖动调整终点";
  }
  $("#undoCut").disabled=!info.undo.length;
  $("#splitClip").disabled=!info.cursor && !playback;
  $("#splitClip").title=info.cursor && cuts.includes(info.cursor)?"移除此切点，合并左右两段":"在播放头处分割，也可双击时间轴";
  $("#splitClip span").textContent=info.cursor && cuts.includes(info.cursor)?"合并":"分割";
  $("#frameCursor").style.left=100*info.cursor/frames+"%";
  $("#frameBack").disabled=!info.cursor;
  $("#frameNext").disabled=info.cursor>=frames-1;
  $("#frameBack").title="前一帧";
  $("#frameNext").title="后一帧";
  $("#framePosition").textContent=continuationSeconds(info.cursor)+" 秒 · 选中 "+continuationSeconds(split)+"–"+continuationSeconds(resume)+" 秒";
}
function resizeClip(base,side,frame) {
  const info=continuationInfo, cuts=[...base.cuts], i=base.selected;
  let a=cuts[i], b=cuts[i+1];
  if(side==="left") a=Math.max(cuts[i-1]??0,Math.min(b-1,frame));
  else b=Math.min(cuts[i+2]??info.frames,Math.max(a+1,frame));
  cuts.splice(i,2,a,b);
  info.cuts=[...new Set([0,...cuts,info.frames])];
  info.clips=info.cuts.slice(0,-1).map((lo,j)=>{
    if(lo===a) return base.clips[i];
    const old=base.clips[clipAt(base.cuts,lo<a?lo:info.cuts[j+1]-1)];
    return old===base.clips[i]?structuredClone(info.options.replace):old;
  });
  info.selected=info.cuts.indexOf(a);
  activateClip(info);
  info.cursor=side==="left"?a:b-1;
  updateContinuation();
}
for(const range of handles.querySelectorAll("input")){
  range.oninput=()=>{
    stopFramePlayback();
    rememberCuts(continuationInfo);
    resizeClip(continuationInfo.undo.at(-1),range.parentElement.dataset.side,+range.value);
  };
}
let cutDrag=null;
function boundaryAt(e) {
  const rect=track.getBoundingClientRect();
  return (e.clientX-rect.left)*continuationInfo.frames/rect.width;
}
handles.onpointerdown=e=>{
  if(!e.isPrimary || e.button!==0) return;
  e.preventDefault();
  stopFramePlayback();
  const info=continuationInfo,side=e.target.closest("[data-side]")?.dataset.side;
  const at=boundaryAt(e);
  cutDrag={id:e.pointerId,side,origin:at,pos:info.cuts[info.selected+Number(side==="right")]};
  handles.setPointerCapture(e.pointerId);
  if(!side){
    const snap=info.cuts.slice(1,-1).find(n=>Math.abs(n-at)*track.clientWidth/info.frames<4);
    scrubClip(snap??Math.floor(at));
  }
};
handles.onpointermove=e=>{
  const drag=cutDrag;
  if(!drag || drag.id!==e.pointerId) return;
  const at=boundaryAt(e);
  if(!drag.side) return scrubClip(Math.floor(at));
  const frame=drag.pos+Math.round(at-drag.origin);
  if(!drag.base){
    if(frame===drag.pos) return;
    rememberCuts(continuationInfo);
    drag.base=continuationInfo.undo.at(-1);
  }
  resizeClip(drag.base,drag.side,frame);
};
handles.onlostpointercapture=()=>{cutDrag=null};
handles.ondblclick=e=>{
  if(!e.target.closest("[data-side]")) splitClip();
};

const edgeCount = $("#edgeCount");
const editTrack = $("#editTrack"), lengthGrip = $("#lengthGrip");
// Reserve some room to pull outward. As the clip grows, zoom out and
// progressively consume this space, reaching the far edge at the last stop.
const runway = 0.15;
function drawScale(frames) {
  const scale = $(".frameScale");
  if (scale.dataset.frames === String(frames)) return;
  scale.dataset.frames = frames;
  scale.innerHTML = Array.from({length:7}, (_,i) =>
    `<span>${Number((i * frames / continuationInfo.fps / 6).toFixed(2))}s</span>`).join("");
}
function showEdgePlan({direction, frames, removed, added, total, maxOverlap, renderFrames}) {
  const stops = continuationInfo.render_stops, max = stops.at(-1);
  // Hold the scale while moving the segment or trimming its source end.
  const spans = continuationInfo.spans;
  const span = spans[direction] = Math.max(total, spans[direction] ?? total + runway * (max - renderFrames));
  editTrack.classList.toggle("prepend", direction === "before");
  editTrack.style.setProperty("--film", 100 * total / span + "%");
  editTrack.style.setProperty("--source", 100 * frames / total + "%");
  editTrack.style.setProperty("--generated", 100 * added / total + "%");
  editTrack.classList.toggle("closeGrips", editTrack.clientWidth * added / span < 42);
  lengthGrip.setAttribute("aria-valuemin", stops.find(n => n >= removed + 1 + (renderFrames-added)));
  lengthGrip.setAttribute("aria-valuemax", max);
  lengthGrip.setAttribute("aria-valuenow", renderFrames);
  lengthGrip.setAttribute("aria-valuetext", continuationDurationLabel(renderFrames));
  const seconds = n => continuationSeconds(n) + " 秒";
  $("#extension span").textContent = "新增空白 · " + seconds(added - removed);
  $("#edgeEquation").innerHTML = `重叠 ${seconds(removed)} ＋ 新增 ${seconds(added - removed)} ＝ 实际接入 ${seconds(added)}<small>生成 ${seconds(renderFrames)}${renderFrames>added ? "，去掉 1 帧重复画面" : ""}</small>`;
  $("#edgePlan").classList.toggle("prepend", direction === "before");
  edgeCount.max = maxOverlap;
  edgeCount.value = removed;
  const lengths = [frames - removed, removed, added - removed];
  const labels = ["保留", "替换", "新增"];
  lengths.forEach((n, i) => {
    const label = $(".edgeLegend").children[i];
    label.textContent = labels[i] + " " + continuationSeconds(n) + " 秒";
    label.title = n + " 帧";
  });
  $("#frameSelection span").textContent = "将替换 · " + removed + " 帧";
}
function updateFrames(settings) {
  const { direction, middle, frames, split, resume, removed, maxOverlap } = settings;
  const before = direction === "before";
  const edge = !middle;
  const replacing = direction === "replace";
  const first = replacing ? continuationInfo.cursor : middle ? split-1 : before ? removed : frames-1-removed;
  const last = middle ? Math.min(frames-1,resume) : first;
  const cursor = middle ? split : first;
  track.classList.toggle("edge",edge);
  previewSound.hidden = false;
  editTrack.classList.toggle("edges",edge);
  lengthGrip.hidden = $("#extension").hidden = $("#generatedSpan").hidden = !edge;
  drawScale(edge ? settings.total : frames);
  $("#edgePlan").hidden = edgeCount.disabled = !edge;
  if (edge) showEdgePlan(settings);
  track.classList.toggle("clipEdit",replacing);
  $("#clipTools").hidden=!replacing;
  timeline.hidden=replacing;
  $("#frameCursor").hidden=false;
  handles.hidden = !replacing;
  $("#cutSummary").hidden = !middle || replacing;
  if (replacing) {
    paintCuts(settings);
  } else {
    delete $("#framePair").dataset.active;
    $("#cutSummary").classList.remove("replacing");
    $("#cutDescription").textContent = middle ?
      `在第 ${split} 帧和第 ${split + 1} 帧之间插入新片段，保留原片全部画面。` : "";
    timeline.min = middle ? 1 : before ? 0 : frames - 1 - maxOverlap;
    timeline.max = !middle && before ? maxOverlap : frames - 1;
    timeline.value = cursor;
    timeline.disabled = frames < 2;
    timeline.setAttribute("aria-label", middle ? "插入位置" : "拖动调整重叠范围");
    $("#frameBack").disabled = cursor <= +timeline.min;
    $("#frameNext").disabled = cursor >= +timeline.max;
    $("#frameBack").title = "前一帧";
    $("#frameNext").title = "后一帧";
    const position = middle ? `插入点 · ${continuationSeconds(split)} 秒` :
      `拖中间平移 · 白色端调重叠 · 紫色端调新增`;
    $("#framePosition").textContent = position;
    timeline.setAttribute("aria-valuetext", middle ? position : "重叠 " + removed + " 帧");
    $("#frameCursor").style.left = 100 * (middle || before ? cursor : cursor + 1) / frames + "%";
  }
  const selection = $("#frameSelection");
  selection.hidden = !removed;
  selection.style.left = 100 * (middle ? split : before ? 0 : frames - removed) / frames + "%";
  selection.style.width = 100 * removed / frames + "%";
  frameVideos.forEach((video, i) => {
    const index = i ? last : first;
    video.parentElement.hidden = i===1 && (!middle || replacing);
    const caption = video.nextElementSibling;
    caption.hidden=replacing;
    caption.querySelector("span").textContent = middle ? (i ? "后一帧" : "前一帧") + " · 第 " + (index + 1) + " 帧" :
      (before ? "补拍结束帧" : "续拍起始帧") + " · 第 " + (index + 1) + " 帧";
    video.dataset.frame = index;
  });
  cancelAnimationFrame(previewRequest);
  previewRequest = requestAnimationFrame(() => {
    for (const video of frameVideos) {
      const time = frameTime(+video.dataset.frame);
      if (video.readyState && Math.abs(video.currentTime - time) > 0.0001)
        video.currentTime = time;
    }
  });
}
function moveFrame(delta) {
  if (!handles.hidden) {
    stopFramePlayback();
    scrubClip(continuationInfo.cursor+delta);
    return;
  }
  timeline.value = +timeline.value + delta;
  timeline.dispatchEvent(new Event("input", { bubbles: true }));
}
$("#frameBack").onclick = () => moveFrame(-1);
$("#frameNext").onclick = () => moveFrame(1);

const continuationSeconds = frames => String(Number((frames / continuationInfo.fps).toFixed(3)));
const extendPanel = $("#extendPanel");
const extendTrigger = name => continuationForm.querySelector(`[data-panel="${name}"]`);
for (const trigger of continuationForm.querySelectorAll("[data-panel]"))
  trigger.popoverTargetElement = extendPanel;
let playback = 0;
function continuationSettings() {
  const info = continuationInfo;
  const { direction, frames, config, installed } = info;
  const replacing = direction === "replace";
  const middle = replacing || direction === "middle";
  const opt = replacing ? info.clips[info.selected] : info.options[direction], hard = opt.engine==="fl2va";
  const model = modelControls(opt.engine, config, installed);
  const edge = !middle;
  const split = replacing ? info.cuts[info.selected] : middle ? info.insertAt : null;
  const resume = replacing ? info.cuts[info.selected+1] : split;
  const anchors = hard ? (edge ? 1 : middle ? Number(split>0)+Number(resume<frames) : 0) : 0;
  const native = opt.native ?? info.lengths[direction];
  const maxOverlap = Math.min(frames-1,native-anchors-1);
  const overlap = edge ? Math.min(info.overlaps[direction],maxOverlap) : 0;
  const start = direction==="before" ? 0 : middle ? split : frames-overlap;
  const end = middle ? resume : direction==="before" ? overlap : frames;
  const removed = end-start;
  const whole=replacing && start===0 && end===frames;
  const renderFrames = opt.keep ? info.render_stops.find(n=>n>=removed+anchors) || 0 : native;
  const added = opt.keep ? removed : renderFrames-anchors;
  return {direction,middle,whole,edge,start,end,opt,hard,frames,overlap,maxOverlap,split,resume,removed,added,
    total:frames-removed+added,renderFrames,anchors,model};
}

function stopFramePlayback() {
  cancelAnimationFrame(playback);
  playback = 0;
  if (track.classList.contains("previewing")) {
    track.classList.remove("previewing");
    const video = frameVideos[0];
    video.pause();
    video.onended = null;
    if(continuationInfo.direction==="replace"){
      const {start,end}=continuationSettings();
      if(continuationDialog.open) scrubClip(Math.max(start,Math.min(end-1,Math.floor(video.currentTime*continuationInfo.fps))));
    } else if (video.readyState) video.currentTime = frameTime(+video.dataset.frame);
    video.nextElementSibling.hidden = continuationInfo.direction==="replace";
    frameVideos[1].parentElement.hidden=continuationInfo.direction!=="middle";
  }
  const button = $("#framePlay");
  button.innerHTML = icon("play");
  button.title = "播放原片";
  button.setAttribute("aria-label", button.title);
}
function seekFrame(value) {
  timeline.value = value;
  const info = continuationInfo, cursor = Number(timeline.value);
  if (info.direction === "middle") info.insertAt = cursor;
  else info.overlaps[info.direction] = info.direction === "before" ? cursor : info.frames - 1 - cursor;
  updateContinuation();
}
function setOverlap(n) {
  stopFramePlayback();
  seekFrame(continuationInfo.direction === "before" ? n : continuationInfo.frames - 1 - n);
}
edgeCount.oninput = () => {
  if (edgeCount.value !== "" && edgeCount.validity.valid) setOverlap(+edgeCount.value);
};
edgeCount.onblur = () => setOverlap(Math.round(+edgeCount.value || 0));
edgeCount.onkeydown = e => {
  if (e.key === "Enter") { e.preventDefault(); edgeCount.blur(); }
};
// Measure from the retained end, mirroring the same geometry for head edits.
function edgeFraction(e) {
  const box = editTrack.getBoundingClientRect();
  const x = (e.clientX - box.left) / box.width;
  return continuationInfo.direction === "before" ? 1 - x : x;
}
let edgeDrag = null;
const seamGrip = $("#frameCursor"), blank = $("#extension");
seamGrip.title = "按生成档位调整重叠，固定新增时长。拖动中间可逐帧平移";
function nearestStop(target, min, max = Infinity) {
  return continuationInfo.render_stops.filter(n => n >= min && n <= max)
    .reduce((best, n) => Math.abs(n - target) < Math.abs(best - target) ? n : best);
}
function dragLength(target, span) {
  const info = continuationInfo, dir = info.direction;
  const next = nearestStop(target, info.overlaps[dir] + 1 + continuationSettings().anchors);
  if (next === info.lengths[dir]) return;
  info.lengths[dir] = next;
  info.spans[dir] = span?.(next);
  updateContinuation();
}
function beginEdgeDrag(e, kind) {
  if (!track.classList.contains("edge") || !e.isPrimary || e.button !== 0 || edgeDrag) return;
  e.preventDefault();
  stopFramePlayback();
  const info = continuationInfo;
  const {direction, frames, removed, renderFrames, total} = continuationSettings();
  const span = info.spans[direction], max = info.render_stops.at(-1);
  // Only the outer grip zooms continuously. Invert that zoom during dragging
  // so the end follows the pointer, even after a previous move or trim.
  const zoom = max === renderFrames ? 1 - runway :
    Math.max(0, Math.min(.95, 1 - (span - total) / (max - renderFrames)));
  edgeDrag = {id:e.pointerId, kind, origin:edgeFraction(e), span, zoom, frames,
    removed, renderFrames, total, direction};
  (kind === "outer" ? lengthGrip : timeline).focus({preventScroll:true});
  editTrack.classList.toggle("moving", kind === "move");
  editTrack.setPointerCapture(e.pointerId);
}
seamGrip.onpointerdown = e => beginEdgeDrag(e, "inner");
lengthGrip.onpointerdown = e => beginEdgeDrag(e, "outer");
blank.onpointerdown = $("#frameSelection").onpointerdown = e => beginEdgeDrag(e, "move");
timeline.onpointerdown = e => {
  if (!track.classList.contains("edge") || !e.isPrimary || e.button !== 0) return;
  const info = continuationInfo;
  const boundary = Math.round(edgeFraction(e) * info.spans[info.direction]);
  // The hatched replacement and the blank extension belong to one segment.
  if (boundary >= info.frames - info.overlaps[info.direction]) return beginEdgeDrag(e, "move");
  e.preventDefault();
  setOverlap(info.frames - boundary);
  beginEdgeDrag(e, "move");
};
editTrack.onlostpointercapture = e => {
  if (edgeDrag?.id !== e.pointerId) return;
  edgeDrag = null;
  editTrack.classList.remove("moving");
};
editTrack.onpointermove = e => {
  if (edgeDrag?.id !== e.pointerId) return;
  const {kind, origin, span, zoom, frames, removed, renderFrames, total, direction} = edgeDrag;
  const info = continuationInfo;
  if (direction !== info.direction) return;
  const delta = edgeFraction(e) - origin;
  const shift = Math.round(delta * span);
  if (kind === "move") {
    // Translate both boundaries by the same number of frames.
    const overlap = Math.max(0, Math.min(frames - 1, renderFrames - 1 - continuationSettings().anchors, removed - shift));
    const remaining = info.render_stops.at(-1) - renderFrames;
    info.spans[direction] = Math.max(span, total + removed - overlap + .05 * remaining);
    if (overlap !== info.overlaps[direction]) setOverlap(overlap);
  } else if (kind === "inner") {
    // The far end stays fixed. Every extra overlap frame lengthens the render.
    const base = renderFrames - removed;
    const next = nearestStop(renderFrames - shift, base, base + frames - 1);
    if (next === info.lengths[direction]) return;
    info.overlaps[direction] = next - base;
    info.lengths[direction] = next;
    updateContinuation();
  } else {
    // A trim at maximum zoom can leave the outer grip flush with the edge.
    // Continue scaling when the captured pointer travels beyond the track.
    const position = Math.max(0, total / span + delta);
    const x = Math.min(1, position);
    const change = (x * span - total) / (1 - x * zoom) + (position - x) * span;
    dragLength(renderFrames + change, next => span + zoom * (next - renderFrames));
  }
};
window.addEventListener("resize", () => {
  if (continuationDialog.open && editTrack.classList.contains("edges"))
    showEdgePlan(continuationSettings());
});
lengthGrip.onkeydown = e => {
  const info = continuationInfo, stops = info.render_stops;
  const i = stops.indexOf(info.lengths[info.direction]);
  const sign = info.direction === "before" ? -1 : 1;
  const index = {Home:0, End:stops.length - 1, ArrowLeft:i - sign, ArrowRight:i + sign,
    ArrowUp:i + 1, ArrowDown:i - 1}[e.key];
  if (index === undefined) return;
  e.preventDefault();
  e.stopPropagation();
  stopFramePlayback();
  dragLength(stops[Math.max(0, Math.min(stops.length - 1, index))]);
};
$("#framePlay").onclick = () => {
  if (playback) return stopFramePlayback();
  const {middle, frames, direction,start,end} = continuationSettings();
  const button = $("#framePlay");
  button.innerHTML = icon("pause");
  button.title = middle ? "暂停" : "停止预览并返回衔接帧";
  button.setAttribute("aria-label", button.title);
  // Preview the original independently of the chosen splice boundary.
  {
    const video = frameVideos[0];
    cancelAnimationFrame(previewRequest);
    track.classList.add("previewing");
    video.nextElementSibling.hidden = true;
    video.currentTime = direction==="replace" ? frameTime(continuationInfo.cursor<end-1?continuationInfo.cursor:start) : 0;
    if(direction==="replace") $("#splitClip").disabled=false;
    if(middle) frameVideos[1].parentElement.hidden=true;
    video.onended = stopFramePlayback;
    const follow = () => {
      if(direction==="replace" && video.currentTime*continuationInfo.fps>=end) return stopFramePlayback();
      track.style.setProperty("--playhead", 100 * video.currentTime * continuationInfo.fps / frames + "%");
      playback = requestAnimationFrame(follow);
    };
    follow();
    video.play().catch(() => { if (video.paused && video.onended) stopFramePlayback(); });
    return;
  }
};

function lengthChange(delta) {
  if (!delta) return "时长不变";
  return (delta > 0 ? "延长 " : "缩短 ") + continuationSeconds(Math.abs(delta)) + " 秒";
}
function continuationDurationLabel(frames) {
  return `${frames} 帧 · ${continuationSeconds(frames)} 秒`;
}
function durationBreakdown({anchors, added, removed, total, renderFrames}) {
  if(!renderFrames) return "请拖短选段或在播放头处分割。";
  const excess = renderFrames-added-anchors;
  const trim = (anchors ? `去除 ${anchors} 个重复衔接帧，` : "") + (excess>0 ? `裁去末尾 ${excess} 帧，` : "");
  const replaced = removed ? `替换原片 ${removed} 帧，` : "";
  return `${trim}实际接入 ${continuationDurationLabel(added)}。${replaced}成片 ${continuationSeconds(total)} 秒（${lengthChange(added - removed)}）。全程原速。`;
}
function updateContinuation() {
  const info = continuationInfo;
  const settings = continuationSettings();
  const {direction, renderFrames, model} = settings;
  updateFrames(settings);
  for (const b of all("#continuation [data-direction]"))
    b.setAttribute("aria-pressed", String(b.dataset.direction === direction));
  $("#continuationPrompt").placeholder = {
    after: "描述接下来发生的画面和动作，留空自动衔接…",
    before: "描述原片开始前发生的画面，留空自动衔接…",
    replace: "描述选中片段要修改的内容，输入 @ 引用素材…",
    middle: "描述两帧之间的画面和动作，留空自动衔接…",
  }[direction];
  const submit = continuationForm.querySelector('[type=submit]');
  submit.textContent = {whole:"生成编辑 ↑",after:"生成续拍 ↑", before:"生成补拍 ↑", replace:"编辑选段 ↑", middle:"生成插入段 ↑"}[direction];
  const engine = settings.opt.engine.toUpperCase();
  paintEdit(settings);
  const issue = info.installed.missing.length ? "缺少公共组件，请检查安装" :
    !model.family ? `编辑需要 ${engine}，请先安装兼容模型` :
    !settings.hard && settings.removed>info.max_render_frames ? "选段过长，请拖短边界或在播放头处分割" :
    !renderFrames ? "选区超过等长生成上限，请缩短选区或选择自定义时长" : info.busy ? "正在上传参考素材…" : "";
  submit.disabled = !!issue || info.submitting;
  const error = $("#continuationError");
  error.textContent = issue;
  error.hidden = !issue;
  const label = model.family ? precisionLabel(model.family, model.fidelity) + " · " + speeds[model.speed] : "缺少模型";
  renderGenerationControls($("#extendSize"), extendTrigger("duration"), extendTrigger("quality"), {
    size: "智能 · 跟随原片", locked: true, duration: settings.opt.keep ? "保持时长 · "+continuationSeconds(settings.removed)+" 秒" : "生成 " + continuationSeconds(renderFrames) + " 秒",
    model: label, title: engine + " · " + label,
  });
  updateLengthSummary(settings);
}
function updateLengthSummary(settings) {
  const {renderFrames, total, added, removed} = settings;
  extendTrigger("duration").title = continuationDurationLabel(renderFrames) + " · " + durationBreakdown(settings);
  $("#continuationRange").textContent = `成片 ${continuationSeconds(total)} 秒 · ${lengthChange(added - removed)}`;
}

function positionExtendPanel() {
  if (!extendPanel.matches(":popover-open")) return;
  const trigger = extendTrigger(extendPanel.dataset.panel).getBoundingClientRect();
  const margin = 10;
  const above = trigger.top - margin, below = innerHeight - trigger.bottom - margin;
  const up = above >= below;
  extendPanel.style.maxHeight = Math.max(100, (up ? above : below) - margin) + "px";
  extendPanel.style.left = Math.max(margin, Math.min(trigger.left,
    innerWidth - extendPanel.offsetWidth - margin)) + "px";
  extendPanel.style.top = (up ? trigger.top - margin - extendPanel.offsetHeight : trigger.bottom + margin) + "px";
}
window.addEventListener("resize", positionExtendPanel);
continuationDialog.addEventListener("scroll", positionExtendPanel);
extendPanel.addEventListener("toggle", () => {
  if (!extendPanel.matches(":popover-open")) extendPanel.replaceChildren();
  for (const b of all("#continuation [data-panel]"))
    b.setAttribute("aria-expanded", String(extendPanel.matches(":popover-open") && b.dataset.panel === extendPanel.dataset.panel));
});
function openExtendPanel(name) {
  stopFramePlayback();
  const settings = continuationSettings();
  const {model, renderFrames} = settings;
  const info = continuationInfo;
  const titles = {assets:"参考素材",quality:"推理质量", duration:"原生生成时长", settings:"生成设置"};
  let body;
  if (name === "quality") body = qualityPanel(model);
  else if (name === "duration") {
    const choices = info.render_stops;
    const ticks = [5, 73, 124, 243, 362, choices.at(-1)].filter(n => choices.includes(n));
    body = (!settings.hard && (settings.whole || settings.direction==="replace") ? '<label><input type="checkbox" id="keepLength" '+(settings.opt.keep?'checked':'')+'> 保持选区原时长 · 拖动下方滑块可自定义</label>' : '') + durationControl("extendDuration", titles.duration, 0, choices.length - 1,
      renderFrames ? choices.indexOf(renderFrames) : choices.length-1, renderFrames ? continuationDurationLabel(renderFrames) : "超出等长上限", ticks, secondsLabel) +
      `<small id="durationBreakdown" aria-live="polite">${durationBreakdown(settings)}</small>`;
  } else {
    body = `<label>随机种子<input id="extendSeed" type="number" min="0" max="2147483647" step="1" placeholder="留空随机" value="${esc(info.seed)}"></label>
      <small>画幅跟随原片 · ${info.width} × ${info.height}</small>
      <small>声音 · ${$("#editSound [aria-pressed=true]").textContent}</small>`;
  }
  extendPanel.dataset.panel = name;
  extendPanel.innerHTML = `<div class="bar"><h2>${titles[name]}</h2><span class="grow"></span><button type="button" data-dismiss aria-label="收起">${icon("x")}</button></div>` + body;
  if (name === "quality") syncQualityChoices(extendPanel, model);
  if (name === "duration") paintRange($("#extendDuration"));
  if (!extendPanel.matches(":popover-open")) extendPanel.showPopover({source: extendTrigger(name)});
  extendPanel.scrollTop = 0;
  positionExtendPanel();
}
function selectRenderStop(index) {
  const info = continuationInfo, choices = info.render_stops;
  const i = Math.max(0, Math.min(choices.length - 1, index));
  const opt=continuationSettings().opt;
  opt.keep=false;
  if ($("#keepLength")) $("#keepLength").checked=false;
  if(info.direction==="replace") opt.native=choices[i];
  else info.lengths[info.direction] = choices[i];
  delete info.spans[info.direction];
  const slider = $("#extendDuration"), text = continuationDurationLabel(choices[i]);
  slider.value = i;
  slider.setAttribute("aria-valuetext", text);
  extendPanel.querySelector("output").textContent = text;
  const settings = continuationSettings();
  const clamped = settings.edge && info.overlaps[info.direction] !== settings.overlap;
  if (clamped) info.overlaps[info.direction] = settings.overlap;
  $("#durationBreakdown").textContent = (clamped ? "重叠已缩至 " + settings.overlap + " 帧，至少保留一帧新增画面。" : "") + durationBreakdown(settings);
  paintRange(slider);
  updateContinuation();
}
const editLabels={whole:"整段编辑",before:"片头补拍",middle:"中间插入",replace:"局部编辑",after:"片尾续拍"};
const editStory=$("#continuationPrompt");
function editTag(opt,id) {
  return Object.keys(opt.bindings).find(t=>opt.bindings[t]===id) || asset(id)?.tag || "素材缺失";
}
function addReference(opt,id) {
  if (opt.refs.includes(id)) return;
  const a=asset(id);
  let tag=a.tag;
  while (opt.bindings[tag] && opt.bindings[tag]!==id)
    tag=tag.replace(/\d+$/,n=>String(Number(n)+1));
  opt.bindings[tag]=id;
  opt.refs.push(id);
}
function paintEdit(s) {
  const {opt,hard,start,end,frames,whole,added,removed}=s;
  for(const [id,value] of Object.entries({editEngine:opt.engine,editSound:opt.sound,extendSide:opt.side})){
    for(const b of all("#"+id+" [data-option]")) b.setAttribute("aria-pressed",String(b.dataset.option===value));
  }
  const automatic=whole?opt.wholeAnchor:opt.auto;
  $("#autoAnchor").checked=automatic;
  $("#anchorOption").hidden=hard;
  $("#extendSide").hidden=!whole || hard || added<=removed;
  const guides=[];
  if (hard || automatic) {
    if ((!hard && !s.edge) || start>0 || whole) guides.push(["首帧",Math.max(0,start-1)]);
    if ((!hard && !s.edge) || end<frames || whole) guides.push(["尾帧",Math.min(frames-1,end)]);
  }
  if(!hard && automatic && s.edge){
    if(s.direction==="before"){
      if(end) guides.unshift(["原片参考",0]);
      else guides.push(["运动参考",Math.min(1,frames-1)]);
    } else if(start<frames) guides.push(["原片参考",frames-1]);
    else guides.unshift(["运动参考",Math.max(0,frames-2)]);
  }
  const auto=$("#autoRefs");
  while(auto.children.length>guides.length) auto.lastChild.remove();
  guides.forEach(([label,index],i)=>{
    let tile=auto.children[i];
    if (!tile) {
      tile=document.createElement("span");
      tile.innerHTML='<video muted playsinline preload="auto"></video>';
      auto.append(tile);
    }
    const v=tile.firstChild, url="/files/output/"+encodeURIComponent(continuationInfo.source);
    if (v.getAttribute("src")!==url) v.src=url;
    if (+v.dataset.index!==index || !v.readyState) {
      v.dataset.index=index;
      v.onloadedmetadata=()=>{v.currentTime=frameTime(+v.dataset.index)};
      if(v.readyState) v.onloadedmetadata();
    }
    tile.title=label+" · 第 "+(index+1)+" 帧";
    v.setAttribute("aria-label",tile.title);
  });
  const row=$("#editRefs");
  row.hidden=hard;
  const html=referenceTiles(opt.refs,id=>esc(editTag(opt,id)),"editMention");
  if(row.dataset.html!==html){row.innerHTML=html;row.dataset.html=html}
}
function insertEditTag(id) {
  const {opt}=continuationSettings();
  addReference(opt,id);
  const pos=editStory.selectionStart;
  editStory.setRangeText(editTag(opt,id)+" ",pos-Number(editStory.value[pos-1]==="@"),editStory.selectionEnd,"end");
  if(extendPanel.matches(":popover-open")) extendPanel.hidePopover();
  opt.text=editStory.value;
  editStory.focus();
  updateContinuation();
}
continuationForm.addEventListener("click",e=>{
  const b=e.target.closest("[data-option]");
  if(!b || b.getAttribute("aria-pressed")==="true") return;
  b.parentElement.value=b.dataset.option;
  b.parentElement.dispatchEvent(new Event("change",{bubbles:true}));
});
continuationForm.addEventListener("change",e=>{
  const s=continuationSettings(),o=s.opt,t=e.target;
  if(t.id==="editEngine"){
    if(s.whole || s.direction==="replace"){
      if(t.value==="fl2va"){
        o.savedKeep=o.keep;
        if(o.keep) o.native=nearestStop(s.removed+Number(s.start>0)+Number(s.end<s.frames),5);
        o.keep=false;
      } else o.keep=o.savedKeep??true;
    }
    o.engine=t.value;
    if(s.edge) continuationInfo.overlaps[s.direction]=Math.min(s.overlap,continuationSettings().maxOverlap);
    delete continuationInfo.spans[s.direction];
  } else if(t.id==="autoAnchor") o[s.whole?"wholeAnchor":"auto"]=t.checked;
  else if(t.id==="editSound") o.sound=t.value;
  else if(t.id==="extendSide") o.side=t.value;
  else if(t.id==="keepLength") {
    if(!t.checked && s.renderFrames) o.native=s.renderFrames;
    o.keep=t.checked;
    openExtendPanel("duration");
  } else return;
  stopFramePlayback();
  updateContinuation();
});
continuationForm.addEventListener("click",e=>{
  const b=e.target.closest("button");
  if(!b) return;
  const d=b.dataset;
  if(d.do==="assets"){stopFramePlayback();openDrawer("assets")}
  if(d.do==="editMention" && !asset(d.id)){changeEditReference(continuationSettings().opt,d.id);updateContinuation()}
});
editStory.addEventListener("input",e=>{
  if(e.data==="@" && !continuationSettings().hard){stopFramePlayback();openDrawer("assets")}
});
async function uploadEdit(files) {
  const info=continuationInfo,{opt,hard}=continuationSettings();
  if(!files.length || hard || info.busy) return;
  info.busy=true;
  updateContinuation();
  let error;
  try {
    const old=replacing;
    for(const a of await upload(Array.from(files),false)){
      if(old) changeEditReference(opt,old,a.id);
      else addReference(opt,a.id);
    }
    if(old && editingAssets()) closeDrawer();
  } catch(e){error=e.message}
  finally {info.busy=false}
  if(info!==continuationInfo || !continuationDialog.open) return;
  if(extendPanel.matches(":popover-open")) extendPanel.hidePopover();
  updateContinuation();
  if(editingAssets()) drawDrawer();
  if(error){$("#continuationError").hidden=false;$("#continuationError").textContent=error}
}
continuationDialog.addEventListener("close",()=>$("#autoRefs").replaceChildren());

function legacyDurationChanged(p) {
  if (p.edit_version) return false;
  if (p.reference_frames > 1) return true;
  const removed = p.split_frame ? (p.resume_frame ?? p.split_frame) - p.split_frame : (p.overlap_frames || 0);
  const anchors = p.split_frame ? 2 : Number(p.reference_frames === 1);
  return p.source_frames - removed + p.frames - anchors !== p.total_frames;
}

const timelineDrafts=new Map();
async function openContinuation(t, prior = null) {
  const source = prior?.source || t.result.name;
  const info = await api("continuation/" + encodeURIComponent(source));
  if (!info.video_edit) throw Error("请重启工作台以启用视频编辑");
  const config = structuredClone(cfg);
  const key = prior?.engine || "fl2va";
  for (const k of ["fl2va","ref2va"]) {
    const choices = sampling(k,info.installed);
    if (choices.includes("turbo4")) config.speed[k]="turbo4";
    else if (!choices.includes(config.speed[k])) config.speed[k]=choices[0];
  }
  const direction = prior?.direction || "whole";
  if (prior) {
    if (prior.family) config.family[key] = prior.family;
    if (sampling(key, info.installed).includes(prior.lora)) config.speed[key] = prior.lora;
    config.fidelity = prior.fidelity || "fast";
  }
  const insertAt = Math.max(1, Math.min(info.frames - 1,
    (prior?.direction==="middle" ? prior.start ?? prior.split_frame : null) ?? Math.floor(player.currentTime * info.fps) + 1));
  const replacing = direction === "middle" && prior.resume_frame > prior.split_frame;
  const cursor=Math.min(info.frames-1,Math.max(0,Math.floor(player.currentTime*info.fps)));
  const initial = info.render_stops.includes(73) ? 73 : info.render_stops[0];
  const lengths = {before:initial,middle:initial,after:initial,replace:initial};
  const selected = replacing || direction==="whole" ? "replace" : direction;
  // Reopen the same cuts when reusing settings, or map them onto the new movie.
  const draft=prior?null:timelineDrafts.get(source) ?? storage("edit."+source,null) ?? storage("editResult."+t.id,null);
  const saved=prior?.cuts ?? (!prior ? draft?.cuts ?? info.output_cuts ?? t.params?.output_cuts : null);
  let cuts=saved?.length ? [...saved] : [0,info.frames];
  if(prior && selected==="replace" && !prior.parts){
    cuts=[...new Set([...cuts,prior.start??prior.split_frame??0,prior.end??prior.resume_frame??info.frames])].sort((a,b)=>a-b);
  }
  if(cuts.length===2 && info.frames>info.max_render_frames && !(prior?.engine==="fl2va" && selected==="replace")){
    const count=Math.ceil(info.frames/345);
    cuts=Array.from({length:count+1},(_,i)=>Math.floor(i*info.frames/count));
  }
  const focus=prior && selected==="replace" ? prior.start??prior.split_frame??0 : draft?.cursor??cursor;
  if (prior && info.render_stops.includes(prior.frames)) lengths[selected] = prior.frames;
  const defaultOverlap = Math.min(24, info.frames - 1, initial - 2);
  const overlaps = {before: defaultOverlap, after: defaultOverlap};
  if (prior && !prior.edit_version && direction !== "middle") {
    overlaps[direction] = Math.min(prior.overlap_frames ?? 0, info.frames - 1, lengths[direction] - 2);
  }
  const editOptions = {};
  for (const d of Object.keys(lengths)) {
    const edit = d==="whole" || d==="replace";
    editOptions[d]={engine:edit?"ref2va":"fl2va",keep:edit,auto:true,wholeAnchor:false,side:"after",
      sound:edit?"preserve":"generate",refs:[],bindings:{}};
  }
  const blankClip=structuredClone(editOptions.replace);
  if (prior) {
    Object.assign(editOptions[selected],{engine:key,keep:!!prior.keep_length,auto:prior.auto_anchor!==false,wholeAnchor:prior.direction==="whole" && !!prior.anchors?.length,
      sound:prior.sound || (info.audio?"generate":"mute"),side:prior.extend_side||"after",
      refs:[...(prior.refs||[])],bindings:{...prior.bindings}});
    if (prior.edit_version && ["before","after"].includes(selected)) overlaps[selected]=prior.end-prior.start;
  }
  continuationInfo = { ...info, source, config, direction: selected, options:editOptions, cursor:focus,cuts,selected:clipAt(cuts,focus),undo:[],
    overlaps, spans: {}, drafts: {}, seed: prior?.seed >= 0 ? prior.seed : "",
    insertAt,lengths };
  const active=continuationInfo.selected;
  continuationInfo.clips=cuts.slice(1).map((_,i)=>draft?.clips?.[i] ?? structuredClone(blankClip));
  if(prior && selected==="replace"){
    continuationInfo.clips[active]={...editOptions.replace,text:prior.original_prompt||"",native:lengths.replace};
  } else if(!draft && !prior && t.params?.edit_version && !t.params.parts){
    const p=t.params, i=clipAt(cuts,p.start);
    Object.assign(continuationInfo.clips[i],{text:p.original_prompt||"",refs:[...(p.refs||[])],bindings:{...p.bindings}});
  }
  continuationInfo.options.replace=blankClip;
  $("#continuationPrompt").value = prior?.original_prompt || "";
  activateClip(continuationInfo);
  $('#continuation [data-direction=middle]').disabled = info.frames < 2;
  $("#framePlay").disabled = info.frames < 2;
  $("#extendSize").title = `画幅锁定为原片尺寸 ${info.width} × ${info.height}`;
  $("#sourceInfo").textContent = `原片 ${info.width} × ${info.height} · ${info.fps} fps · ${continuationSeconds(info.frames)} 秒`;
  player.pause();
  if (!continuationDialog.open) continuationDialog.showModal();
  loadPreviews(source);
  updateContinuation();
  continuationDialog.scrollTop = 0;
  if (prior && legacyDurationChanged(prior)) {
    openExtendPanel("duration");
    $("#durationBreakdown").insertAdjacentHTML("beforebegin",
      "<p>旧作品的拼接方式已更新，请重新确认重叠范围、模型和成片时长。</p>");
  }
}
continuationForm.addEventListener("click", event => {
  const b = event.target.closest("button");
  if (!b) return;
  const d = b.dataset, info = continuationInfo;
  if (d.direction && d.direction !== info.direction) {
    stopFramePlayback();
    const story = $("#continuationPrompt");
    info.drafts[info.direction] = story.value;
    info.direction = d.direction;
    story.value = info.drafts[d.direction] || "";
    activateClip(info);
    updateContinuation();
  } else if (d.panel) {
    event.preventDefault();
    if (extendPanel.matches(":popover-open") && extendPanel.dataset.panel === d.panel) extendPanel.hidePopover();
    else openExtendPanel(d.panel);
  } else if (b.hasAttribute("data-dismiss")) extendPanel.hidePopover();
  else if (d.set) {
    selectModel(continuationSettings().model, d.set, d.v);
    syncQualityChoices(extendPanel, continuationSettings().model);
    updateContinuation();
  } else if (d.durationStep) selectRenderStop(+$("#extendDuration").value + Number(d.durationStep));
  else if (d.seconds) selectRenderStop(info.render_stops.indexOf(+d.seconds));
});
continuationForm.addEventListener("input", ({target}) => {
  if(target===editStory) continuationSettings().opt.text=target.value;
  if(target===editStory && !continuationSettings().hard){
    const {opt}=continuationSettings();
    for(const tag of target.value.match(/@(?:图|视频|音频)\d+/g)||[]){
      const a=assets.find(x=>x.tag===tag && opt.refs.includes(x.id));
      if(a && !opt.bindings[tag]) opt.bindings[tag]=a.id;
    }
  }
  if (target === timeline) {
    stopFramePlayback();
    seekFrame(+timeline.value);
  } else if (target.id === "extendDuration") selectRenderStop(+target.value);
  else if (target.id === "extendSeed") continuationInfo.seed = target.value;
});
continuationDialog.addEventListener("keydown", e => {
  if (e.isComposing) return;
  if(continuationInfo.direction==="replace" && !e.target.matches("input,textarea,select") && !extendPanel.matches(":popover-open")){
    if((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==="z"){e.preventDefault();$("#undoCut").click();return}
    if(!e.ctrlKey && !e.metaKey && e.key.toLowerCase()==="s"){e.preventDefault();splitClip();return}
  }
  if (e.key === "Enter" && e.target.matches("#extendPanel input")) {
    e.preventDefault();
    if (e.target.reportValidity()) extendPanel.hidePopover();
  }
  if (e.target.matches("input,textarea,select") || extendPanel.matches(":popover-open")) return;
  if (["ArrowLeft","ArrowRight"].includes(e.key)) {
    e.preventDefault();
    moveFrame(e.key === "ArrowLeft" ? -1 : 1);
  }
});
$("#continuationClose").onclick = () => continuationDialog.close();
continuationDialog.addEventListener("close", () => {
  stopFramePlayback();
  hidePeek();
  const {source,cuts,cursor,clips}=continuationInfo;
  const draft=structuredClone({cuts,cursor,clips});
  timelineDrafts.set(source,draft);
  try{save("edit."+source,draft)}catch{toast("浏览器存储已满，选段仅在当前页面保留")}
  if (extendPanel.matches(":popover-open")) extendPanel.hidePopover();
  extendPanel.replaceChildren();
});
continuationForm.onsubmit = async event => {
  event.preventDefault();
  const info = continuationInfo;
  if (info.submitting || info.busy) return;
  stopFramePlayback();
  const {direction, renderFrames, model} = continuationSettings();
  const error = $("#continuationError");
  try {
    if (!model.family || info.installed.missing.length) throw Error("请检查已安装模型");
    if (!info.render_stops.includes(renderFrames)) throw Error("请选择有效的原生生成档位");
    const seed = info.seed === "" ? -1 : Number(info.seed);
    if (info.seed !== "" && (!Number.isInteger(seed) || seed < 0 || seed > 2147483647))
      throw Error("随机种子请留空或填写 0 到 2147483647 之间的整数");
    info.submitting = true;
    updateContinuation();
    const {opt,start,end,hard,whole}=continuationSettings();
    const snapshot=structuredClone(info.clips);
    const sourceCuts=[...info.cuts];
    const {task}=await api("video-edit", {
      source:info.source,direction:whole?"whole":direction,start,end,cuts:info.cuts,frames:renderFrames,engine:opt.engine,keep_length:opt.keep,
      auto_anchor:whole?opt.wholeAnchor:opt.auto,extend_side:opt.side,sound:opt.sound,refs:hard?[]:opt.refs,bindings:hard?{}:opt.bindings,
      prompt:$("#continuationPrompt").value.trim(),seed,
      family: model.family, lora: model.speed, fidelity: model.family === "nvfp4" ? model.fidelity : "fast",
    });
    const p=task.params,cuts=p.output_cuts,delta=p.total_frames-p.source_frames;
    const clips=cuts.slice(0,-1).map(lo=>{
      if(lo===start && direction!=="replace") return {...info.options.replace,text:p.original_prompt,refs:p.refs,bindings:p.bindings};
      return snapshot[clipAt(sourceCuts,lo>=start+p.added?lo-delta:lo)];
    });
    try{save("editResult."+task.id,{cuts,clips,cursor:start})}catch{toast("浏览器存储已满，无法保留其他选段草稿")}
  } catch (e) {
    if (info === continuationInfo) {
      error.textContent = e.message;
      error.hidden = false;
      continuationForm.querySelector('[type=submit]').disabled = false;
    }
    return;
  } finally {
    info.submitting = false;
  }
  if (info === continuationInfo && continuationDialog.open) {
    continuationDialog.close();
    closeViewer();
  }
  toast("已加入队列");
  await refresh();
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
function show(t) {
  if (!t?.result?.url) throw Error("找不到成品");
  closeDrawer();
  popup();
  stopHover();
  current = t;
  const p = t.params,
    opts = p.engine_options || {},
    selected = ids(p);
  hidePeek();
  if (!viewer.open) viewer.showModal();
  $("#download").href = t.result.url;
  $("#details").innerHTML =
    `<h2>生成信息</h2><div class="between"><h3>提示词</h3>${ib("copyPrompt", "copy", "复制提示词")}</div><pre>${promptMarkup(raw(p), true)}</pre>` +
    (selected.length
      ? '<h3>参考素材</h3><div class="wrap">' +
        selected
          .map((id, i) => {
            const a = asset(id),
              label =
                p.mode === "fl2va"
                  ? i === 0 && p.first_frame
                    ? "首帧"
                    : "尾帧"
                  : "参考 " + (i + 1);
            return a
              ? `<a target="_blank" rel="noopener" href="${assetUrl(a)}" title="${esc(a.name)}">${a.kind === "image" ? `<img class="mini" src="${assetUrl(a)}" alt="">` : icon("file")}${label}</a>`
              : "素材已缺失";
          })
          .join("") +
        "</div>"
      : "") +
    "<h3>生成参数</h3>" +
    detailRows({
      模式: modes[p.mode],
      分辨率: p.size?.join(" × "),
      时长: ((p.total_frames || p.frames) / 24).toFixed(2) + " 秒",
      ...(p.edit_version ? {
        原片:p.source, 操作:editLabels[p.direction], 方式:p.engine==="ref2va"?"全能参考":"首尾帧",
        原片范围:p.start===p.end?"第 "+p.start+" 帧后":"第 "+(p.start+1)+"–"+p.end+" 帧",
        衔接参考:p.parts && p.auto_anchor ? "上一段生成画面" : p.anchors.map(([,i])=>"第 "+(i+1)+" 帧").join("、") || "无",
        生成与接入:p.parts ? p.parts.length+" 段 · 等长合并" : p.frames+" 帧 → "+p.added+" 帧",
      } : p.mode === "continuation" ? {
        原片: p.source,
        方向: { after: "片尾续拍", before: "片头补拍", middle: p.resume_frame > p.split_frame ? "局部替换" : "中间插入" }[p.direction],
        ...(p.resume_frame > p.split_frame ? {
          衔接帧: `第 ${p.split_frame} 帧 → 第 ${p.resume_frame + 1} 帧`,
          替换范围: `第 ${p.split_frame + 1} 至 ${p.resume_frame} 帧`,
          新片段: `${p.total_frames - p.source_frames + p.resume_frame - p.split_frame} 帧`,
        } : p.split_frame ? { 插入位置: (p.split_frame / 24).toFixed(2) + " 秒" } : p.overlap_frames != null ? { 重叠替换: p.overlap_frames + " 帧", 新增: (p.frames - 1 - p.overlap_frames) + " 帧" } : { 参考帧数: p.reference_frames }),
      } : {}),
      采样方案: speeds[p.lora] || p.lora,
      ...(p.lora?.startsWith("pika_") && p.engine_options?.sampler
        ? {采样器: String(p.engine_options.sampler).toUpperCase()} : {}),
      精度: precisionLabel(p.family||"nvfp4",p.fidelity),
      声音: p.edit_version ? ({preserve:"保留原声",generate:"生成声音",mute:"整片静音"})[p.sound] : p.audio === "none" ? "无声" : "自动生成",
      生成耗时: sec(t.elapsed),
      ...(t.forecast ? { 开始时预估: sec(t.forecast.mid) } : {}),
      提交时间: date(t.created),
      ...(p.vram_check
        ? {
            启动前显存: (p.vram_check.free_mb / 1024).toFixed(1) + " GiB 可用",
            清理记录: p.vram_check.message,
          }
        : {}),
    }) +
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
    `<div class="between">随机种子 ${btn("copySeed", p.seed < 0 ? "旧记录未保存" : esc(p.seed) + " " + icon("copy"), "复制种子")}</div><details><summary>高级参数</summary>${Object.keys(opts).length ? detailRows(Object.fromEntries(Object.entries(opts).map(([k, v]) => [k, v.join(" · ")]))) : "旧作品未记录完整引擎参数"}</details>`;
  $(".viewerLayout").scrollTop = 0;
  $("#details").scrollTop = 0;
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
$("#sourceInfo").before(previewSound);
function syncSound() {
  const silent = player.muted || player.volume === 0;
  const level = silent ? 0 : player.volume;
  const percent = Math.round(level * 100) + "%";
  frameVideos[0].volume = player.volume;
  frameVideos[0].muted = silent;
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
async function copy(s) {
  await navigator.clipboard.writeText(String(s));
  toast("已复制");
}
async function action(a, el) {
  const t =
    current ||
    tasks.find((x) => x.id === el?.closest("[data-task]")?.dataset.task) ||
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
      onlyStars = false;
      $("[data-do=favorites]").classList.remove("starred");
      $("#filter").value = $("#search").value = "";
      staticLists();
      gallery(true);
      $("#galleryScroll").scrollTo(0, 0);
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
      limit += 60;
      gallery(true);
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
    case "assets":
    case "prefs":
      openDrawer(a);
      break;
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
      for (const id of [...refs]) removeReference(id);
      drawDrawer();
      break;
    case "upload":
      $("#files").click();
      break;
    case "delete": {
      const id = el.closest(".asset").querySelector("[data-pick]").dataset.pick;
      if (active().some((x) => ids(x.params).includes(id)))
        throw Error("任务正在使用这份素材");
      const before = { text: prompt.value, refs: [...refs], first, last };
      const file = asset(id)
        .path.replaceAll(String.fromCharCode(92), "/")
        .split("/")
        .pop();
      const result = await api(
        "assets/" + encodeURIComponent(id),
        null,
        "DELETE",
      );
      syncAssetList(result.all);
      refs = refs.filter((x) => x !== id);
      if (first === id) first = null;
      if (last === id) last = null;
      const after = JSON.stringify([prompt.value, refs, first, last]);
      controls();
      drawDrawer();
      toast("素材已移入回收站", async () => {
        const unchanged =
          after === JSON.stringify([prompt.value, refs, first, last]);
        await changeAsset(file, "restore");
        if (unchanged) {
          prompt.value = before.text;
          refs = before.refs;
          first = before.first;
          last = before.last;
          controls();
          if (drawer === "assets") drawDrawer();
        }
      });
      break;
    }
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
    case "settings":
    case "duration":
    case "quality":
      popup(pop === a ? "" : a);
      break;
    case "auto":
    case "framesMode":
      {
        const text = prompt.value;
        frameMode = a === "framesMode";
        prompt.value = text;
      }
      reveal($("#inputs"), 5);
      popup();
      break;
    case "audio":
      cfg.audio = cfg.audio === "none" ? "generate" : "none";
      break;
    case "expand":
      expanded = !expanded;
      prompt.classList.toggle("large", expanded);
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

    case "random":
      cfg.seed = "";
      $("#seed").value = "";
      break;
    case "clear":
      prompt.value = "";
      popup();
      restoreRange();
      break;
    case "generate":
      return submit();
    case "pause":
      await api("queue/pause", { paused: !paused });
      paused = !paused;
      drawDrawer();
      break;
    case "cancel":
      await api("tasks/" + t.id + "/cancel", {});
      await refresh();
      break;
    case "plan":
      return openPlanner();
    case "reschedule":
      return openPlanner(t);
    case "viewTask":
      show(t);
      break;
    case "reuse":
      return reuse(t);
    case "extendVideo":
      return openContinuation(t);
    case "again": {
      const p = t.params;
      if (p.mode === "continuation") {
        if (p.parts || legacyDurationChanged(p)) return openContinuation(t, { ...p, seed: -1 });
        await api(p.edit_version?"video-edit":"continuation", {
          ...p,seed:-1,prompt:p.original_prompt,
          auto_anchor:p.direction==="whole"?!!p.anchors?.length:p.auto_anchor,
        });
        closeViewer();
        toast("已使用新种子加入队列");
        await refresh();
        break;
      }
      if (ids(p).some((id) => !asset(id))) throw Error("原素材已缺失");
      await api("submit", {
        ...p,
        prompt: p.studio_prompt ? displayPrompt(p) : p.prompt,
        studio_prompt: !!p.studio_prompt,
        bindings: p.studio_prompt ? bindingsFor(displayPrompt(p)) : {},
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
      return copy(raw(t.params));
    case "copySeed":
      if (t.params.seed >= 0) return copy(t.params.seed);
      break;
  }
  controls();
}
document.addEventListener("click", async (e) => {
  const el = e.target.closest("button,[data-open]");
  if (e.target.closest("#listMenu,#planner,#refPeek,#refLightbox,#continuation")) return;
  if (e.target.closest("#ask") && !el?.dataset.list) return;
  if (!e.target.closest("#popup,.controls,#ask") && pop) popup();
  if (!el) return;
  const d = el.dataset;
  if (d.list) return showList(el);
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
      if(editingAssets()) await uploadEdit(files);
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
  }
  if (e.target.id === "batch") {
    cfg.batch = +e.target.value;
    $("#generate").textContent =
      (schedule === "now" ? "生成" : "加入队列") +
      (cfg.batch > 1 ? " ×" + cfg.batch : "") +
      " ↑";
    timing();
  }
});
window.addEventListener("resize", resizePrompt);
prompt.oninput = () => {
  resizePrompt();
  rememberRange();
  if (
    !composing &&
    !frameMode &&
    savedRange?.startContainer.nodeType === 3 &&
    savedRange.startContainer.data
      .slice(0, savedRange.startOffset)
      .endsWith("@")
  )
    popup("mention");
  else if (pop === "mention") popup();
};
document.onkeydown = (e) => {
  if (e.isComposing || composing || lightbox.open || e.defaultPrevented) return;
  if (
    $("#planner").open ||
    $("#ask").open ||
    listAnchor ||
    $("#capture").open ||
    continuationDialog.open ||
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
  if (e.key === "Escape") popup();
  if (
    pop === "mention" &&
    ["ArrowDown", "Enter"].includes(e.key) &&
    document.activeElement === prompt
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

const canImport = () => continuationDialog.open ? !continuationSettings().hard : !viewer.open && (!drawer || drawer === "assets");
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
  else upload([...e.dataTransfer.files], true, target);
};
document.onpaste = (e) => {
  if (!canImport()) return;
  const files = [...e.clipboardData.files];
  if (!files.length) return; // Preserve normal text editing.
  e.preventDefault();
  if(continuationDialog.open) uploadEdit(files);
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
    rememberRange();
    document.activeElement.blur();
  }
  hidePeek();
  composer.inert = true;
  openComposer.inert = false;
  openComposer.setAttribute("aria-expanded", "false");
  dock.classList.add("folded");
}
// Keep wheel scrolling over the floating bar connected to the gallery.
// Long prompts, open settings and horizontal reference strips scroll locally.
$("#dock").addEventListener(
  "wheel",
  (e) => {
    if (e.ctrlKey || e.target.closest("#popup") || !e.deltaY) return;
    const field = e.target.closest("#prompt");
    if (
      field &&
      field.scrollHeight > field.clientHeight &&
      (e.deltaY < 0
        ? field.scrollTop > 0
        : field.scrollTop + field.clientHeight < field.scrollHeight - 1)
    )
      return;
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
    const [q, state] = await Promise.all([
      api("tasks?limit=200"),
      api("queue/state"),
    ]);
    const sig = () =>
      JSON.stringify([
        paused,
        tasks.map((t) => [
          t.id,
          t.status,
          t.scheduled_at,
          t.params.release_vram,
          t.params.idle_minutes,
        ]),
      ]);
    const old = sig();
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
      const newer = (await api("assets")).assets;
      if (JSON.stringify(newer) !== JSON.stringify(assets)) {
        syncAssetList(newer);
        controls();
        if (drawer === "assets") drawDrawer();
      }
    }
    if (active().length === 0 && changed && tasks[0]?.status === "failed")
      toast("生成失败，请在任务队列查看原因");
    if (drawer === "queue") {
      if (changed) drawDrawer();
      else
        for (const t of active()) {
          const el = $('[data-task="' + t.id + '"] .live');
          if (el) el.innerHTML = status(t);
        }
    }
    if (changed) refreshAt = 0;
    gallery();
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
  if(presets.installed?.gpu?.mb && presets.installed.gpu.mb<15000){defaults.tier=0;if(!storage("config",null))cfg.tier=0}
  const saved = JSON.parse(sessionStorage.getItem("tela.draft") || "null");
  if (saved) {
    refs = saved.refs.filter(asset);
    first = asset(saved.first)?.id || null;
    last = asset(saved.last)?.id || null;
    frameMode = saved.frameMode;
    prompt.value = remap(saved.text, saved.bindings);
  }
  columns();
  controls();
  gallery(true);
  await refresh();
  setInterval(refresh, 1500);
}

// A shared keyboard-accessible floating menu for toolbar, settings and playback.
const listMenu = document.createElement("div");
listMenu.id = "listMenu";
listMenu.setAttribute("popover", "manual");
listMenu.setAttribute("role", "listbox");
let listAnchor = null;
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
  el.style.setProperty("--fill", n + "%");
}
function staticLists() {
  const f = $("#filter"),
    r = $("#rate");
  f.innerHTML =
    filters.find((x) => x[0] === f.value)[1] + icon("chevron-down", "chev");
  if (!r.value) r.value = "1";
  r.innerHTML = r.value + "×" + icon("chevron-down", "chev");
}
function listButton(k, items, value) {
  return `<button class="listButton" data-list="${k}" data-items="${esc(JSON.stringify(items))}" value="${esc(value)}" aria-haspopup="listbox">${esc(items.find((x) => x[0] === value)?.[1] || value)}${icon("chevron-down", "chev")}</button>`;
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
  const r = listAnchor.getBoundingClientRect(),
    below = innerHeight - r.bottom - 12,
    above = r.top - 12;
  const up = below < Math.min(310, listMenu.scrollHeight + 10) && above > below;
  const w = Math.min(
    innerWidth - 24,
    Math.max(listAnchor.id === "mode" ? 202 : 156, r.width),
  );
  Object.assign(listMenu.style, {
    width: w + "px",
    maxHeight: Math.min(324, Math.max(96, up ? above : below)) + "px",
    left: Math.max(12, Math.min(innerWidth - w - 12, r.left)) + "px",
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
function openList(el, key, items, value) {
  $("#toast").hidden = true;
  if (el === listAnchor) {
    closeList();
    return;
  }
  closeList();
  listAnchor = el;
  el.setAttribute("aria-expanded", "true");
  el.setAttribute("aria-haspopup", "listbox");
  listMenu.dataset.key = key;
  listMenu.setAttribute(
    "aria-label",
    el.getAttribute("aria-label") || el.textContent,
  );
  listMenu.innerHTML = items
    .map(
      ([v, label]) =>
        `<button role="option" aria-selected="${v === value}" data-value="${esc(v)}">${key === "mode" ? icon(v === "auto" ? "reference" : "keyframes") : ""}${esc(label)}<span class="grow"></span>${v === value ? icon("check") : ""}</button>`,
    )
    .join("");
  (document.fullscreenElement || el.closest("dialog") || document.body).append(
    listMenu,
  );
  listMenu.showPopover();
  positionList();
  const selected =
    listMenu.querySelector("[aria-selected=true]") ||
    listMenu.firstElementChild;
  selected.focus({ preventScroll: true });
  listMenu.scrollTop =
    selected.offsetTop - listMenu.clientHeight / 2 + selected.offsetHeight / 2;
}
function changeColumns(count) {
  const grid = $("#grid");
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
  closeList(true);
  if (key === "columns") return changeColumns(Number(v));
  if (key === "mode") return action(v, a);
  if (key === "filter" || key === "rate") {
    a.value = v;
    staticLists();
    if (key === "filter") gallery(true);
    else player.playbackRate = +v;
    return;
  }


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
let draftPlan = null;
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
function openPlanner(task = null) {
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
  planner.showModal();
  renderPlan();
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
  const previous = assets,
    text = prompt.value;
  assets = next;
  prompt.value = text.replace(/@(?:图|视频|音频)[0-9]+/g, (tag) => {
    const old = previous.find((a) => a.tag === tag);
    return old ? asset(old.id)?.tag || "" : tag;
  });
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
const headings = {
  subject_definitions: "主体",
  summary: "概述",
  retention_analysis: "保留要求",
  detailed_description: "画面",
  integrated_multimodal_description: "画面",
  overall_soundscape: "环境声",
  non_diegetic_music: "配乐",
};
function readable(text, selected = refs) {
  const labels = { Picture: "image", Video: "video", Audio: "audio" };
  return String(text || "")
    .replace(/<(Picture|Video|Audio) (\d+)>/g, (_, kind, n) => {
      const id = selected.filter((id) => asset(id)?.kind === labels[kind])[
        +n - 1
      ];
      return asset(id)?.tag || "【缺失参考" + n + "】";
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
function remap(text, bindings) {
  return text.replace(tagPattern, (tag) =>
    bindings?.[tag] ? asset(bindings[tag])?.tag || "【素材已缺失】" : tag,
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
const thumb = (a) =>
  a.kind === "image"
    ? '<img draggable="false" src="' + assetUrl(a) + '" alt="">'
    : icon(a.kind === "video" ? "video" : "volume-2");
function chipHTML(a) {
  return (
    '<span class="refChip" contenteditable="false" tabindex="0" role="button" aria-label="预览' +
    esc(a.tag) +
    '" data-ref="' +
    esc(a.id) +
    '">' +
    thumb(a) +
    "<span>" +
    esc(a.tag.slice(1)) +
    "</span></span>"
  );
}
function promptMarkup(text, history = false) {
  return esc(text).replace(tagPattern, (tag) => {
    const a = assets.find((x) => x.tag === tag);
    return a && (history || !frameMode) ? chipHTML(a) : tag;
  });
}
// Serialize atomic references by asset identity, including partial selections.
function plain(root) {
  let out = "";
  for (const node of root.childNodes) {
    if (node.nodeType === 3) {
      out += node.data;
      continue;
    }
    if (node.nodeType !== 1) continue;
    if (node.dataset.ref) {
      out += asset(node.dataset.ref)?.tag || "【素材已缺失】";
      continue;
    }
    if (node.tagName === "BR") {
      if (node.nextSibling) out += "\n";
      continue;
    }
    if (/^(DIV|P)$/.test(node.tagName) && node.previousSibling) out += "\n";
    out += plain(node);
  }
  return out.replace(/\u00a0/g, " ");
}
Object.defineProperty(prompt, "value", {
  get() {
    return plain(prompt);
  },
  set(text) {
    prompt.innerHTML = promptMarkup(readable(text));
    savedRange = null;
    prompt.scrollTop = 0;
  },
});
let savedRange = null,
  composing = false,
  replacing = "",
  previewAnchor = null,
  openTimer,
  closeTimer;
function bindingsFor(text) {
  const map = {};
  for (const tag of text.match(tagPattern) || []) {
    const a = assets.find((x) => x.tag === tag);
    if (a) map[tag] = a.id;
  }
  return map;
}
function rememberRange() {
  const s = getSelection();
  if (!s.rangeCount) return;
  const r = s.getRangeAt(0);
  if (prompt.contains(r.commonAncestorContainer)) savedRange = r.cloneRange();
}
document.addEventListener("selectionchange", rememberRange);
function restoreRange() {
  const empty = !prompt.value;
  const top = prompt.scrollTop;
  const hasRange = !empty && savedRange && prompt.contains(savedRange.commonAncestorContainer);
  const r = hasRange ? savedRange.cloneRange() : document.createRange();
  if (!hasRange) {
    r.selectNodeContents(prompt);
    r.collapse(empty);
  }
  unfoldComposer();
  prompt.focus({ preventScroll: true });
  const s = getSelection();
  s.removeAllRanges();
  s.addRange(r);
  savedRange = r.cloneRange();
  prompt.scrollTop = hasRange ? top : empty ? 0 : prompt.scrollHeight;
  if (empty) prompt.scrollLeft = 0;
  return r;
}
function insertReference(id, mention = false) {
  const a = asset(id);
  if (!a || frameMode) return;
  if (!refs.includes(id)) refs.push(id);
  const r = restoreRange();
  if (mention && r.startContainer.nodeType === 3) {
    const prefix = r.startContainer.data
      .slice(0, r.startOffset)
      .match(/@(?:图|视频|音频)?\d*$/);
    if (prefix) r.setStart(r.startContainer, r.startOffset - prefix[0].length);
  }
  document.execCommand(
    "insertHTML",
    false,
    chipHTML(a).replace(
      'class="refChip"',
      'class="refChip" data-inserted="1"',
    ) + "&#32;",
  );
  const inserted = prompt.querySelector("[data-inserted]");
  if (inserted) {
    delete inserted.dataset.inserted;
    const tail = inserted.nextSibling,
      caret = document.createRange();
    if (tail?.nodeType === 3)
      caret.setStart(tail, /^[\s\u00a0]/.test(tail.data) ? 1 : 0);
    else caret.setStartAfter(inserted);
    caret.collapse(true);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(caret);
  }
  rememberRange();
  popup();
  controls();
}
function chipify() {
  if (composing || frameMode) return;
  const text = prompt.value;
  const found = Object.values(bindingsFor(text));
  const added = found.filter((id) => !refs.includes(id));
  refs.push(...added);
  const walker = document.createTreeWalker(prompt, NodeFilter.SHOW_TEXT),
    nodes = [];
  while (walker.nextNode())
    if (
      !walker.currentNode.parentElement.closest(".refChip") &&
      walker.currentNode.data.match(tagPattern)
    )
      nodes.push(walker.currentNode);
  for (const n of nodes) {
    const t = document.createElement("template");
    t.innerHTML = promptMarkup(n.data);
    if (t.content.querySelector(".refChip")) n.replaceWith(t.content);
  }
  if (added.length) controls();
  else resizePrompt();
}
prompt.addEventListener("compositionstart", () => (composing = true));
prompt.addEventListener("compositionend", () => {
  composing = false;
  resizePrompt();
});
prompt.addEventListener("blur", () => {
  if (pop !== "mention") chipify();
});
prompt.addEventListener("beforeinput", (e) => {
  if (
    e.isComposing ||
    !["deleteContentBackward", "deleteContentForward"].includes(e.inputType)
  )
    return;
  const sel = getSelection();
  if (!sel.isCollapsed || !sel.rangeCount) return;
  const r = sel.getRangeAt(0),
    n = r.startContainer,
    i = r.startOffset,
    back = e.inputType === "deleteContentBackward";
  const adjacent =
    n.nodeType === 3
      ? back && i === 0
        ? n.previousSibling
        : !back && i === n.length
          ? n.nextSibling
          : null
      : n.childNodes[i - (back ? 1 : 0)];
  if (adjacent?.classList?.contains("refChip")) {
    e.preventDefault();
    r.selectNode(adjacent);
    document.execCommand("delete");
  }
});
prompt.addEventListener("paste", (e) => {
  if (e.clipboardData.files.length) return;
  e.preventDefault();
  const text = readable(e.clipboardData.getData("text/plain")).replace(
    /\r\n?/g,
    "\n",
  );
  document.execCommand(
    "insertHTML",
    false,
    promptMarkup(text).replaceAll("\n", "<br>"),
  );
  chipify();
});
for (const type of ["copy", "cut"])
  prompt.addEventListener(type, (e) => {
    const s = getSelection();
    if (!s.rangeCount || s.isCollapsed) return;
    e.preventDefault();
    e.clipboardData.setData(
      "text/plain",
      plain(s.getRangeAt(0).cloneContents()),
    );
    if (type === "cut") document.execCommand("delete");
  });
prompt.addEventListener("keydown", (e) => {
  if (e.isComposing || composing) return;
  if (
    e.key === "Enter" &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.target.closest(".refChip") &&
    pop !== "mention"
  ) {
    e.preventDefault();
    document.execCommand("insertLineBreak");
  }
});
function removeReference(id) {
  const tag = asset(id)?.tag;
  refs = refs.filter((x) => x !== id);
  prompt.value = prompt.value.replace(tagPattern, (t) => (t === tag ? "" : t));
}
function replaceReference(old, id) {
  if (!asset(id) || !refs.includes(old))
    throw Error("原参考已变化，请重新选择");
  if (id !== old && refs.includes(id))
    throw Error("这份素材已在使用，请选择另一份");
  if (asset(old)?.kind !== asset(id).kind) throw Error("请选择同类型素材");
  const text = prompt.value.replace(tagPattern, (t) =>
    t === asset(old).tag ? asset(id).tag : t,
  );
  refs = refs.map((x) => (x === old ? id : x));
  prompt.value = text;
  closeDrawer();
  controls();
  reveal($("#inputs"), 4);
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
function mediaHTML(a, large = false) {
  const url = assetUrl(a);
  if (a.kind === "image")
    return '<img src="' + url + '" alt="' + esc(a.tag) + '">';
  if (a.kind === "video")
    return (
      "<video playsinline " +
      (large ? "controls" : "muted autoplay") +
      ' src="' +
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
document.body.append(peek, lightbox);
let fadeOut;
function keepPeek() {
  clearTimeout(closeTimer);
  fadeOut?.cancel();
  fadeOut = null;
}
function fadePeek() {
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
  previewAnchor = null;
  if (peek.matches(":popover-open")) peek.hidePopover();
  peek.replaceChildren();
}
function placePeek() {
  if (!previewAnchor?.isConnected) return hidePeek();
  const r = previewAnchor.getBoundingClientRect(),
    w = peek.offsetWidth,
    h = peek.offsetHeight;
  peek.style.left =
    Math.max(10, Math.min(innerWidth - w - 10, r.left + r.width / 2 - w / 2)) +
    "px";
  peek.style.top =
    (r.top >= h + 16
      ? r.top - h - 9
      : Math.max(8, Math.min(innerHeight - h - 8, r.bottom + 9))) + "px";
}
function showPeek(anchor) {
  const id = anchor.dataset.ref || anchor.dataset.id,
    a = asset(id);
  if (!a) return;
  clearTimeout(openTimer);
  keepPeek();
  if (previewAnchor === anchor && peek.matches(":popover-open")) return;
  previewAnchor = anchor;
  const history = viewer.contains(anchor);
  const editing=continuationDialog.contains(anchor);
  const parent = editing ? continuationDialog : history ? viewer : document.body;
  if (peek.parentNode !== parent) parent.append(peek);
  peek.innerHTML =
    '<div class="peekMedia">' +
    mediaHTML(a) +
    '</div><div class="peekLabel">' +
    esc(a.tag) +
    " · " +
    esc(a.name) +
    '</div><div class="peekActions"><button data-peek="view">' +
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
  if (!peek.matches(":popover-open")) peek.showPopover();
  placePeek();
  reveal(peek, 7);
}
const anchorSelector =
  "#inputs .tile.filled,#editRefs .tile.filled,#prompt .refChip,#details .refChip";
document.addEventListener("focusin", (e) => {
  const a = e.target.closest(anchorSelector);
  if (a && a.matches(":focus-visible")) showPeek(a);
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
    const a = e.target.closest(anchorSelector);
    if (a) {
      e.preventDefault();
      e.stopPropagation();
      showPeek(a);
    } else if (!peek.contains(e.target)) hidePeek();
  },
  true,
);
document.addEventListener("keydown", (e) => {
  const a = e.target.closest(anchorSelector);
  if (a && ["Enter", " "].includes(e.key)) {
    e.preventDefault();
    showPeek(a);
    peek.querySelector("button")?.focus();
  }
  if (e.key === "Escape" && previewAnchor) {
    e.preventDefault();
    hidePeek();
  }
});
peek.onclick = (e) => {
  const op = e.target.closest("[data-peek]")?.dataset.peek;
  if (!op || !previewAnchor) return;
  const id = previewAnchor.dataset.ref || previewAnchor.dataset.id,
    a = asset(id),
    side = previewAnchor.dataset.do;
  hidePeek();
  if (!a) return;
  if (op === "view") {
    lightbox.innerHTML =
      '<button aria-label="关闭预览">' +
      icon("x") +
      "</button>" +
      mediaHTML(a, true);
    lightbox.showModal();
    reveal(lightbox, 7);
    return;
  }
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
  if (e.target === lightbox || e.target.closest("button")) lightbox.close();
};
lightbox.onclose = () => lightbox.replaceChildren();
window.addEventListener("resize", hidePeek);
$("#inputs").addEventListener("scroll", hidePeek);
prompt.addEventListener("scroll", hidePeek);

init();
