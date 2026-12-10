"""Interactive setup and reproducible command-line installation. Standard library only."""
import argparse
import hashlib
import os
from pathlib import Path
import sysconfig
import shutil
import subprocess
import sys
import tarfile
import tempfile
import uuid
import venv
import zipfile

import hardware as hw

ROOT = hw.ROOT
WIN = os.name == "nt"
PY = ROOT / (".venv/Scripts/python.exe" if WIN else ".venv/bin/python")
GH = "https://github.com/"
ENGINE = "sfumato-ai/tela/releases/download/" + ("v0.4.27/" if WIN else "v0.4.7/")
ARCHIVES = [
    (ENGINE+"tela-windows-x86_64.zip",621007484,"30db0617415a72ca24badf385e75a02542b60c5ac723c42e5715e8b2650283aa"),
    ("GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip",119467219,"b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd"),
] if WIN else [(ENGINE+"tela-linux-x86_64.tar.gz",596474275,"10ff6646cd472b63e59d837997a13726c9a10ef3c4938b52c673610c406c14ff")]
PIP = {"pypi":"https://pypi.org/simple","tuna":"https://pypi.tuna.tsinghua.edu.cn/simple",
       "aliyun":"https://mirrors.aliyun.com/pypi/simple"}
SOURCES = ("auto","hf","mirror","modelscope","custom")


def checked(path,size,digest):
    if not path.is_file() or path.stat().st_size != size:
        return False
    print("校验 SHA-256",path.name,flush=True)
    with path.open("rb") as f:
        return hashlib.file_digest(f,"sha256").hexdigest()==digest


def preserve(path):
    backup=path.with_name(path.name+".old-"+uuid.uuid4().hex)
    path.rename(backup)
    print("原文件已保留",backup)


def fetch(target,size,digest,urls,local=None,offline=False):
    """Stage on the target volume. A failed transfer never replaces the live file."""
    if checked(target,size,digest):
        return
    target.parent.mkdir(parents=True,exist_ok=True)
    part=target.with_name(target.name+".part")
    def publish():
        if target.exists():
            preserve(target)
        part.replace(target)
    if part.exists() and part.stat().st_size>=size:
        if checked(part,size,digest):
            return publish()
        preserve(part)
    if local and local.is_file() and local.resolve()!=target.resolve():
        if not checked(local,size,digest):
            raise RuntimeError("离线文件校验失败 "+str(local))
        shutil.copyfile(local,part)
        if checked(part,size,digest):
            return publish()
        raise RuntimeError("复制后校验失败 "+str(part))
    if offline:
        raise RuntimeError("离线目录缺少正确文件 "+str(local or target))
    for url in dict.fromkeys(urls):
        for attempt in range(2):
            print("下载",target.name,"来源",url.split("/")[2],flush=True)
            cmd=["curl","--disable","--fail","--location","--proto","=https","--connect-timeout","15",
                 "--speed-limit","1024","--speed-time","60","--retry","1","--progress-bar",
                 "--continue-at","-","--output",str(part),url]
            rc=subprocess.run(cmd).returncode
            if checked(part,size,digest):
                return publish()
            if part.exists() and (part.stat().st_size>=size or rc==33):
                preserve(part)
                continue
            if rc==22:
                break
    raise RuntimeError("未取得通过校验的文件 "+target.name+"。检查网络、磁盘或切换来源后重试。")


def model_urls(item,source):
    path=item["repo"]+"/resolve/"+item["revision"]+"/"+item["path"]
    urls={"hf":"https://huggingface.co/"+path,"mirror":"https://hf-mirror.com/"+path}
    if item["modelscope"]:
        urls["modelscope"]="https://modelscope.cn/models/"+item["repo"]+"/resolve/master/"+item["path"]
    if os.getenv("HF_ENDPOINT"):
        urls["custom"]=os.environ["HF_ENDPOINT"].rstrip("/")+"/"+path
    if source=="custom" and "custom" not in urls:
        raise ValueError("请先设置 HF_ENDPOINT")
    order=([source] if source!="auto" else [])+["custom","hf","mirror","modelscope"]
    return list(dict.fromkeys(urls[k] for k in order if k in urls))


def environment(args):
    if not PY.exists():
        print("创建项目环境 .venv",flush=True)
        venv.EnvBuilder(with_pip=True).create(ROOT/".venv")
    command=[str(PY),"-m","pip","install","--disable-pip-version-check","--retries","1",
             "--timeout","18","-r",str(ROOT/"requirements.txt")]
    if args.cache:
        wheels=args.cache/"wheels"
        if wheels.is_dir():
            command+=["--find-links",str(wheels)]
    if args.offline:
        subprocess.run(command+["--no-index"],check=True)
    else:
        for key in dict.fromkeys([args.pip_source,*PIP]):
            if subprocess.run(command+["--index-url",PIP[key]]).returncode==0:
                break
        else:
            raise RuntimeError("Python 依赖安装失败，可切换镜像或使用离线 wheels")
    subprocess.run([str(PY),"-m","pip","check"],check=True)


