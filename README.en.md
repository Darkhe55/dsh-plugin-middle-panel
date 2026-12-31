# Canvas panel

Adds a canvas column beside the conversation in the DeepSeek Harness Web GUI: deliverables produced by the model are opened there, and what you select — text, an element, a region, a face, a video range — comes back to the composer as one numbered message.

```text
┌──────────┬──────────────────────────────┬──────────────────┐
│ Files    │  Canvas (deliverable + notes) │  Conversation    │
│ ▸ docs   │  notes.md | hero.html | ▣    │  user / model    │
│ ▸ src    │  ─────────────────────────   │                  │
│          │  3. notes.md · lines 12-14 ✓ │  ┌────────────┐  │
│          │     > this paragraph is flat │  │ composer   │  │
└──────────┴──────────────────────────────┴──────────────────┘
```

No external network access, no writes outside the workspace, annotations stay on this machine.

## Install

```bash
# npm
dsh plugin --profile desktop add dsh-plugin-middle-panel

# or straight from Git
plugin_manager install_bundle
target: git+https://github.com/Darkhe55/dsh-plugin-middle-panel.git
```

Restart DSH afterwards; if the UI looks unchanged, hard-reload once with `Ctrl+Shift+R`.

Requires DSH `^0.4.0-rc.2` (0.4.x, rc.2 and later prereleases) and Node `>=24.9.0`. The only runtime dependency is `@deepseek-ai/schemastery`, the schema library DSH itself ships, used to declare the plugin config.

## Quick start

1. Ask the model for a deliverable; it calls the `canvas` tool to open the file.
2. Annotate in the canvas: select text, hover and click an HTML element, drag a region on an image, click a 3D face, or drag a time range in a video.
3. Give each annotation a note, press **发送标注 (N)**, and the numbered text lands in the composer.

```text
以下是我在画布面板中的标注（共 2 条），请按编号逐条处理：

1. `demo/notes.md` — 第 5-6 行
   > - 第一条：这句话写得太平。
   意见：这里改成更具体的说法
```

Ticking an entry (`✓`) keeps its number but drops it from the next send.

You can also open the panel from the **画布** button at the right of the session header.

## What it previews

| Kind | Formats | Annotations |
|---|---|---|
| Web page | `.html` `.htm` | hover highlight, pick element (selector + text), pause and step frames |
| Text | `.md` `.txt` | line range, editable and saveable |
| Code | `.js` `.ts` `.tsx` `.py` `.rs` `.go` `.java` `.c` `.cpp` `.cs` `.php` `.rb` `.lua` `.sh`, … | source / flowchart toggle; hover a node for its code; pin a node or the hover card, annotate, and send to the composer in one step |
| Image | `.png` `.jpg` `.webp` `.gif` `.bmp` `.svg` | region marquee, colour pick, ruler, `Ctrl` / `Cmd` + wheel zoom; SVG layers are pickable |
| PDF | `.pdf` | text selection, region; encrypted files can be unlocked in place |
| Office | `.docx` `.xlsx` `.pptx` | paragraphs, cells, paged text |
| Sheets | `.csv` `.tsv` | cells |
| 3D | `.stl` `.obj` `.ply` `.off` `.3mf` `.dae` `.glb` `.gltf` | click a triangle face, with face data; re-exported models relocate marks |
| Video | `.mp4` `.m4v` `.webm` `.mov` `.ogv` `.ogg` | time range plus frame region; frame stepping, speed control |
| CAD | `.dxf` | drawing entities |
| Other | `.doc` `.xls` `.ppt` `.step` `.dwg` `.fbx`, … | explains the conversion needed instead of showing bytes |

Video is **streamed**: the element asks the host for byte ranges, so opening reads only the metadata and the window it needs —
memory stays flat however large the file is, and seeking does not wait for a download. The browser can demux mp4 / m4v / mov / webm / ogv;
for MKV, AVI or FLV the panel explains why, prints the remux command, and offers 打开 with the system player (PotPlayer and friends).

