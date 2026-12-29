# DrawAI

**Draw, animate and edit video with AI in DeepSeek Harness or the standalone DrawAI Studio preview.**

[中文](README.md) · [Try the editable poster](https://fourzkw.github.io/dsh-drawai/en/) · [Watch the 24-second tour](https://fourzkw.github.io/dsh-drawai/en/#tour) · [Browse 15 films](https://fourzkw.github.io/dsh-drawai/styles/)

[![A coffee shop poster in the DrawAI canvas](https://fourzkw.github.io/dsh-drawai/tour.jpg)](https://fourzkw.github.io/dsh-drawai/en/#tour)

DrawAI gives you and the assistant the same editable project. Change the discount on a poster by hand, then ask AI to emphasize only the new text. In the video editor, you can move a cut, adjust a caption or change one scene and keep editing together.

## Language

The DSH plugin and standalone Studio support English and Simplified Chinese in this source build. Choose **English**, **简体中文** or **Auto** in the top bar. Auto follows the DSH display language when available, then the browser language. Unsupported browser languages fall back to Chinese.

The choice applies immediately to the canvas, project library, learning center and video editor. Switching languages leaves project names, text, captions and media untouched. DSH remembers the choice in the browser profile. Studio saves it in its local data directory across restarts. In a read-only Studio session the choice lasts for that session.

Agent tools are registered when the host starts. To use English tool and parameter descriptions, set `DRAWAI_LOCALE=en` before launching DSH or Studio and restart any running host. Tool names and arguments stay the same. The full guide and some diagnostics are in Chinese. The [English home page](https://fourzkw.github.io/dsh-drawai/en/) includes a subtitled tour and starter prompts.

## Install the DSH plugin

**Using DSH 0.4?** Install or update to DrawAI `0.6.0` or later. We verified sidebar access, canvas reads and writes, and live updates on DSH Web `0.4.0-rc.1` and `0.3.0-rc.5`. The plugin also accepts `0.4.x` releases, but we haven't tested the final `0.4.0` release yet.

Install and launch [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). Run the command for **one** profile in a terminal.

**Desktop**

```powershell
dsh plugin --profile desktop add dsh-drawai@latest
```

**Web** (`dsh web`)

```powershell
dsh plugin --profile web add dsh-drawai@latest
```

Fully quit and restart the host. Open a session and select **DrawAI 画布** in the right sidebar. If it is missing, check the profile you installed to. For updates, replace `add` with `update`. The supported ranges for DSH 0.1, 0.2 and 0.3 remain unchanged. See `engines.dsh` in [package.json](package.json) for details.

## Try DrawAI Studio on Windows

The standalone workspace is available as a local preview on the `develop` branch. The `@latest` commands above install the published DSH plugin. For the preview, install Node.js 22 and Chrome or Edge, check out `develop`, and run these commands from the repository root.

```powershell
npm ci
npm run build
npm run studio
```

Studio and the DSH plugin (version `0.6.0` or later) can open the same project under the same local user account. Choose **文件 → 打开…** to search the library or **文件 → 打开工作区文件…** to open a workspace file. You can give Codex permission to propose edits for a single clip, compare frames with the original, then choose which changes to keep.

Run `npm run agent -- doctor` to check the browser, FFmpeg and local assets. For setup details, see the [Windows preview guide](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/studio-preview.md) and [0.6.0 release notes](https://github.com/fourzkw/dsh-drawai/blob/v0.6.0/docs/release.md) in Chinese.

## Try a project

On hosts with global panels, open **DrawAI → 学习中心** in the left sidebar. Pick a lesson and select **开始实战** to create a separate practice file. Send the prompt in your current chat. You can also start with **文件 → 新建画布…** on the canvas.

### Make a coffee shop poster

```text
Use DrawAI to make a portrait poster on a warm ivory background.
Draw mountains and a coffee cup. Put “Mountain Coffee”, “Opens Saturday”
and “Second cup half price” in three separate editable text nodes.
```

Double-click the offer and change it to “20% off everything”. Select it and ask AI to read the current canvas, enlarge the selected text by 20% and make it burnt orange. Export an SVG or PNG from **导出**.

### Animate the logo

Ask AI to check `motion_setup` status and prepare the missing video runtime and FFmpeg components. The first download can take several hundred MB. Drawing alone skips this step.

```text
Make a silent six-second landscape intro in DrawAI. Draw a mountain ridge
that becomes a coffee cup rim, then animate the steam. Hold the shop name
for the last second. Show a preview and keep the editable project.
```

### Edit footage

Put at least two clips in a workspace folder called `footage/`. Start with a shot list.

```text
Review footage/ and suggest an opening, middle and ending for an 8–12 second
café short. List filenames and timecodes. Wait for my approval before
assembling the rough cut in DrawAI. Keep the original audio.
```

Open **剪辑工作台** from the canvas toolbar to edit the timeline. Export an MP4 or a multitrack Jianying draft. Procedural scenes and transitions are rendered to clips, so keep your DrawAI project for later revisions.

[![DrawAI learning center and coffee shop exercises](https://fourzkw.github.io/dsh-drawai/styles/guide/media/creator.jpg)](https://fourzkw.github.io/dsh-drawai/en/#learn)

In the DSH plugin or Studio, open **More → Export settings** in the video editor. Choose 1080p, 4K or 8K, 30, 60 or 120 fps, and 8-bit or 10-bit H.264, H.265 or AV1. The exporter drops or repeats frames to preserve timing. Cuts and audio stay in place. A 10-bit output preserves the source's available detail within BT.709. It cannot recover missing color information. Encoder support depends on the local FFmpeg build.

### Ask AI to edit a specific frame

Save your changes in the DSH or Studio video editor. Pause at the desired frame and open **More → Copy frame reference**. Choose the clip and, optionally, an element or subtitle. Paste the copied `frameRef` into a chat connected to the same project, then ask for the change.

> Set the selected element’s opacity to 0.8 at this frame. Run a dry run first and wait for my approval before saving.

Without an element, the keyframe applies to the clip. A subtitle identifies context only. The reference grants no extra permissions. Copy a new reference after the project changes.

### Saving a WSL canvas on Windows

When DSH Desktop reports `GetFileSecurityW EIO (Win32 1)` while updating a canvas in a `\\wsl.localhost\` or `\\wsl$\` workspace, DrawAI stages the changes in the same folder and checks the original again before replacing it. You can keep workspace write permissions. If saving still fails, keep the editor open and check that WSL is running and the folder is writable. Include the DSH version, the `build` field from `/drawai/api/diagnostics` and the error with personal paths removed when reporting the problem.

## What to keep

- For a library project, save your edits and use **工程备份** to create and verify a backup before moving to another machine. See the [project library guide](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/global-projects.md).
- For a workspace project, keep the `.drawai` file, its adjacent media folder and the workspace's `.drawai-motion/` directory together.
- Opening a legacy `.drawio` document creates a native copy and preserves the original. Some draw.io styles may not render.
- Text-to-image generation is currently disabled. AI can still draw shapes, connectors and SVGs, and you can trace images or import footage.

## Resources and development

On Windows, an inherited compatibility flag can cause Edge to exit before a screenshot or preview is ready. DrawAI `0.6.0` filters this flag when launching the browser. To run the regression test for [#78](https://github.com/fourzkw/dsh-drawai/issues/78), run `npm run test:edge` after building, with Edge, the DrawAI video runtime and FFmpeg installed.

[Style library](https://fourzkw.github.io/dsh-drawai/styles/) · [Illustrated guide in Chinese](https://fourzkw.github.io/dsh-drawai/styles/guide/) · [Issues](https://github.com/fourzkw/dsh-drawai/issues) · [Contributing](https://github.com/fourzkw/dsh-drawai/blob/develop/AGENTS.md)

Branch from `develop`. Use `npm ci`, `npm run build`, `npm run check` and `npm test`. Commit source and generated library changes together. To preview the site, run `npm run showcase:dev`.

MIT © 2026 fourzkw. See [LICENSE](LICENSE) and [third-party notices](https://github.com/fourzkw/dsh-drawai/blob/develop/showcase/THIRD_PARTY_NOTICES.md) for the terms covering fonts, media, styles and other components.