def unpack(archive,ffmpeg=False):
    destination=ROOT/"bin"
    destination.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination) as tmp:
        stage=Path(tmp)
        if archive.suffix==".zip":
            with zipfile.ZipFile(archive) as z:
                z.extractall(stage)
        else:
            with tarfile.open(archive) as t:
                t.extractall(stage,filter="data")
        exe="ffmpeg.exe" if ffmpeg else ("tela.exe" if WIN else "tela")
        base=next(stage.rglob(exe)).parent.parent
        files=[base/"bin"/n for n in ("ffmpeg.exe","ffprobe.exe")] if ffmpeg else base.rglob("*")
        for f in files:
            if not f.is_file():
                continue
            dst=destination/f.relative_to(base)
            dst.parent.mkdir(parents=True,exist_ok=True)
            if dst.exists():
                if same_file(dst,f):
                    continue
                preserve(dst)
            shutil.copy2(f,dst)


def same_file(a,b):
    if a.stat().st_size!=b.stat().st_size:
        return False
    with a.open("rb") as x,b.open("rb") as y:
        return hashlib.file_digest(x,"sha256").digest()==hashlib.file_digest(y,"sha256").digest()


def engine(args):
    for remote,size,sha in ARCHIVES:
        name=Path(remote).name
        archive=ROOT/"downloads"/name
        urls=[GH+remote]
        if os.getenv("TELA_GITHUB_MIRROR"):
            urls.insert(0,os.environ["TELA_GITHUB_MIRROR"].rstrip("/")+"/"+GH+remote)
        fetch(archive,size,sha,urls,args.cache/name if args.cache else None,args.offline)
        unpack(archive,name.startswith("ffmpeg"))
    exe=ROOT/"bin/bin"/("tela.exe" if WIN else "tela")
    subprocess.run([str(exe),"--version"],check=True)
    if not WIN and not all(shutil.which(x) for x in ("ffmpeg","ffprobe")):
        raise RuntimeError("请通过系统包管理器安装 ffmpeg 和 ffprobe")


def choose(raw,options,default,multiple=True):
    if not raw:
        raw=default
    keys=list(options)
    result=[]
    for value in raw.lower().replace("，",",").split(","):
        k=value.strip()
        if k.isdigit() and 1<=int(k)<=len(keys):
            k=keys[int(k)-1]
        if k not in keys:
            raise ValueError("无效选项 "+k+"，可选 "+", ".join(keys))
        if k not in result:
            result.append(k)
    if not multiple and len(result)!=1:
        raise ValueError("请选择一项")
    return result


def menu(title,options,default):
    print("\n"+title)
    for i,(key,label) in enumerate(options.items(),1):
        print(f"  {i}. {key}   {label}")
    return input("输入编号或名称，回车采用 "+default+" > ").strip() or default


def plan(families,modes,adapters):
    files=list(hw.BASE)
    files.extend(hw.checkpoint(m,f) for f in families for m in modes)
    for k in adapters:
        m,name,_=hw.ADAPTERS[k]
        if m not in modes:
            raise ValueError(k+" 不适用于所选模式")
        files.append("loras/"+name)
    return files