Formulas in Markdown are typeset: display math with `$$…$$` or `\[…\]` (a ` ```math ` fence works too),
inline math with `$…$` or `\(…\)`. The renderer is KaTeX vendored with the plugin and is fetched only when a
document actually contains math, with no external network access; while it loads, or if it fails, the TeX source
stays visible instead of a blank. Selecting a formula quotes its **TeX source**, which the model can act on, and
`$5` / `$12.50` stay money rather than math.

Oversized models are refused with the reason (192 MB preview ceiling) rather than freezing the panel.

## Code flowcharts

Open a code file and the toolbar gains a **Flowchart** button that switches the source into a flowchart; the **Source** button at the left of the flowchart toolbar takes you back. Each file remembers the last view you picked.

Supported languages cover the common web, systems and scripting families: JavaScript / TypeScript / JSX / TSX, Python, Rust, Go, Java / Kotlin / Scala / Swift / Dart, C / C++ / C# / Objective-C, PHP, Ruby, Lua, Shell / PowerShell, plus Dockerfile and Makefile. Markdown, HTML, CSS, JSON and YAML do not enable flowcharts.

- **Function** (default): a multi-level function graph. Each class (or interface / struct / trait / impl) is a collapsible big node that lays out its methods (including constructors) inside and draws their internal call relations; top-level functions sit beside class nodes. Click a class title to collapse or expand it; collapsing hides its methods and internal edges, and the state is remembered per file. Class expressions, anonymous default-exported classes (named from the file), classes nested in namespaces or IIFEs, and JS / TS private methods (`#method`) are supported. `new Class()` connects to its class node, and external calls fold onto the class boundary.
- **Module**: lists every code file in the current file's directory, drawing `import` / `require` and cross-file call edges and highlighting the current file; each module card shows its function count.
- **Line by line**: splits the current file into one compact flowchart card per function (plus a top-level block). Each card flows from Start to End: decisions become diamonds, loops draw back edges, `return` / `throw` lead to End, and pure brace/punctuation lines are skipped. Cards sit in a grid (usually two columns), the initial view fits their width, and **Fit** shows the whole-file overview. Nodes align by layer and connectors use rounded right-angle routing with dedicated channels for long edges and loops, so lines never cut through unrelated nodes.

Files are read page by page until EOF without the preview's page cap; there is no fixed line ceiling for the flowchart, though the practical scale is limited by browser memory and the host's file reader. Analysis is **lightweight static parsing**: it reads source text without running it. Cross-file calls, dynamic calls and line-level control flow are approximations, not compiler-grade call or control-flow graphs.

Interaction:

- Hover a node for **0.8 s** to open a code card with that node's complete source. The card stays open while the pointer is inside, so the source can be scrolled directly or with a wider, persistent scrollbar; it retracts about 0.18 s after leaving both node and card. The **Pin & annotate** button at the bottom of the hover card pins it, and clicking the node still pins it too.
- With the card pinned, write a comment and press the primary **Add & send** button (it becomes **Update & send** when the node already has an annotation): this adds or updates the annotation and inserts just that numbered note into the composer in one step. To collect several annotations before sending, use **Add annotation / Update annotation** and then **Send annotations** in the rail. If the composer is unavailable, the note falls back to the clipboard with a message. Annotations share the existing numbering, rail, hover linking, import/export and send flow; a mark on a module node is labelled "whole file".
- Annotation quotes sent to the conversation appear as blue text; clicking one expands the canvas, opens the matching file and focuses the annotated location (text lines, flowchart nodes, PDF pages/regions, image regions, video times, Office paragraphs/tables/slides, 3D faces and more). The focus highlight fades out after about 3 seconds, clicking again restarts the timer, and interacting inside the canvas or pressing `Esc` clears it immediately. Ordinary blockquotes are unaffected.
- Three toolbar styles: **Paper & ink** (follows the UI theme), **Blueprint** and **Neon**. Drag empty space to pan, use `Ctrl` / `Cmd` + wheel to zoom, and `+` / `−` / **Fit** to adjust the view.
- The minimap in the bottom-right shows a type-coloured silhouette of the whole graph plus the viewport frame; click or drag it to jump. Below 30% zoom the main canvas switches to a semantic overview with type-coloured node silhouettes and readable group titles; zoom in to restore full labels.
- No new global keyboard shortcuts are added. With a node focused, `Enter` / `Space` pins its card; shortcuts inside text fields are untouched.

## Panel controls

| Key | Action |
|---|---|
| `?` | help overlay: shortcuts / settings, `←` `→` to switch pages |
| `Ctrl+Tab` | switch tab (`Shift` reverses) |
| `Alt+W` | close the current tab |
| `Alt+\` | side-by-side, press again to leave |
| `Alt+1` / `Alt+2` | focus one of the two panes |
| `Esc` | leave side-by-side, then close help |
| `Alt+S` | pause / resume (HTML animation, video) |
| `Alt+A` / `Alt+D`, `←` / `→` | step one frame back / forward |
| `F` | reset the camera (3D) |
| `1`–`7` | front, back, right, left, top, bottom, isometric (3D) |

Side-by-side: drag the divider to resize, below 860px it stacks vertically, and annotations stay attached to the file rather than the pane.

## Settings

The **Settings** page inside `?`:

| Switch | Default | Effect |
|---|---|---|
| Open new deliverables automatically | on | when the model produces a new file, switch to the canvas and focus it |
| Remember last folder | off | the file picker reopens where you left it; closing all tabs returns to that folder instead of the intro page |
| Clear after sending | off | empty the list once annotations are sent |
| Hover highlight | on | hovering an annotation highlights its target in the canvas |
| Inject annotation script | on | whether the HTML preview runs the element-picking script |
| Render diagnostics | off | show triangle and draw counters |

With automatic opening off, the model is no longer nudged to open the canvas either: the prompt and the panel behaviour switch together.

The same switch is a plugin **config** field, so it can also be changed where DSH renders this
plugin's configuration: it writes `config.autoOpenNew` on the plugin row in `cordis.patch.yml` and
survives a restart. The panel switch is a view of that value and writes it back.

## Troubleshooting

| Symptom | What to do |
|---|---|
| Saving returns `413` | the request exceeded 6 MiB or the file exceeded 4 MiB; shorten it or split it |
| A tab says the file was moved | the file was renamed or deleted; close the tab, the file on disk is untouched |
| A PDF will not open | encrypted files ask for a password first; otherwise check the path and size in the tab |
| The 3D view stays blank | WebGL may be unavailable; the panel says so, and render diagnostics can help confirm |

## Development

```bash
node scripts/build.cjs    # generate client.js from src/parts/
npm test                  # full suite
```

Client changes need a page reload; host changes (`index.js`) need a DSH restart. See [CHANGELOG.md](CHANGELOG.md) for the implementation history; maintainer rules live in `AGENTS.md` at the repository root.

## Links

- [CHANGELOG.md](CHANGELOG.md)
- [LICENSE](LICENSE)
