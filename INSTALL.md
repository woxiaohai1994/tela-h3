# Tela H3 安装指南：MiniMax H3 本地部署与 NVIDIA 显卡选型

[返回使用教程](README.md) · [第三方授权](NOTICE.md)

## 先检查电脑

运行 `nvidia-smi --query-gpu=name,compute_cap,memory.total,driver_version --format=csv`。看实际独立显存，尤其是笔记本和同名不同容量的显卡。安装助手读取第 0 张卡。当前工作台按单卡设计，多卡显存不会相加。

- Windows x64 建议 Python 3.11 或 3.12、较新的 NVIDIA 驱动、系统 curl 和 SSD。预编译引擎要求驱动支持 CUDA 12.8 或更高。通常无需自行安装 CUDA Toolkit 或 PyTorch。
- Linux x86-64 为实验支持。需 Python 3.11 最新补丁版或 3.12、venv、curl、ffmpeg、ffprobe 和兼容的 NVIDIA 驱动。运行 `python3 install.py` 和 `bash start.sh`。闲时键鼠检测仅支持 Windows。
- 系统内存建议 64 GB，属于本项目为大编码器和流式推理留出的经验余量。低显存会增加主存、PCIe 和磁盘压力。32 GB 主存机器建议关闭其他大型程序并保留系统管理的页面文件，仍可能很慢或失败。
- 安装助手锁定已在本项目使用的 **Tela v0.4.7**。上游预编译目标为 sm_86、sm_89、sm_120。本项目不承诺 AMD、Intel、Apple Silicon、纯 CPU 或更早 NVIDIA 架构可运行。

## 按显卡选主模型

以下是工作台建议，依据架构支持、权重体积和上游测试推导。表中容量按显卡标称档位划分。同一代不同容量的卡应分别选择。

| 显存 | RTX 30 系 | RTX 40 系 | RTX 50 系 | 首次尝试 |
|---|---|---|---|---|
| 小于 6 GB | 不推荐 | 不推荐 | 不推荐 | 未覆盖 |
| 6–8 GB | INT4，如 3060 笔记本、3070 | INT4，如 4050 笔记本、4060 | INT4，如 5060 8 GB | 试用档，标清、短片、单参考 |
| 10–12 GB | INT4，如 3080、3060 12 GB | INT4，如 4070 | INT4，如 5070 | 先标清约 3 秒，再试高清 |
| 16 GB | INT4 | INT4，如 4060 Ti 16 GB、4080 | NVFP4，如 5060 Ti 16 GB、5070 Ti、5080 | 高清短片，显存紧张可改 INT4 |
| 24 GB | INT4，如 3090 | INT4，如 4090 | NVFP4，如 5090 笔记本 | 可加装 INT8 对照 |
| 32 GB 及以上 | 按实际架构 | 按实际架构 | NVFP4，如 5090、5090 D 32 GB | 可切换 NVFP4A8 比较细节 |

**证据边界**。本机 RTX 5090 D 32 GB 实际运行过 NVFP4 的文字、首尾帧和多参考生成。Tela 上游发布了 RTX 4090 的 W4A8/INT8 测试和 RTX PRO 6000 Blackwell 的 NVFP4 对照。上游 6 GB 示例使用限额流式推理，不能据此保证所有 6 GB 消费卡都能生成任意规格。这里没有逐卡跑分，16 GB 分界是本项目的推荐策略。

### 六个可选视频主权重

同一种精度下，两个主模型分别下载。FL2VA 同时负责文生、单帧和首尾帧。Ref2VA 负责多素材参考。只需一个模式时不必下载另一份。

| 下载项 | 单文件大小 | 用途和建议 |
|---|---:|---|
| FL2VA INT4 | 11.78 GB | 文生和首尾帧，30/40 系首选，50 系小显存也适用 |
| Ref2VA INT4 | 11.77 GB | 多素材参考，30/40 系首选，小显存时减少参考数量 |
| FL2VA NVFP4 | 12.83 GB | 50 系原生 FP4 加速，建议 16 GB 起 |
| Ref2VA NVFP4 | 12.83 GB | 50 系多参考，建议 16 GB 起，多图长片优先 24 GB 以上 |
| FL2VA INT8 | 20.97 GB | 较大的对照权重，三代均可选，建议 24 GB 以上 |
| Ref2VA INT8 | 20.97 GB | 多参考画质对照，三代均可选，建议 24 GB 以上 |

