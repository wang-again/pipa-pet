# Pipa Pet · 噼啪桌宠

[简体中文](README.md) · **English** · [日本語](README.ja.md) · [Русский](README.ru.md)

Pipa is a little electric mouse who lives on your desktop. Hover over Pipa to get a curious glance. Stay a little longer for a hug. When you need to focus, turn on Quiet Mode and let Pipa nap nearby.

| A quiet breath | A double-click and a hop | Nap time |
| :---: | :---: | :---: |
| ![Pipa breathing gently and blinking](docs/preview/idle.gif) | ![Pipa hopping for joy](docs/preview/happy.gif) | ![Pipa asleep with head resting on front paws](docs/preview/sleep.gif) |

## Help us build Pipa

We’d love to have more people working on Pipa. Whether you write code, draw, make sounds, or just enjoy desktop pets, you’re welcome here. Even a few seconds of screen recording can help us spot a glitch.

- **What does Pipa sound like?** Pipa has no voice or sound effects yet. Try recording an original sound for a hop, a crunchy nut, or a sleepy sigh. You can also help us sync sounds to the animation or add volume and mute controls.
- **How would you play with Pipa?** For now, hunger and eating nuts are just animations. Help design a feeding interaction, write a line for a speech bubble, or point out ghosting, skipped frames, or a shaky landing.
- **Try Pipa on your desktop.** We’d especially appreciate feedback from people using multiple monitors, different display scaling settings, or macOS. You can also improve the setup instructions or document a common fix.

[Open an issue](https://github.com/wang-again/pipa-pet/issues/new) to share an idea or report a bug. For bugs, include your OS version, Pipa’s size setting, and steps to reproduce the problem. Hide any personal information in recordings. If you already have a change ready, [open a pull request](https://github.com/wang-again/pipa-pet/compare). For artwork and sounds, credit the source and make sure you can share the work under [CC BY 4.0](LICENSE-ASSETS).

## Run on Windows

Install Git and Node.js first. We recommend Node.js 24. Electron 44 requires Node.js 22.12.0 or later. Stay online while installing dependencies and starting the app for the first time so it can download Electron.

```powershell
git clone https://github.com/wang-again/pipa-pet.git
cd pipa-pet/app
npm ci
npm start
```

Pipa appears in a transparent window at 60% size by default. **The menus and speech bubbles are currently in Chinese.** This guide shows the labels you’ll see on screen alongside their English translations.

If you lose sight of Pipa, open the system tray menu and choose **显示 / 隐藏** (Show / Hide) or **回到屏幕右下角** (Return to the bottom-right corner). To quit, choose **退出** (Quit) in the tray menu or right-click Pipa and choose **设置 → 退出桌宠** (Settings → Quit).

<details>
<summary>Electron download times out on first launch</summary>

If `npm ci` succeeded but startup shows `Downloading Electron binary...` followed by `fetch failed`, try downloading Electron via npmmirror. Run these commands from `app/` in the same PowerShell window. The environment variables apply only to this session. The Electron installer still verifies the download.

```powershell
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_CUSTOM_DIR = "{{ version }}"
npm start
```

</details>

## Interact with Pipa

| Action | What happens |
| --- | --- |
| Click or double-click | Pipa greets you or hops for joy. There’s a short delay after a single click to allow for a second one. |
| Hover | Pipa looks around after about half a second. Stay for six seconds to get a hug. |
| Drag and release | Put Pipa down gently or give Pipa a quick toss. You can catch Pipa again before landing. |
| Right-click → 日常互动 (Interactions) | Crack a nut, get a hug, or listen to music together. The eating animations leave your desktop files untouched. |
| Right-click → 运动 (Movement) or 技能 (Skills) | Run, climb along the edge of the screen, slide, roll, charge up, or dash. |
| Right-click → 睡觉 (Sleep) | If you put Pipa to bed, wake Pipa with a click or the menu. After a long stretch without interaction, Pipa may also nap and wake up independently. |
| Right-click → 设置 (Settings) | Adjust Pipa’s size, keep the window on top (窗口置顶), let clicks pass through empty areas (空白区域鼠标穿透), or launch at startup (开机自启). You’ll also find Quiet Mode and automatic listening here. |

**安静模式** (Quiet Mode) pauses spontaneous activities, hover reactions, and speech bubbles. You can still interact with Pipa directly.

On Windows, **自动陪听** (Automatic listening) uses PowerShell locally to check the system media session. Pipa receives only the playback state (playing, paused, or stopped). It doesn’t record audio or play music. You can turn it off in **设置** (Settings).

## Development and builds

The app lives in [app](app) and uses Electron, JavaScript, and Canvas. Electron stores the window position, size, and preferences in its local user data directory. Run these commands from `app/`.

```powershell
npm test
npm run pack
npm run dist:win
```

`pack` creates an unpacked application directory. `dist:win` builds a Windows x64 installer and a portable version in `app/release/`. The repository also includes a macOS build configuration. We tested this version on Windows only.

| Path | What you’ll find |
| --- | --- |
| [app/src/main.js](app/src/main.js) | Pet window, system tray, display handling, and saved position |
| [app/src/renderer/config.json](app/src/renderer/config.json) | Frame rates, loop counts, transitions, breathing amplitude, and time between activities |
| [app/src/renderer/renderer.js](app/src/renderer/renderer.js) | Animation playback, hit testing for transparent areas, and mouse input |
| [app/assets/pet](app/assets/pet) | Transparent 256×256 PNG sequences, starting at `frame_000.png` for each action |
| [app/assets/bubbles](app/assets/bubbles) | Chinese speech bubble text grouped by action |
| [app/test](app/test) | Node.js regression tests for behavior and window management |

### Check animations

You can run Pipa without Python. To check animation assets, install Python and run these commands from the repository root. The last command opens an Electron window with a separate profile, measures Pipa’s outline during idle breathing, and writes the results to `app/.tmp/idle-breath-smoke/`.

```powershell
python -m pip install numpy Pillow opencv-python
python -X utf8 tools/verify_frames.py app
node .\app\node_modules\electron\cli.js tools/smoke-idle-breath.cjs
```

When working with your own footage, you can [find a loop](tools/find_loop.py), [rebuild the frames](tools/rebuild.py), and [remove the background](tools/keying.py). Export to a temporary directory first. Check the loop seam, the height of the feet, and the transparent edges before replacing the animation and updating its configuration.

## Artwork and sources

Pipa is an original character created for this project. The interaction design draws inspiration from 糯糯桌宠 (Nuonuo), without using its character art, animations, audio, or text. Some reference images and motion clips were created with AI tools, including Doubao (豆包). We selected clips, removed backgrounds, extracted and aligned frames, and checked the loops before integrating them. The repository contains the frames needed to run Pipa. Raw footage, third-party reference projects, and personal work notes are excluded.

## Licenses

- Source code and development tools use the [MIT License](LICENSE).
- Character animations, icons, speech bubble text, and preview GIFs use [CC BY 4.0](LICENSE-ASSETS).
