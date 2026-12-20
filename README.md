# 噼啪桌宠 · Pipa Pet

**简体中文** · [English](README.en.md) · [日本語](README.ja.md) · [Русский](README.ru.md)

一只住在桌面上的电气鼠。把鼠标放在噼啪身上，它会抬头张望，停留一会儿还能得到一个拥抱。忙的时候可以打开安静模式，让它在一旁打盹。

| 轻轻呼吸 | 双击回应 | 趴下睡觉 |
| :---: | :---: | :---: |
| ![待机时轻轻呼吸和眨眼](docs/preview/idle.gif) | ![噼啪开心地跳起来](docs/preview/happy.gif) | ![噼啪趴在前爪上熟睡](docs/preview/sleep.gif) |

## 一起来开发噼啪

希望有更多人一起把噼啪做得更生动。无论你擅长写代码、画画、做音效，还是单纯喜欢和桌宠互动，都欢迎加入。哪怕只是一段「这里看起来有点怪」的短录屏，也能帮我们找到问题。

- **噼啪会发出什么声音？** 目前还没有接入角色配音和动作音效。欢迎给轻跃、嗑坚果或打瞌睡录一段原创音效，也可以帮忙实现音效与动作同步、音量调节和静音功能。
- **想和噼啪怎么玩？** 目前嗑坚果和饿肚子只有动作表演。欢迎一起设计喂食互动，写几句气泡台词，或帮忙找出动画里的重影、跳帧和落地抖动。
- **在你的桌面上试一试。** 尤其欢迎多显示器、不同缩放比例和 macOS 上的测试反馈。也可以帮忙补充安装说明和常见问题。

有想法或遇到问题，欢迎[开一个 Issue](https://github.com/wang-again/pipa-pet/issues/new)。反馈问题时请写下系统版本、桌宠大小和复现步骤，录屏里记得遮住个人信息。已有改动可以直接[提交 Pull Request](https://github.com/wang-again/pipa-pet/compare)。如果贡献声音或美术素材，请注明来源，并确认可以按 [CC BY 4.0](LICENSE-ASSETS) 分享。

## 在 Windows 上运行

请先安装 Git 和 Node.js，推荐 Node.js 24。Electron 44 要求 Node.js 22.12.0 或以上。安装依赖和首次启动时请保持联网，首次启动会自动准备 Electron 运行程序。

```powershell
git clone https://github.com/wang-again/pipa-pet.git
cd pipa-pet/app
npm ci
npm start
```

桌宠会以透明窗口显示，默认大小为 60%。如果暂时找不到它，打开系统托盘里的噼啪菜单，选择「显示 / 隐藏」或「回到屏幕右下角」。退出可用托盘菜单或右键「设置 → 退出桌宠」。

<details>
<summary>首次启动时下载 Electron 超时</summary>

如果 `npm ci` 已完成，但启动时出现 `Downloading Electron binary...` 和 `fetch failed`，可在当前 PowerShell 窗口使用 npmmirror 镜像重试。以下命令在 `app/` 目录运行，只设置当前会话的环境变量，保留 Electron 安装器的校验。

```powershell
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_CUSTOM_DIR = "{{ version }}"
npm start
```

</details>

## 和噼啪互动

| 操作 | 效果 |
| --- | --- |
| 单击、双击 | 打招呼或开心轻跃。单击会短暂等待，以区分双击。 |
| 悬停 | 约半秒后好奇张望，停留 6 秒可以抱一抱。 |
| 拖动后松手 | 慢慢放下或快速抛出，落地前也可以重新抓起。 |
| 右键 → 日常互动 | 嗑坚果、抱抱、听歌等。进食类动作是表演，不会操作桌面文件。 |
| 右键 → 运动或技能 | 跑步、贴边攀爬、滑行、打滚、蓄电和冲刺等。 |
| 右键 → 睡觉 | 手动入睡后由点击或菜单唤醒。长时间没有互动时也会自动打盹，随后自行醒来。 |
| 右键 → 设置 | 调整大小、置顶、空白区域鼠标穿透、安静模式、自动陪听和开机自启。 |

安静模式会暂停自主活动、悬停回应和文字气泡，仍可手动互动。Windows 的自动陪听使用本机 PowerShell 读取系统媒体会话的播放状态，只向桌宠发送播放、暂停或停止信号。它不录音，也不播放音乐。不需要此功能时，可在设置中关闭「自动陪听」。

## 开发与构建

应用位于 [app](app) 目录，使用 Electron、JavaScript 和 Canvas。窗口位置、尺寸和偏好保存在 Electron 的本地用户数据目录。以下命令在 `app/` 执行。

```powershell
npm test
npm run pack
npm run dist:win
```

`pack` 生成未封装的应用目录，`dist:win` 构建 Windows x64 安装版和便携版，输出在 `app/release/`。仓库也保留 macOS 构建配置，本轮只在 Windows 上验证。

| 路径 | 用途 |
| --- | --- |
| [app/src/main.js](app/src/main.js) | 桌宠窗口、托盘、显示器适配及位置保存 |
| [app/src/renderer/config.json](app/src/renderer/config.json) | 帧率、循环次数、动作衔接、呼吸幅度和行为间隔 |
| [app/src/renderer/renderer.js](app/src/renderer/renderer.js) | 动画播放、透明区域命中与鼠标交互 |
| [app/assets/pet](app/assets/pet) | 每个动作按 `frame_000.png` 起始的 256×256 透明序列帧 |
| [app/assets/bubbles](app/assets/bubbles) | 按动作分类的中文台词 |
| [app/test](app/test) | Node.js 行为与窗口回归测试 |

### 检查动画

日常运行无需 Python。修改素材时，可在仓库根目录运行以下命令。最后一条会启动使用独立设置目录的 Electron 窗口，采集待机呼吸轮廓，结果写入 `app/.tmp/idle-breath-smoke/`。

```powershell
python -m pip install numpy Pillow opencv-python
python -X utf8 tools/verify_frames.py app
node .\app\node_modules\electron\cli.js tools/smoke-idle-breath.cjs
```

[循环选段](tools/find_loop.py)、[重建帧](tools/rebuild.py)和[去背景](tools/keying.py)工具可用于处理自己的素材。请先输出到临时目录，检查首尾接缝、脚底高度和透明边缘，再替换对应动作并同步配置。

## 素材来源

噼啪是本项目的原创角色。交互设计参考了糯糯桌宠，没有使用其角色图片、动画、音频或文案。部分角色参考图和动作视频使用 AI 辅助生成，包括豆包生成的素材。原片经选段、去背景、拆帧、定位和循环检查后接入应用。仓库提供运行所需的工程帧，不包含原始视频、第三方参考工程或个人工作记录。

## 许可

- 源代码与开发工具采用 [MIT 许可证](LICENSE)。
- 角色动画、图标、气泡台词与演示动图采用 [CC BY 4.0](LICENSE-ASSETS)。