INT4 对应 `dit=w4a8`。NVFP4 可切换 `dit=nvfp4a8`，使用更高精度激活值，不需要额外下载。30/40 系不具备这条原生 FP4 路径。INT8 文件更大，不保证每个镜头都更好。安装多个版本后，在生成参数中选择主模型。不同模式可独立记住选择。

### 公共组件和加速模型

安装助手自动加入下列公共组件，三代显卡共用。体积按十进制 GB 计算，文件大小与推理峰值显存不同。

| 组件 | 体积 | 作用 |
|---|---:|---|
| Qwen3-VL 32B INT8 ConvRot | 27.14 GB | 理解文字和视觉参考。不要用其他同名量化版本替换 |
| Video VAE INT8 ConvRot | 2.81 GB | 视频编码和解码 |
| Audio VAE FP32 | 0.61 GB | 音频处理 |

每个 LoRA 约 1.96 GB，跟随对应主模型的显卡建议。显存紧张时先缩短视频。步数少通常能节约计算时间，不能按步数等比例推算显存。

| 参数 | 可用模式 | 建议 |
|---|---|---|
| `turbo4` | 文生、首尾帧 | 4 步，快速尝试构图 |
| `turbo4_ref2va` | 全能参考 | LightX2V 4 步 v1.0 |
| `turbo8_ref2va` | 全能参考 | LightX2V 8 步 v1.1 |
| `turbo8` | 文生、首尾帧 | 8 步，另一套加速权重，通常比 4 步慢 |
| `pika_fl2va` | 文生、仅首帧、仅尾帧、首尾帧 | 6 步，关注构图、风格和音画同步 |
| `pika_ref2va` | 全能参考 | 6 步，组合素材，参考场景风格和运镜 |
| `none` | 全部 | 基础 25 步，不需要 LoRA 文件，通常更慢 |

要在首尾帧里使用 Pika，安装时请明确勾选 `pika_fl2va`，或选择全部加速模型。常用组合只包含参考模式的 Pika。安装后重启后台并刷新网页。

