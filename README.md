[English](README.en.md) | 中文
# DSH for Android

把官方 [DeepSeek Harness](https://www.npmjs.com/package/@deepseek-ai/dsh)（下称 DSH）移植并封装成**独立 Android 应用**。

本项目做的是**移植与封装**：内嵌一套可在 Android 应用沙箱里运行的 Node 运行时，让上游 DSH 的 Web 界面与 agent 能力在手机上直接可用；在此之上补了一整套 Android 侧的设备控制、文件桥接、外观与自更新能力。

装一个 APK 就能用：不需要 Termux、不需要 proot、不需要 root、不需要电脑。

> **状态**：可用。已在 Android 17 设备上验证（页面加载、会话、图片上传、插件加载、文件读写、截屏与点按）。
> **代价**：`targetSdk` 只能是 28，因此**无法上架 Google Play**。原因见 [docs/PITFALLS.md](docs/PITFALLS.md)。

| 版本（取自 `VERSION`） | |
|---|---|
| 本项目 | **1.0.24**（`versionCode` 10024） |
| 内嵌 DSH | **0.2.1-rc.2** |
| `versionName` | `1.0.24+dsh.0.2.1-rc.2` |
| 构建产物 | `DSH-Android-v1.0.24-dsh0.2.1-rc.2.apk`（约 234 MB，解压后运行时约 600 MB） |

---

## 1. 项目简介

官方 DSH 是运行在桌面 Linux/macOS 上的 Node 应用。Android 上没有 glibc，普通 app 也无法 fork 出子进程执行任意二进制，所以"把 DSH 原样装上去"并不成立。

本项目的做法是：

1. 用 **Termux 的 bionic 构建**（node / bash / ripgrep + 必需动态库）作为运行时——它是唯一能在 Android 应用沙箱里真正执行 JavaScript 的一种；
2. 把运行时和 `@deepseek-ai/dsh` 及其依赖打成 `assets/runtime.tar.gz` 塞进 APK；
3. 应用启动时把它解包到私有目录，再以子进程方式拉起 `dsh web`；
4. 用一个 WebView 承载上游的 Web 界面，并在 Java 侧补齐 DSH 在 Android 上缺失的能力（文件选择、分享打开、截图与手势、语音、自更新）。

**分工边界**（这一点很重要）：

| 层 | 谁做的 | 在本项目里的形态 |
|---|---|---|
| DSH 本体（agent、会话、工具、Web UI） | 上游 DeepSeek，MIT | 原样内嵌，不改其产品功能 |
| Node / bash / coreutils 等运行时 | Termux 构建，各自许可 | 原样内嵌 |
| Android 移植与封装（基础） | **[yhm080315-sudo/dsh-android](https://github.com/yhm080315-sudo/dsh-android)**，MIT | 14 个 Java 类、`docs/PITFALLS.md`、`docs/SHIZUKU.md`、`THIRD-PARTY.md`，本仓库逐字沿用 |
| **本 fork 的新增与改动** | **本仓库维护者** | 见下方「与上游的关系」 |
| 手机端界面布局、识屏操作等插件 | 第三方或本项目，见第 13 节 | 随载荷分发，源码不在本仓库 |

> 本项目**不重新实现** DSH 的 agent、会话管理或工具系统，也不把这些上游能力算作本项目的贡献。

**与上游的关系（fork）**

本项目是 **[yhm080315-sudo/dsh-android](https://github.com/yhm080315-sudo/dsh-android)（MIT）的 fork**（分叉），不是从零开始的项目。

- **上游**：最初的 DSH-for-Android 打包方案，14 个 Java 类与 `docs/PITFALLS.md`、`docs/SHIZUKU.md`、`THIRD-PARTY.md` 均来自上游，本仓库**逐字沿用**
- **本 fork 新增**：`SplashView`（启动动画）、`SessionFilesBridge`（会话文件面板）、`WebContract`（页面契约）、`app/assets/ui-default.js` / `ui-default.css`（移动端 UI 改造）、启动动画字体与图片、`dsh-deephand-preview` 插件、sherpa-onnx 语音运行时与 `dsh-speech-sherpa` 插件
- **本 fork 修改**：`MainActivity`（+35 KB）、`NodeServer`（+3 KB）、`patches/apply-payload-patches.sh`（+3.5 KB）、`scripts/build-app.sh`
- **版本对照**：本仓库 `VERSION` 为 **1.0.24 / 内嵌 DSH 0.2.1-rc.2**；上游已发布到 **v1.0.26 / DSH 0.2.2-rc.5**，即本 fork 基于较早的上游版本

**版本策略（不追上游）**

本项目基于上游 DSH Android **v1.0.24** 开发。为保持当前 Android 运行环境及移植方案的稳定性，**暂不主动同步上游后续版本**。必要的安全修复和兼容性修复将根据实际情况选择性引入。

具体含义：

- **不追版本**：上游 v1.0.25、v1.0.26 的变更不会自动合入；本仓库的内嵌 DSH 固定为 0.2.1-rc.2
- **选择性引入**：出现安全漏洞或已在真机复现的兼容性问题时，会单独评估并合入对应修复
- **差异会累积**：与上游的分歧随时间增大，不建议把本仓库与上游当作可互换的两个发行版
- **想跟新版**：直接用上游仓库的发行版；本仓库的定位是「基于 v1.0.24 的稳定分支 + 本 fork 的界面与语音改造」

- **上游有、本仓库没有**：`dsh-attachment-maintenance` 插件；上游的 `dsh-speech-sherpa` 为 0.1.2，本仓库为 0.1.1

MIT 要求保留原版权声明：`LICENSE` 中的 `Copyright (c) 2026 DSH for Android contributors` 与上游一致，未做修改。上游作者与仓库见第 14 节致谢。

---

## 2. 核心功能

### 2.1 聊天与工作模式分离

同一个 App 里有两套工作方式，互不干扰：

| 模式 | 面向 | 带上什么 |
|---|---|---|
| **Chat（对话模式）** | 日常聊天、问答 | 聊天、联网搜索、长期记忆 |
| **Work（工作模式）** | 写代码、改文件、跑命令 | 启用 Shell、文件操作等工作工具 |

**要解决的问题**：普通聊天时意外触发了命令行或文件改动。

实现上分两层：

- **会话目录分离**：Chat 模式的会话落在 `~/.dsh-chat`，工作模式的会话落在用户选定的工作区目录（`NodeServer.java`），两者不共享目录
- **界面层按模式显隐**：只有「工作模式且状态稳定」时才显示文件夹按钮与工作区胶囊；对话模式下隐藏（`app/assets/ui-default.js`）。模式切换时站点会先渲染一版旧数据，所以加了一个 350 ms 的稳定窗口，避免控件闪动

### 2.2 长期记忆系统（可选接入，独立项目）

记忆引擎是**[独立项目 tan-memory](https://github.com/heenljy/tan-memory)**，**不内置于本 App**，也**不随 APK 分发**。

- 以**插件**形式装入：把它的 tgz 放进 `/sdcard/DSH/plugins/`，重启应用即接入
- 接入后与 DSH 原有能力结合：记忆通过系统提示进入上下文，检索走 `memory_search` / `memory_recall` 等工具，管理页在 `/memory`
- 与模式分离配合使用：Chat 模式下长期记忆价值最大，Work 模式下则以代码与文件上下文为主
- 界面层已为它预留了记忆面板的挂载点（`/memory?embed=1`）；**没装插件时这个面板不存在**

> 因此：**装了记忆插件 ≠ App 自带记忆**。这两件事在 README 里分开写，也请在别处这样引用。

### 2.3 客户端与体验改造

- **UI 改造**：`app/assets/ui-default.js` / `ui-default.css` 对上游 Web UI 做移动端改造——安全区适配、模式感知的控件显隐、侧栏与头部布局、预览面板返回键跟随真实头高
- **Android 适配**：WebView 承载、`<input type=file>` 接系统选择器、产出文件「用其他应用打开」、解包后执行（targetSdk 28 的由来）、bionic 运行时替换
- **启动动画**：原生 `SplashView` 像素鲸鱼 + 解包进度 + 连接状态；控制台配色与背景图可改（`/sdcard/DSH/launcher/theme.conf`）
- **本地语音能力**：`SpeechBridge` + sherpa-onnx + SenseVoiceSmall，本机识别，不联网、不产生调用费

### 2.4 角色卡功能（后续更新）

**规划中，尚未包含在 1.0.24 里。** 本节预留给后续版本，当前发布的 APK 不具备该功能。

### 2.5 移植与运行时（本项目的基础工作）

- 内嵌 bionic 运行时（Node、bash、ripgrep、核心工具链），APK 自包含
- 启动时解包到私有目录并以子进程运行 `dsh web`；升级时用「改名挪走」而非原地删除，避免 `EACCES` 卡死
- 设备控制（截屏/点按/滑动/输入/OCR）、诊断口、可选自更新见后续章节
- `patches/` 维护十余处针对 bionic 与 Android 沙箱的负载补丁；`scripts/check-tag.sh` 做发布前机械校验

## 3. 产品截图

启动时的原生控制台（解包与连接进度）：

![启动控制台](docs/images/01-splash.jpg)

侧栏：会话、插件、自动化任务、工作区：

![侧栏](docs/images/02-sidebar.jpg)

首页（工作模式）：

![首页-工作模式](docs/images/03-home-work-mode.jpg)

首页（对话模式）：

![首页-对话模式](docs/images/04-home-chat-mode.jpg)

---

## 4. 技术架构

```
┌─────────────────────────────────────────────────────────┐
│ MainActivity                                            │
│  ├─ 日志面板 / 控制按钮 / WebView 宿主                  │
│  ├─ LauncherTheme    控制台配色 + 背景图（读 /sdcard）  │
│  ├─ onShowFileChooser → 系统选择器 → 暂存 → 回传页面    │
│  └─ onConsoleMessage → 浏览器控制台并入应用日志         │
├─────────────────────────────────────────────────────────┤
│ NodeServer（前台服务）                                  │
│  ├─ prepare()        解包负载（旧树改名挪走）           │
│  ├─ prepareProfile() 建立 profile 的 node_modules 视图  │
│  ├─ 拉起 dsh web，stdout/stderr 镜像到 /sdcard 日志     │
│  ├─ restoreUserState() / backupUserState() 凭据与 profile 镜像 │
│  └─ 环境变量：PATH / HOME / TMPDIR / LD_LIBRARY_PATH …  │
├─────────────────────────────────────────────────────────┤
│ 设备与文件桥                                            │
│  ├─ DeviceServer / DeviceShell   127.0.0.1 设备控制     │
│  ├─ DshAccessibilityService      无障碍手势与读屏       │
│  ├─ ScreenProjection             MediaProjection 截屏   │
│  ├─ FileBridge / SessionFilesBridge  会话产出文件       │
│  ├─ SpeechBridge                 ASR（sherpa-onnx）     │
│  └─ DiagnosticServer             只读状态口             │
├─────────────────────────────────────────────────────────┤
│ TarExtractor   手写 tar 解析（PAX / GNU 长名）          │
│ SelfUpdater / UpdateProvider   可选自更新               │
│ RuntimeProbe / WebContract     运行时与页面契约检查     │
└─────────────────────────────────────────────────────────┘
          ↓ 内嵌负载 assets/runtime.tar.gz
   usr/bin/{node,bash,rg,…}        bionic 二进制
   dsh/node_modules/@deepseek-ai/… 上游 DSH 及依赖
   dsh/node_modules/<第三方插件>    见第 13 节
```

**启动流程**：解包负载 → 建立 profile 的 `node_modules` 视图 → 侧载 `/sdcard/DSH/plugins/*.tgz` → 拉起 `dsh web` → 轮询页面直到客户端插件图注入完成 → 挂上 WebView。

---

## 5. Android 设备控制能力

`screencap` / `input` 这类命令普通应用调不到。`DeviceShell` **按操作类型**选后端，而不是全局一条通道：

| 顺序 | 通道 | 用户要做什么 | 能做什么 |
|---|---|---|---|
| 1 | **无障碍 + 投屏** | 开无障碍，授权一次投屏 | 点按 ✓ 滑动 ✓ 输入 ✓ 读界面 ✓ 截图 ✓ |
| 2 | **Shizuku** | 装 Shizuku，允许一次 | 同上 + 任意 shell 命令 |
| 3 | **root** | 已有 root | 全部 |
| — | 都没有 | — | 返回 `NO_PRIVILEGE`，并列出上面三条路径 |

- **投屏授权在进程重启后失效**（系统单次令牌语义），重新授权即可
- **无障碍做不了截图**，所以 capture 第一顺位是 MediaProjection
- 未授权**不会静默失败**，错误里直接给出四条开启路径
- 三条通道实现同一个 `Backend` 接口，加通道只加一个类加一行路由

详见 [docs/SHIZUKU.md](docs/SHIZUKU.md)。

---

## 6. 安装与使用

从 Releases 下载 APK 直接安装（需允许「安装未知来源应用」）。

- 首次启动会解包运行时，约 6 秒
- 数据放在应用私有目录：`files/home/.dsh/`（会话、附件、凭据）与 `files/runtime/`（运行时）
- 升级安装不丢数据；**装过官方 APK 的机器无法用自建 APK 覆盖**（签名不同，需先卸载，会清空数据）
- 插件放在 `/sdcard/DSH/plugins/*.tgz`，重启应用即装入
- 启动控制台外观：编辑 `/sdcard/DSH/launcher/theme.conf`，下次启动生效（见 [docs/APPEARANCE.md](docs/APPEARANCE.md)）

---

## 7. 插件与扩展

DSH 的插件机制原样可用。两条入口：

1. **侧载**：把 npm tarball 丢进 `/sdcard/DSH/plugins/`，重启应用
2. **第三方插件市场**：App 内「插件」页，走上游的插件机制

插件装在 `files/home/.dsh/profiles/web/node_modules`（**真目录**，位于用户数据区）；运行时包用符号链接挂进去，所以替换运行时不影响已装插件。

**关于记忆能力**：记忆系统（[tan-memory](https://github.com/heenljy/tan-memory)，原 `dsh-memory`）是**与本 App 分离的独立项目**，不属于 App 内置功能，也不随 APK 分发。需要时按它自己的说明打成一个 tgz 放进 `/sdcard/DSH/plugins/` 即可接入。

装任何插件前请先确认它的许可——**部分插件禁止商用或不许再分发**。

---

## 8. 开发环境与构建

**前置**

- Linux 构建机（x86_64 / aarch64）
- JDK 21
- `android-sdk/build-tools/29.0.3`（`aapt2` / `zipalign` / `apksigner`）
- **D8**（R8 发行包里的 `r8.jar`；dx 编不了 Shizuku 的 invokedynamic）
- Android platform jar（**API 30**）
- Node.js（`install-dsh.sh` 拉包用）
- Termux 的 bionic 产物（作为运行时来源，路径用 `TERMUX_PREFIX` 指定）

**不需要 Gradle**：构建是 `aapt2 → javac → D8 → zipalign → apksigner` 的手工流水线。

```bash
bash scripts/install-dsh.sh            # 1. 拉 @deepseek-ai/dsh 到 bionic-dsh/
bash scripts/fetch-sherpa.sh           # 2. 取语音运行时（app/libs、app/jni/lib）
bash patches/apply-payload-patches.sh  # 3. 给负载打 Android 适配补丁
bash scripts/stage-bionic-assets.sh    # 4. 组装内嵌运行时到 app/asset-stage/
bash scripts/build-app.sh              # 5. 出 APK（首次生成 keystore.jks）
bash scripts/check-tag.sh              # 发布前机械校验
```

- 版本号只有一个来源：仓库根目录 **`VERSION`**（`APP_VERSION` / `APP_VERSION_CODE` / `DSH_VERSION`），脚本、manifest、APK 名与日志都从它读
- 签名：`scripts/build-app.sh` 首次运行生成 `keystore.jks` 与密码文件，**仓库不提交**（`.gitignore` 已排除）；丢了就无法覆盖升级
- `app/libs/*.jar`、`app/jni/lib/` 是 `fetch-sherpa.sh` 解出的预编译依赖，同样不提交

> ⚠️ **构建可复现性的已知缺口**：`install-dsh.sh` 只安装 `@deepseek-ai/dsh`，**不会**安装载荷里实际存在的两个第三方插件（`dsh-screen-operate`、`dsh-web-mobile`，见第 13 节）。按当前脚本构建出的载荷不含这两个插件，需要自行把它们装入 `bionic-dsh/node_modules` 才能与已发布 APK 对齐。版本与来源见第 13 节。

---

## 9. 技术设计与平台适配

### 为什么是 bionic，不是 glibc 或 musl

Android 的 seccomp 过滤器会杀掉一切在启动时注册 `rseq` 的运行时：

| 运行时 | 结果 |
|---|---|
| glibc（静态/动态） | `exit=159`（128+SIGSYS），完全无法启动 |
| musl | `--version` 能跑，执行 JS 立刻 159 |
| **bionic（Termux 构建）** | ✅ 正常 |

### 为什么 targetSdk 是 28

Android 10+ 的 W^X 禁止应用执行自己写出来的文件，而本方案正是「解包到应用目录再执行」。`targetSdk ≤ 28` 是唯一无需 root 的合法绕法。代价是无法上架 Google Play——这是方案自带的取舍，不是可修的 bug。

### 为什么清场用「改名挪走」

升级时负载整个替换。旧树里可能有 root 拥有的文件，应用既改不动也删不掉，原地删除会静默失败，然后解包卡在某个文件上报 `EACCES`。重命名只需要父目录的写权限。

### 为什么不做续传

检查点只对写出它的那份压缩包有效；换一个包续传读到的是垃圾，且会在同一文件上反复失败。现在每次从空树重新解包（约 6 秒）。

### 平台坑清单

**这是整条技术路线最有价值的部分，由上游整理、本仓库沿用以保持单一事实来源**，完整版见 **[docs/PITFALLS.md](docs/PITFALLS.md)**（含现象、根因、验证方式与修法）：

- glibc / musl / bionic 的 seccomp 差异（含 `tsys.bin` 系统调用排查工具）
- `flock` 不被支持 → 单进程环境下的正确降级
- `link()` 被拒 → 原子发布必须用「锁 + rename」，不能用 `copyFile`
- 目录 `fsync` 一路 sync 到根 → `EACCES`
- `sharp` 等原生图像库无法加载 → 纯 JS 头部解析替代
- WebView 默认不处理 `<input type=file>`，且必须回传结果否则永久卡住
- 老 WebView 内核（< Chrome 100）缺 `Promise.withResolvers` / `AbortSignal.any`，客户端在 import 阶段就死 → 注入内联 polyfill
- `dx` 会静默丢弃含新版 API 引用的整个类（编译成功 ≠ 代码进包）
- 客户端插件图为空 → 页面只有 3709 字节

### 与其它移动端方案的关系

|  | 容器派（proot + glibc rootfs） | 本项目（Termux bionic） |
|---|---|---|
| 做法 | proot + 完整发行版 | bionic 二进制裸跑 |
| 装新东西 | `apt install` | 自己编 bionic 版或折进负载 |
| 体积 | 一整个发行版 | 只带用得到的二进制 |
| 跟上游升级 | 换 rootfs，成本低 | **每次上游改动都要重打补丁** |

**本项目把成本从「运行时」挪到了「维护」**：负载里有十余处补丁，上游一改就要重新定位、重打、重验。

---

## 10. 已知限制

| 限制 | 说明 |
|---|---|
| 无 iOS | iOS 不允许 fork/exec，方案前提不成立 |
| 无法上架 Play | 见 targetSdk 28 |
| APK 很大 | 约 234 MB（内嵌整个 Node 运行时，解压后约 600 MB） |
| 原生模块 | 任何依赖预编译 `.node` 的 npm 包都没有 Android 版本 |
| 首次启动慢 | 解包约 6 秒（一次性） |
| 只在单台设备验证 | 目前仅在 Android 17 设备上跑通 |
| 构建不可完全复现 | 见第 8 节的缺口：两个第三方插件不由脚本安装 |
| 补丁是持续成本 | 上游改动相关代码后需重新适配 |

---

## 11. 安全与隐私

**凭据镜像（重要）**

应用会把三个文件镜像到共享存储 `/sdcard/DSH/.dsh-state/`，为的是卸载重装后不必重填：

- `.credentials.yaml`（API Key）
- `profiles/web/cordis.patch.yml`
- `profiles/web/package.json`

**代价**：该目录在共享存储上，其他持有存储权限的应用可以读到。代码里会尝试 `chmod 600`，但 FUSE 上的模式是装饰性的——展示的模式不是访问控制。

**关闭方式**（镜像每次启动都会重建，只删目录没用）：

```bash
mkdir -p /sdcard/DSH/.dsh-state && touch /sdcard/DSH/.dsh-state/NO-BACKUP
```

有该文件时 `backupUserState()` / `restoreUserState()` 都会直接 return，既不镜像也不恢复；代价是重装后需重填 API Key。删掉该文件即恢复。

**其它**

- 管理/设备/诊断服务都只绑 `127.0.0.1`；设备控制有参数白名单
- 记忆文件与插件都在应用私有目录；只有上面三个被镜像
- 记忆内容会随系统提示进入模型请求，宿主用远程模型时这部分会离开设备
- 缺失权限时不静默失败，直接报出开启路径

---

## 12. 开源许可

- **本项目的自有代码**（`app/`、`scripts/`、`patches/`、`tools/`、`docs/`）：**MIT**，见 [LICENSE](LICENSE)
- **内嵌的上游 DSH**（`@deepseek-ai/dsh` 及其依赖，约 568 个包目录）：MIT，版权归上游，**本项目不改变其许可**
- **内嵌的 Termux 二进制**：各自许可，含 **GPL** 组件（coreutils、bash、busybox）；把 GPL 二进制打进 APK 属于分发，需提供对应源码（Termux 构建版本，不是上游原始版本）

`LICENSE` 只覆盖本项目自有代码，**不覆盖**内嵌的第三方组件与第三方插件。

---

## 13. 第三方声明

完整清单与义务见 [THIRD-PARTY.md](THIRD-PARTY.md)；随载荷进包的全文声明在 `payload/THIRD-PARTY-NOTICES.md`（装好后位于 `files/runtime/THIRD-PARTY-NOTICES.md`，诊断页 `http://127.0.0.1:3097/` 也会打印）。

**APK 载荷里实际包含的插件**（源码不在本仓库）：

| 插件 | 版本 | 许可 | 说明 |
|---|---|---|---|
| `dsh-screen-operate` | 0.1.5 | **未声明** | 本机识屏与操作，App 的核心功能之一。`package.json` 无 `license` 字段，包内无 `LICENSE`。0.1.4 基线来自上游分发的 APK 载荷，从未以源码形式公开 |
| `dsh-web-mobile` | 3.0.5 | **MIT** | 手机端界面布局（作者 mexiaosh）。MIT 全文随包 |
| `dsh-deephand-preview` | 0.3.3 | 本项目自有 | 侧栏文件预览与会话产出文件面板。**源码不在本仓库**，以预打包 tgz 形式放在 `app/assets/plugins/` |
| `dsh-speech-sherpa` | 0.1.1 | 本项目自有 | 本机语音识别（sherpa-onnx + SenseVoiceSmall）。源码在 `plugins/dsh-speech-sherpa/`，其 `package.json` 未声明 `license` 字段 |

**关于 `dsh-screen-operate` 的许可**：本仓库对它的处理**与上游一致**——上游的 `THIRD-PARTY.md` / `README.md` 同样把它标注为「未声明 —— 许可待作者确认」，本 fork **原样沿用该表述与处理方式**，未做任何更强的许可主张。

具体口径：

- 它是**上游载荷里就有的插件**，本 fork 未改动其许可状态，也未取得额外授权
- 本项目**不对它声明 MIT**，**不把它纳入 `LICENSE` 覆盖范围**；`LICENSE` 只覆盖本 fork 自有代码
- 它随 APK 以**上游原有的形式**分发，与上游的分发口径相同
- 需要单独使用或再分发该插件，请联系其作者
- **权利人异议通道**：如果你是 `dsh-screen-operate` 的权利人，认为它不应随本 APK 分发，请在 [Issues](https://github.com/heenljy/dsh-android/issues) 提出，我会在下一个版本把它从载荷中移除

早期版本还曾带过 `dsh-skin-whale-fantasy`（`CC-BY-NC-SA-4.0`，禁止商用且具传染性，不能随包分发）、`dsh-boot-animation`、`dsh-pro-mode-splash`，现已从载荷移除；升级时应用会清掉 profile 配置里遗留的对应行。

---

## 14. 致谢

- [DeepSeek Harness](https://www.npmjs.com/package/@deepseek-ai/dsh) —— 被移植的上游本体（MIT）
- [Termux](https://termux.dev) —— 提供了唯一能在 Android 应用沙箱内存活的 bionic 运行时
- **[yhm080315-sudo/dsh-android](https://github.com/yhm080315-sudo/dsh-android)（MIT）—— 本项目的上游，本项目是它的 fork**：最初的 DSH-for-Android 打包方案；本仓库的 14 个 Java 类与 `PITFALLS.md` / `SHIZUKU.md` / `THIRD-PARTY.md` 均来自这里；`dsh-screen-operate` 0.1.4 基线同样源自它分发的载荷
- [dsh-web-mobile](https://www.npmjs.com/package/dsh-web-mobile)（作者 mexiaosh，MIT）—— 手机端界面适配
- [Shizuku](https://shizuku.rikka.app)（Apache-2.0）—— 免 root 的 shell 通道
- [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) —— 本机语音识别运行时
- [xAI grok-build](https://github.com/xai-org/grok-build)、[PhoneBuddy SDK](https://github.com/APUS-AI-Lab/PhoneBuddySDK) —— 移动端 agent 引擎的另一条路线（纯 Rust、零子进程），取舍与本项目相反，值得对比阅读