def main():
    parser=argparse.ArgumentParser(description="Tela H3 环境和模型安装助手。多选用英文逗号分隔。")
    parser.add_argument("--models",help="int4,nvfp4,int8")
    parser.add_argument("--modes",help="fl2va,ref2va")
    parser.add_argument("--loras",help="recommended/all/none 或 turbo4,turbo8,turbo4_ref2va,turbo8_ref2va,pika_fl2va,pika_ref2va")
    parser.add_argument("--source",choices=SOURCES)
    parser.add_argument("--pip-source",choices=PIP)
    parser.add_argument("--cache",type=Path,help="本地离线包目录")
    parser.add_argument("--offline",action="store_true")
    parser.add_argument("--plan",action="store_true",help="仅显示清单，不下载")
    parser.add_argument("-y","--yes",action="store_true",help="采用参数和推荐值，不交互")
    group=parser.add_mutually_exclusive_group()
    for name in ("env","engine","models"):
        group.add_argument("--"+name+"-only",action="store_true")
    args=parser.parse_args()
    if sys.version_info<(3,11) or not sysconfig.get_platform().endswith(("amd64","x86_64")) or sys.platform not in ("win32","linux"):
        raise RuntimeError("需要 Windows 或 Linux x86-64，Python 3.11+")
    ask=not (args.yes or args.plan)
    gpu=hw.detect()
    print("显卡",gpu["name"],gpu["cc"],gpu["mb"],"MiB  驱动",gpu["driver"])
    print("推荐",hw.recommend(gpu),"  显存预算",hw.budget(gpu["mb"]),"  详细依据见 INSTALL.md")
    if gpu["mb"]<5900 or gpu["cc"] not in ("8.6","8.9","12.0"):
        print("注意：未识别或超出预编译版本主要适配范围，允许为其他电脑准备文件。")
    files=[]
    if not (args.env_only or args.engine_only):
        def pick(title,opts,raw,default):
            return choose(raw or (menu(title,opts,default) if ask else default),opts,default)
        families=pick("主模型，可多选",hw.FAMILIES,args.models,hw.recommend(gpu))
        if "nvfp4" in families and gpu["cc"] not in ("12.0","12.1"):
            print("注意：本机未检测到兼容 NVFP4 的显卡。")
        modes=pick("生成模式，可多选",hw.MODES,args.modes,"fl2va,ref2va")
        valid={k:m+" · "+d for k,(m,_,d) in hw.ADAPTERS.items() if m in modes}
        spec=args.loras or (menu("加速模型，每个约 1.96 GB，跟随主模型显卡要求",
            {**valid,"recommended":"常用组合","all":"全部","none":"仅基础 25 步"},"recommended") if ask else "recommended")
        adapters={"all":list(valid),"none":[],"recommended":[k for k in valid if k!="pika_fl2va"]}.get(spec)
        if adapters is None:
            adapters=choose(spec,[*valid,"recommended","all","none"],"recommended")
            if any(k not in valid for k in adapters):
                if len(adapters)!=1:
                    raise ValueError("组合选项请单独使用")
                adapters={"all":list(valid),"none":[],"recommended":[k for k in valid if k!="pika_fl2va"]}[adapters[0]]
        files=plan(families,modes,adapters)
        if ask and not args.offline and not args.source:
            opts=dict(auto="自动回退",hf="Hugging Face",mirror="HF Mirror",modelscope="魔搭优先，缺少的文件自动回退",custom="HF_ENDPOINT")
            args.source=choose(menu("模型下载源",opts,"auto"),opts,"auto",False)[0]
    if ask and not args.offline and not (args.models_only or args.engine_only) and not args.pip_source:
        args.pip_source=choose(menu("Python 软件源",PIP,"pypi"),PIP,"pypi",False)[0]
    args.pip_source=args.pip_source or "pypi"
    required=0
    for key in files:
        size=hw.LOCK[key]["size"]
        dst=ROOT/"models"/key
        existing=dst.is_file() and dst.stat().st_size==size
        print(f"{size/1e9:6.2f} GB", "待校验" if existing else "待安装",key)
        if not existing:
            required+=size
    reserve=0 if args.models_only else (1 if args.env_only else 5)*10**9
    free=shutil.disk_usage(ROOT).free
    print(f"所选模型合计 {sum(hw.LOCK[k]['size'] for k in files)/1e9:.2f} GB，按文件大小估计新增 {required/1e9:.2f} GB，磁盘可用 {free/1e9:.2f} GB。")
    print("已存在的文件也会核对 SHA-256。请阅读 INSTALL.md 中的上游许可。")
    if args.plan or (ask and input("开始安装？[y/N] ").strip().lower() not in ("y","yes")):
        return
    partial=sum(min(hw.LOCK[k]["size"],p.stat().st_size) for k in files
                if not (ROOT/"models"/k).exists() and (p:=ROOT/"models"/(k+".part")).is_file())
    if free < required-partial+reserve:
        raise RuntimeError("磁盘空间不足，建议减少模型选择或更换安装目录")
    if not (args.models_only or args.engine_only):
        environment(args)
    if not (args.models_only or args.env_only):
        engine(args)
    for key in files:
        item=hw.LOCK[key]
        fetch(ROOT/"models"/key,item["size"],item["sha256"],model_urls(item,args.source or "auto"),
              args.cache/"models"/key if args.cache else None,args.offline)
    print("所选安装步骤完成。完整安装后运行 start.bat 或 bash start.sh。")


if __name__=="__main__":
    try:
        main()
    except (OSError,RuntimeError,ValueError,subprocess.SubprocessError,EOFError) as exc:
        sys.exit("安装未完成："+str(exc))