工作台按 [Pika 发布的六步调度](https://huggingface.co/docs/diffusers/v0.43.0/api/pipelines/pika_h3_flex)设置 Tela 的 LCM 采样、视频和音频偏移 12/3、CFG 1.0。原始时刻为 1000、750、500、250、100、40、0。传给 Tela 的是转换后的视频噪声值。两个 Pika 适配器共用该调度。量化权重、噪声实现和引擎不同，结果可能和官方示例有差异。

旧作品仍保留原采样记录。复用旧 Pika 作品会使用当前版本的采样设置，即使种子相同也可能产生不同画面。可在作品的生成信息和高级参数中核对实际采样器。

推荐组合会按所选模式加入 Turbo 4、Turbo 8 和 Pika Ref2VA。只装 FL2VA INT4 且不装 LoRA 约 **42.34 GB**。双模式加推荐 LoRA 的模型总量，INT4 约 **63.89 GB**，NVFP4 约 **66.00 GB**，INT8 约 **82.28 GB**。还需引擎、解压空间、Python 环境及作品空间。重复安装不同精度会共享公共组件。

## 下载和网络环境

Windows 可双击 `setup.bat`，也可用以下命令。Linux 将 `python` 换成 `python3`。先用 `--plan` 查看模型清单和空间，再用 `--yes` 安装。

```powershell
python install.py --plan
python install.py --models int4 --modes fl2va --loras turbo4 --yes
python install.py --models nvfp4 --modes fl2va,ref2va --loras recommended --yes
python install.py --models int4,int8 --loras all --source mirror --pip-source tuna --yes
```

- **模型**支持 Hugging Face、HF Mirror、魔搭和自定义兼容端点。参数分别为 `hf`、`mirror`、`modelscope`、`custom`。选择的是优先来源。失败时会尝试其他已配置来源。魔搭仅用于文件哈希一致的 Comfy-Org 组件和 INT8 权重，Sfumato INT4/NVFP4 走 Hugging Face 或镜像。
- **Python** 支持 PyPI、清华 TUNA 和阿里云，参数分别为 `pypi`、`tuna`、`aliyun`。
- **引擎和 Windows FFmpeg** 从 GitHub Releases 获取。需要自有代理时，可配置下例的 URL 前缀。代理须支持在前缀后拼接完整 GitHub HTTPS 地址。
- **断点与校验**。下载写入同目录的 `.part`，再次运行会尝试续传。源不支持续传或校验失败时，可能需要重新下载。通过 SHA-256 后才启用文件。已有不匹配文件会保留为 `.old-时间戳`，确认无用后可自行清理。模型版本和摘要见 [models.lock.json](models.lock.json)。
- 仅使用可信镜像。镜像与代理可以看到请求信息。模型和引擎校验不覆盖 pip 依赖。需要禁止联网时用 `--offline`。

```powershell
# 按需设置，地址换成自己的服务
$env:HF_ENDPOINT = "https://hf.example.org"
$env:TELA_GITHUB_MIRROR = "https://proxy.example.org"
$env:HTTPS_PROXY = "http://127.0.0.1:7890"
python install.py --source custom --yes
```

### 离线安装和已有文件复用

在联网且系统、CPU 架构、Python 版本相同的电脑上准备目录。复制已下载的 `models/`，把 `downloads/` 中的原始压缩包放在离线目录根部。另用 `python -m pip download -r requirements.txt -d D:\tela-cache\wheels` 准备依赖。

```text
D:\tela-cache\
  wheels\
  models\diffusion_models\...
  models\text_encoders\...
  models\vae\...
  models\loras\...
  tela-windows-x86_64.zip
  ffmpeg-9.1-essentials_build.zip
```

```powershell
python install.py --offline --cache D:\tela-cache --models int4 --modes fl2va --loras turbo4 --yes
```

按实际准备的组合调整参数。Linux 使用 `tela-linux-x86_64.tar.gz`，另装系统 FFmpeg。已有模型也可直接放到项目 `models/` 下对应位置。只补一部分时使用 `--env-only`、`--engine-only` 或 `--models-only`。安装或更新引擎前先停止工作台。

## 排查问题

- **找不到 Python**。安装 64 位 Python 3.11 或 3.12，勾选 PATH，重新打开终端。多版本环境可直接指定解释器运行 `install.py`。
- **模型菜单缺少选项**。检查模式、文件名称和大小，重新运行安装助手校验后刷新。工作台只展示本模式可用的权重与采样方案。
- **显存不足**。默认按容量选择 Tela 的 6、8、12、16 GB 档，较大显卡使用 auto。可在启动前用 `$env:TELA_VRAM_BUDGET="8gb"` 手动覆盖。先降清晰度、缩短时长、减少参考、关闭其他占显存的程序。预算不保证绝对峰值。
- **闲时或定时一直等待**。检查任务抽屉、键鼠活动、显卡负载和模型服务。自动清理仅访问本机 ComfyUI 8188/8000、Ollama 11434、LM Studio 1234。可用 `TELA_COMFYUI_PORTS`、`TELA_OLLAMA_PORTS`、`TELA_LM_STUDIO_PORTS` 指定逗号分隔的端口。可选的只读扩展 `tela_comfy_inventory.py` 放入 ComfyUI 的 `custom_nodes/tela_local_inventory/__init__.py` 后重启，可查看模型类型和估算权重大小。
- **检查环境**。Windows 运行 `.\bin\bin\tela.exe doctor --models .\models`。首次加载和文件缓存会影响耗时。当前每条视频单独启动渲染进程。

安装、下载或启动仍然失败？[提交 Issue](https://github.com/woxiaohai1994/tela-h3/issues/new/choose)，附上系统、显卡和显存、失败步骤以及关键报错。发现指南和实际操作有出入，也欢迎按[贡献指南](CONTRIBUTING.md)提交文档修正。

## 调研依据

- [NVIDIA GPU 计算能力表](https://developer.nvidia.com/cuda/gpus)列出各代型号对应的架构。
- [Tela v0.4.7 安装、架构与性能测试](https://github.com/sfumato-ai/tela/blob/v0.4.7/README.md)和 [CLI 显存预算及 6 GB 示例](https://github.com/sfumato-ai/tela/blob/v0.4.7/docs/cli.md)。
- [LightX2V 全能参考 Turbo 权重](https://huggingface.co/lightx2v/Minimax-h3-Turbo)。
- [Sfumato INT4 权重](https://huggingface.co/sfumato-ai/MiniMax-H3-INT4)、[Sfumato NVFP4 权重](https://huggingface.co/sfumato-ai/MiniMax-H3-NVFP4)、[Comfy-Org 公共组件、INT8 和 LoRA](https://huggingface.co/Comfy-Org/MiniMax-H3)。
- [MiniMax H3 官方提示词说明](https://github.com/MiniMax-AI/MiniMax-H3/blob/main/skills/h3-prompt-writing/SKILL.md)。
