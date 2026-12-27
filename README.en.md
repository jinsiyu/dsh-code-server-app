# dsh-code-server-app — Integrate code-server (VS Code in the browser) into DSH

> Source repository: see `repository` / `homepage` in `package.json`.

> ## ⚠️ Extension Marketplace Note (important)
>
> - **code-server's extension store is [Open VSX](https://open-vsx.org/), not the Microsoft Visual Studio Marketplace**;
> - Microsoft's Marketplace terms **prohibit third-party products (including code-server) from using its API**, so code-server cannot query Microsoft's extension list;
> - As a result, Microsoft **commercial/proprietary** extensions (e.g. **GitHub Copilot, the Remote series like Remote-SSH, Azure tools, IntelliCode**) are **not available** in the store — this is Microsoft's distribution policy, not a defect;
> - Microsoft **open-source** extensions (Python, TypeScript debugger, ESLint, …) are mirrored on Open VSX and install normally by search;
> - **If you need a proprietary Microsoft extension**: download the `.vsix` from the Marketplace page and install it manually with `code-server --install-extension <file>` (or drop it into `--extensions-dir`).

A static profile plugin (npm package with host + client bundle) that ships the **VS Code server tree** from a [code-server](https://github.com/coder/code-server) release as a **platform-independent dependency package** (pack-time artifact `vendor/vscode` → `@jinsiyu/dshcs-vscode-server`, no install scripts, no postinstall). The code-server **Node service layer is replaced by the plugin's own `lib/launcher.mjs`**: it drives `<tree>/lib/vscode/out/server-main.js` (`loadCodeWithNls()` / `createServer()` / `handleRequest()` / `handleUpgrade()`) directly and re-adds the few HTTP endpoints code-server used to provide (`/healthz`, `/manifest.json`, `/_static/*`, `/proxy/:port`). The 16 native modules (node-pty / @vscode/sqlite3 / spdlog / …) come from `@jinsiyu/dshcs-*` sub-packages declared **directly on the plugin's dependency table** under their real names (os/cpu-gated per target), with the original import names restored by runtime junctions. VS Code's inner dependencies and the prebuilt native modules are **all installed by the package manager together with the plugin** — no global npm install, no `bin` configuration, no profile config changes, no second install command, **no argon2/C++ toolchain**.

> **The "ask DSH" dialog** renders the session's new content with **DSH's own Markdown renderer** and can
> **answer approval requests in place** (writing outside the workspace / running commands). The panel is a
> hand-written React component inside `lib/client.js`: it requires `react-dom/client` and
> `@deepseek-ai/dsh-client-ui-primitives` straight from the DSH page's module table (the very instance the UI
> uses), so typography, highlighting and math match the UI and a renderer version mismatch is impossible.
> There is **no build step anywhere on that chain**. See "Working with DSH: the editor bridge".

## UI carrier and required DSH version (0.2.3: right-sidebar DSH only; converged 2026-10-01 to one generation, ≥ 0.2.0-rc.2)

Every verdict is a **capability probe**, never a version comparison. Exactly **one generation** is supported:
**DSH ≥ 0.2.0-rc.2** (web and desktop are the same generation — both UIs have moved to 0.2.0-rc.2). The
compatibility branches written for the rc line `0.1.5-rc.x` and the alpha line
`0.1.6-alpha.2…0.1.7-rc.x` have been **deleted**: the old seat `settings.plugin.item`, the old data channel
`settingsScope`, the session-list snapshot's `current` fallback and the `recentWorkspaceId` fallback are all
gone (see "Settings" and "Legacy DSH"):

| DSH version | Carrier | Entry points |
|---|---|---|
| **≥ 0.2.0-rc.2** (web and desktop are the same generation) — detected by the presence of `sidebarRight` / `sidebarRightTabs`, never by version comparison | **Right-sidebar tab** (kind `code-server`, chip `Code Server`), which also **claims file addresses** (see below) | ① DSH's own **produced-file chips / presented-file card previews / inline file names in prose** (since 0.2.5, via the official `openFile` → file address → this tab); ② the **Code Server box** on the sidebar's guide ("开始") page; ③ the settings block (location per "Settings") → **"Open in right sidebar"** |
| older (no sidebar service) | **Unsupported**: nothing but one notice in the settings block | none (the settings block shows an upgrade notice) |

- Detection: first a synchronous `ctx.get('sidebarRightTabs') / ctx.get('sidebarRight')` probe; because the services may come up after this plugin, `ctx.inject(['sidebarRightTabs','sidebarRight'], …)` is awaited and a **2.5 s timeout marks the DSH as legacy** (no version comparison, and the plugin's own activation is never blocked).
  Since 0.2.4 that verdict is **reversible** and registration no longer relies on `ctx` property access (which on desktop silently skipped registration — the symptom was "settings card looks normal but the sidebar has no entry"):
  - services are looked up as `ctx.<name>` first and `ctx.get(name)` second, so either context shape registers;
  - when the sync probe already sees the services but `inject` never calls back, registration falls back to the sync services after **1.5 s**;
  - at 2.5 s only the settings notice appears; only after **10 s** does the client tell the host to recycle/stop prestarting (so a slow host is not punished);
  - services arriving late automatically revoke the legacy verdict, register the sidebar, and report `{sidebar:true}` so the host re-enables;
  - a failed registration is no longer silent: it logs an error and the card's entry row says "right-sidebar services were found but the tab could not be registered".
- **0.2.3 dropped legacy-DSH compatibility**: the floating ball and the internal floating window are **deleted**. When the DSH is detected as legacy the plugin
  - registers only the settings notice (location per "Settings") — no ball, no floating window, **no file-address claim**, no IDE preload;
  - reports `/api/code-server/ui-mode { sidebar:false }` to the host (after the 10 s grace above); the host then **recycles an instance it auto-prestarted** and stops prestarting (a user-started/adopted instance is never touched), and `{sidebar:true}` reverses that if the services show up later;
  - upgrading DSH needs **no reinstall** — refresh the page and the notice turns back into the full settings form.
- The sidebar tab hosts the code-server page (iframe) and follows the current session workspace; the panel can be collapsed/split/floated/fullscreened by DSH's right sidebar.
- **Fullscreen on open (0.2.9, on by default)**: opening the Code Server tab (including clicking a produced-file chip / delivered-file preview / inline file name) switches the right sidebar from "side by side with the conversation" to **fullscreen** (fills the window) — an IDE is cramped in a narrow column.
  It only affects that moment of opening: clicking the sidebar's own "Exit fullscreen" is never fought back; switching away and back, or opening another file tab, goes fullscreen again.
  Turn it off in the settings card (`fullscreenOnOpen=false`) to stay side by side.
  - How it is done: DSH does **not** expose the mode to plugins — `ctx.sidebarRight` only has `isExpanded`/`toggleExpanded`
    (expand/collapse), while push ⟷ fullscreen is recorded in `ui-sidebar-right`'s own store (`actions.setMode`, handed only to
    its own seat components). `ctx.layout.openRightbar(track, fullscreen)` is not a control either: it is the channel the seat
    **reports** its presentation through (upstream comment: *the occupant reports it; nothing else writes it*).
    So the plugin performs the user's own gesture: it locates its own panel with `closest('[data-sidebar-right-panel]')` and
    clicks the panel chrome's `[data-sidebar-right-mode="fullscreen"]` button (the exact same path as a manual click, including
    the narrow-viewport handling). When the button is missing it keeps the current mode and logs one `console.warn` — panel
    rendering is never affected.
- **Resident IDE (0.2.2, on by default)**: switching to another tab or collapsing the sidebar and coming back **no longer reloads** code-server — unsaved editor buffers, terminals and debug sessions all stay put (see "Why switching tabs no longer reloads" below).
- The settings card has exactly **four settings**: "**Claim types**", "**Fullscreen on open**", "Resident in background" and "**FIM completion (experimental, off by default)**" — no other rows (0.2.7 removed the "Entry", "dependency install" and "environment check" rows).
  Open the IDE from the **Code Server box** on the sidebar's guide page, or by clicking DSH's own produced-file chips / delivered-file previews / inline file names;
  diagnostics stay out of the UI — the `[code-server]` lines in the DSH host log are the place to look (`/api/code-server/status` still returns `env` for scripts).
  The old `windowedOpen` (open in a window) and `reserveComposer` were **removed in 0.2.6**: leftover keys in an old settings document neither fail nor apply (they are no longer part of the schema).
  To use the IDE in a browser tab, **copy the full address** from the settings card / empty-state hint (it contains the
  path token: `http://127.0.0.1:<port>/<token>/`; under `serve: dsh` it is DSH's `/code-server/`) — dropping the token
  segment yields a 404.

## Opening files (official entry points since 0.2.5)

DSH names files with **resource addresses**; `openFile` only hands the address to the right sidebar, which decides who draws it:

```
DSH's produced-file chip / presented-file card preview / inline prose mention
      → openFile(path, { line? })                      (provided by ui-chat)
      → dsh-resource://file/session/<sessionId>/<path> (or …/file/absolute/<path>)
      → ctx.sidebarRight.openResource(address)
      → claimed by the tab type whose patterns match (band extension(3) > builtin(2) > fallback(1),
        then the longest matching pattern, then registration order)
```

This plugin registers:

| Field | Value | Effect |
|---|---|---|
| `patterns` | `['dsh-resource://file/**']` | claims file addresses (a pattern containing `:` is matched against the **whole address**) |
| `priority` | `'extension'` | beats the built-in plain-text preview, which sits in `fallback` on purpose — DSH's own comment calls that band "the position VS Code's text editor holds among its editors", i.e. one any more specific type should beat |
| `canOpen` | see below | vetoes by the "claim types" setting; unclaimed addresses fall back to DSH's built-in preview |
| `title` | last address segment (= file name) | the tab chip shows the file name; a page tab (`sidebar://code-server`) still reads `Code Server` |

- **Claim types** (a text box in the settings card, `claimExtensions`, since 0.2.11):
  **scope is no longer a thing** — `dsh-resource://file/session/…` and `…/file/absolute/…` are treated alike,
  and only the extension decides. Text-box grammar (semicolon-separated; `,`/whitespace/newlines also work;
  `py`, `.py` and `*.py` are equivalent; case-insensitive):
  - `*` — claim every other type too (catch-all);
  - `py` — claim `.py`;
  - `!md` — do **not** claim `.md` (**exclusion wins** over both an explicit claim and `*`);
  - **default (since 0.3.51)** excludes three groups:
    ① the four categories DSH's own preview renders well — `md markdown html htm png jpg jpeg gif webp bmp ico svg pdf`;
    ② **executables and binary artifacts** — `exe com msi msix msixbundle appx appxbundle dll sys scr cpl ocx drv efi mui`,
    `obj o a lib pdb class jar pyc pyo wasm node`, `so dylib ko elf bin out`, `apk ipa deb rpm dmg iso img cab`;
    ③ **Office and layout documents** — `doc docx docm dot dotx dotm docb rtf odt`, `xls xlsx xlsm xlsb xlt xltx xltm xla xlam ods`,
    `ppt pptx pptm pot potx potm pps ppsx ppam odp`, `vsd vsdx vssx vstx vsdm vssm vstm one onetoc2 mpt mpp pub msg xps oxps odg`.
    Everything else (code, json/yaml, txt, logs, extension-less files such as `Makefile`, unknown extensions) goes to the IDE;
    an empty box claims no files at all (page tabs only).
    - **The test is "does an editor make sense here", not "can it be executed"**: text-shaped scripts
      (`bat` `cmd` `ps1` `sh` `py` `js`…) and `csv` / `tsv` **still go to the IDE**.
    - **To re-enable a group**: put the short whitelist `*;!md;!markdown;!html;!htm;!png;!jpg;!jpeg;!gif;!webp;!bmp;!ico;!svg;!pdf`
      back into the box (Office and executables return to the IDE, the preview-friendly ones stay with DSH).
    - The three lists are exported constants (`PREVIEW_FRIENDLY_EXTENSIONS` / `EXECUTABLE_EXTENSIONS` / `OFFICE_EXTENSIONS`);
      the default is their union, and the card's "actual rule" summary names "executables, Office documents".
  - Three practical shapes: a plain whitelist (`py;ts`, no `*` → nothing else is claimed), catch-all (`*`),
    and catch-all plus exclusions (the default).
  - Grammar, default and parsing all live in `lib/claim-types.js` (the host's `Config` default and the client's
    `canOpen` share that single file, shipped in the package, so the two cannot drift apart);
    unit tests: `scripts/test-claim-types.mjs`.
- **How the tab body locates the file**: it parses `useTabInfo().tab.navigation.address`
  (`lib/client.js`, the "address grammar" section — same grammar as DSH's `parseFileAddress`), expands a workspace-relative path with that
  session's cwd, and posts the absolute path (plus optional `line`) to the host's
  `/api/code-server/open-file`; the bundled extension (`dshcs-open-file`) then calls `showTextDocument`
  (positioned at the line when given).
- **A single tab (since 0.3.57)**: DSH's own semantics are "one address = one tab" (`contentId` *is* the address —
  same address is idempotent, a different one always opens a new tab), and `replaceTab` can only be passed by the
  **opener** (the product's own `openFile`/`openResource`) — so the plugin instead closes the older code-server tab
  in the same pane when a new tab's body mounts. Clicking a second file now changes the content of **the one tab**
  (its chip title follows) instead of stacking tabs.
  Two deliberate boundaries: (1) only **same-pane** tabs are closed — a split layout is the user's own doing, and
  the product's convention is "one page per kind in each pane" (`SidebarRightTabDefinition.multiple`);
  (2) only a tab that becomes visible for the first time consolidates — tab restoration/activation order is not
  ours to control, and letting every visible tab close its siblings would ping-pong (a `ref` pins "once per mount").
  These tabs always shared **one resident workbench** (the IDE is a single instance), so closing one never reloads
  it: the resident iframe is owned by the "resident IDE surface" section of `lib/client.js`, and a tab is merely its docking host (`Element.moveBefore`).
  Regression: `scripts/test-client-bundle-tabs.mjs` renders two tabs against the **entry file** and asserts the
  old one is closed, the new one stays, other panes/hidden tabs are untouched, and an old DSH without `actions`
  does not throw (negative control: dropping the consolidation call makes it FAIL).
- **Why the bundled extension stays**: VS Code Web has no official "open this file from outside" API (the only
  entry is `?folder=`, which picks the workspace), so aiming the workbench at a file has to be done by an
  extension inside the tree. The host writes a signal file, the extension polls it and calls
  `showTextDocument`, keeping the signal for retry when no window is connected yet.

## Why switching tabs no longer reloads (resident IDE)

**The old trap**: DSH's right sidebar (ui-dockkit) renders **only the active tab's body**
(`TabPanel.tsx:412` → `renderTab(active)`) — switching to another tab unmounts that body in React, which moves the
iframe out of the document and destroys its browsing context; switching back is a full VS Code reload (unsaved buffers
lost). Floating the tab into its own panel only worked around it.

**What it does now (the resident-surface section of `lib/client.js`, 0.2.2)**: the plugin takes the iframe **away from React** and turns
it into a **singleton resident surface**:

| Situation | Action | Result |
|---|---|---|
| tab becomes active | `host.moveBefore(frame, null)` into the visible dock slot | state-preserving atomic move, **no reload** |
| tab deactivates / sidebar collapses | move back into a document-level park container (offscreen, keeps last docked size, `inert` + `aria-hidden`) | never destroyed, keeps running in the background |
| workspace / port changes | assign `src` explicitly | the only normal "reload" entry point |

- **Why `moveBefore`**: measured in a real browser (Edge/Chromium 151), a plain `appendChild` move resets the iframe's
  internal timers (i.e. reloads it), while `Element.moveBefore()` (Chromium ≥133) preserves state (a probe counter keeps
  counting 1→2).
- **Degradation is never silent**: when `moveBefore` is missing, or the host was already detached by React and it throws
  `HierarchyRequestError: invalid hierarchy` (passive effect cleanup runs after DOM removal), the code falls back to
  `appendChild` — one reload, but the frame is **never lost** — and reports `degraded` / `lastMoveError` so the UI can
  say "residency unavailable".
- **Repaint fallback (measured)**: in the real GUI the surface was seen once with correct size, hit testing and
  `visibility` that simply **stopped repainting** (a fully white panel, byte-identical screenshots proving no new frame).
  `translateZ(0)` and `opacity` nudges did nothing; `display:none → forced reflow → restore` inside a single JS task
  restored it without reloading the iframe document, without losing internal state and without a visible flash.
  **The trigger could not be reproduced**: in a probe page an offscreen `moveBefore` park of 337 s (past Chrome's
  ~5 min cross-origin throttle window) followed by a dock with the fallback disabled still painted normally. It is
  therefore kept as a **fallback**: every park→dock transition runs one `nudgeRepaint()` (counted as
  `surfaceSnapshot().nudgeCount`; `setNudgeEnabled(false)` A/Bs it live).
- **Warm-up**: with `keepResident` (default `true`) the host builds the surface right after plugin start and leaves it
  parked, so the first tab open needs no cold start; preloading never yanks a surface that is currently docked.
- **Debug handle**: `window.__dshcsSurface` (`snapshot()`, `setParkStrategy('offscreen'|'behind')`, `dock()`, `park()`,
  `nudge()`, `setNudgeEnabled(false)`, `destroy()`).

**Measured** (DSH web GUI, real mouse clicks between sidebar tabs): switching away → `docked:false`, same iframe node,
in-frame probe still alive, `degraded:false`; switching back → `docked:true`, unchanged `src`, IDE pixels and editing
state preserved (no full reload). Full evidence and probe scripts: `docs/analysis-code-server-as-dsh-plugin.md`.

## Serving mode (`serve`)

| Mode | What it does | Requires |
|---|---|---|
| **`loopback` (default)** | the plugin listens on its own loopback port (**`port: 0` by default = a random port assigned per start**), the sidebar iframe connects cross-origin, and the URL carries a **random path token** (`http://127.0.0.1:<port>/<token>/`, see "Security model of the loopback port" below); the process can be adopted after a DSH host restart | nothing |
| **`dsh`** | the IDE is mounted on **DSH's own HTTP port** at `/code-server/*` (HTTP prefix route) plus `/code-server/<quality>-<commit>` (exact WebSocket route), forwarded to the launcher's **named pipe**; **no extra port**; every request (including the WS handshake) first passes `ctx.connection.requestRejection()` — the same Host/Origin fence and browser-cookie authentication as `/api` | DSH providing `webServer` (web profile); desktop falls back to loopback automatically |

### Security model of the loopback port (since 0.2.14)

`loopback` is the only transport desktop has (no webServer, no same-origin mount), so it is hardened on its own:

- **Random port**: `port` defaults to `0` → the OS assigns a free port and the launcher writes the **actual** one to
  `$DSH_HOME/code-server/endpoint.json`, which the host reads back. The port therefore changes on every start and the old
  "8090 is busy" class of conflicts is gone. Pin `port` explicitly if you need a fixed address.
- **Path token**: a fresh 32-character token (`[0-9A-Za-z_-]`, 24 random bytes) is generated on every **new start**, stored in
  `$DSH_HOME/code-server/path-token` (inside the user profile, readable only by the owner under the default ACL), and becomes
  the URL path prefix. Requests without that prefix get a plain **404** (nothing reveals that an IDE lives there); a prefix
  without the trailing slash is answered with a 302.
- **Why not VS Code's own `connection-token`**: it works through `?tkn=` → 302 + `Set-Cookie: vscode-tkn; SameSite=Lax`.
  The desktop iframe is **cross-origin** (`dsh-app://` → `127.0.0.1`), and a Lax cookie is not sent from a cross-site
  subframe — the IDE would simply fail to load. A path prefix needs no cookie at all: the workbench derives every asset and
  WebSocket URL from `location.pathname` (the same mechanism already proven by mounting under `/code-server/` in `serve: dsh`),
  so the prefix rides along on every subrequest and on the WS handshake. (Verified with a real Edge + CDP run: with a random
  port and a token, the workbench renders **inside a cross-origin iframe** and establishes its WebSocket.)
- **Host allowlist**: in loopback mode only `127.0.0.1 | localhost | [::1] : <actual port>` is accepted. This is what stops
  DNS rebinding, whose requests can arrive without an `Origin` header and therefore slip past the `Origin == Host` check.
- **`Referrer-Policy: no-referrer`**: the token lives in the path, so it must not leak through `Referer` when external resources load.
- **The token never reaches argv or the logs**: command lines are readable by any local process, so it travels through a file;
  the log only says "enabled".

Boundary, stated plainly: this layer stops other local applications, port scanners and browser pages from casually reaching
your IDE. A **malicious program running as the same user** can already read your files and that token file — that is outside
this plugin's threat model.

- Switch it in `config.serve` in `cordis.patch.yml` or in Settings → Plugins → Code Server (takes effect on the next start).
- Benefits of `dsh`: a single URL/port (remote access to DSH gives you the IDE), no extra loopback listener, authentication on par with DSH.
- Two **known trade-offs** of `dsh`: the iframe shares DSH's origin, so `sandbox` is dropped there (same-origin plus
  `allow-same-origin` is escapable by the frame itself; in `loopback` mode the iframe is cross-origin and `sandbox` stays
  as real protection — clipboard is still granted via `allow="clipboard-read; clipboard-write"`); and forwarded-port
  **WebSockets** cannot be routed because `registerUpgrade` matches exact paths while `/proxy/:port` carries the port in
  the path (HTTP forwarding works; use `loopback` when you need WS forwarding).

- In `loopback` mode every upgrade passes a **code-server-equivalent Origin check** (since 0.2.1): when an `Origin`
  header is present its host must equal `Host` (honouring `Forwarded: host=` / `X-Forwarded-Host`, like code-server),
  otherwise the handshake gets `403`; non-browser requests without `Origin` are allowed. Without that check any local
  browser page could complete a handshake against `ws://127.0.0.1:<port>/stable-<commit>` and drive the IDE.


## Working with DSH: the editor bridge (since 0.3.0, on by default)

Having the IDE next to DSH and having the agent **know what is going on in the editor** are two different
things. The editor bridge covers the second half: it is a **read-only** channel that hands the agent what
only the editor knows, and lets editor gestures drive the current session.

| Direction | Capability | Mechanism |
|---|---|---|
| editor → agent | **unsaved buffers** (disk ≠ what the user sees), active file and selection, **language-server diagnostics** with `file:line`, source and code | agent tools `editor_context` / `editor_diagnostics`; plus a notice attached before writing a dirty file |
| editor → DSH | select code → context menu **"DSH: ask about selection"** → an **ask dialog** opens in the DSH page (its title bar carries `file:line`); the question enters the current session as **user input**, and that session's **new content** is rendered in the dialog by DSH's own Markdown renderer | extension command `dsh-code-server.askAboutSelection` (one of the **top two** editor context-menu items) → bridge `POST /event {kind:'ask-open'}` → the client half's `POST /api/code-server/ask/send` |
| DSH → editor (approval) | when the agent wants to **write outside the workspace or run a command**, the approval request shows up as a card in the dialog (tool, reason, countdown); "allow once" / "reject" takes effect immediately | the `approvals` field of `/api/code-server/ask/state` + `POST /api/code-server/ask/approve` (the plugin's **only** write route; constraints under "Security model") |
| agent → editor | the agent changed a file → a **native diff** opens (left = the **full pre-write text**, right = what is on disk now); if that buffer has unsaved changes you get a warning and **no overwrite** | the host reads `result.value.before` (the complete pre-write text) in `tools/post-execute` into a bounded snapshot cache → the `tools/result` event carries an opaque key → the extension fetches the text and opens the diff |

- The tools are only registered while the bridge is live (so the model never sees an unusable tool), and the
  system-prompt section renders only then too.
- **Ask dialog**: the context-menu command only reports its intent to the host; the dialog itself is popped up by
  the plugin's client half inside the DSH page — draggable, resizable (bottom-right, ✕ closes it), leaving the
  editor layout alone. The selection can still be changed while the dialog stays open.
  When the host cannot prove the dialog is alive (page not open / browser still running an old client) you get a
  one-line notice telling you to open or refresh the Code Server tab — there is **no second ask UI** in the editor.
- **The two commands remember their intent**: "ask about selection" carries a **line range + selection text**
  only when something is actually selected, while "ask about file" **never carries line numbers or a selection** —
  the cursor line is irrelevant to the question and only misleads the agent. With no selection, the selection
  command also degrades to the plain file. The host takes that context from its cached editor state; the extension
  only reports the intent.
- **Follow-ups are delivered according to DSH's own setting**: `ui-conversation.busyEnter` (Settings → Conversation,
  "Enter while busy") accepts `queue` (the default) or `steer`. Pressing Enter in the dialog is the same gesture as
  pressing Enter in the main composer, so it reads the same value: `steer` ⇒ the host calls `agent.steer()` and the
  follow-up is consumed at the **running turn's next step boundary** (answered within that turn); `queue` ⇒ the host
  calls `agent.followup()` and the question becomes **its own later turn**, leaving the running one alone. If the
  setting cannot be read (namespace unregistered / minimal composition) or the host has no `agent.steer`, delivery
  falls back to `queue` — a setting never makes a question undeliverable. The panel's status row **says which one was
  used** ("inserted into the current turn…" / "queued for the next turn…"), because while `queue` is in effect the
  **DSH main UI cannot show that message yet**: it sits in the host-side pending queue (`next-turn`) and the main
  client does not render pending queues (it joins the chat flow only once it becomes its own turn). The message is
  not lost.
- **Questions go only to the user's main session, never to a subagent (0.3.80)**: a DSH 0.4 subagent session
  (`SessionHeader.origin === 'subagent'`) is a delegated sub-loop the main UI does not let you type into. It is
  listed by `agents.list()` next to the main session, and the old "last running" pick could push an editor question
  into a running child (observed 2026-12-27: the question landed in a verifier subagent's log), after which the
  subscription was rejected with "subagent Sessions require their durable parent address". Target selection now
  skips subagent sessions (NO_AGENT when only subagents are alive, never a misdelivery); the subscription layer
  also follows DSH's `SessionAddress` contract and builds the durable parent address from
  `SessionHeader.parentSession`, `{kind: 'subagent', parentSessionId, childSessionId, mode: 'unknown'}` (ordinary
  sessions / side / rewind still use `{kind: 'session', sessionId}`).
- **Injected context is collapsed**: the location line plus the selection code block the bridge adds to the
  message are split out into a collapsed Context row (click it to see the code), while the bubble keeps only the
  user's own words — the same treatment the DSH UI gives injected context.
- **The body is exactly what DSH renders**: it is handed to DSH's official Markdown renderer
  (`MarkdownText` from `@deepseek-ai/dsh-client-ui-primitives`) — the same micromark/mdast pipeline, the same
  incremental streaming parser, the same shiki highlighting (DSH's own lazily-loaded grammar set), KaTeX math and
  the same heading/table typography. Only **new content** is rendered (from the moment the dialog subscribes);
  history is **not replayed** and there is no "load earlier". If the official components cannot be resolved the
  body degrades to plain-text `<pre>` instead of a blank panel.
- **Thinking shows up like in DSH**: assistant reasoning becomes a Think row — **collapsed by default**,
  showing its first line (or the latest line while streaming) and expanding on a row click, built from the official
  `DisclosureRow` plus the official think icon and typography language.
- **Approvals are handled right in the dialog**: while it is open, that
  session's approval requests ask the dialog first (5-minute window). Clicking "allow once" / "reject" settles it
  immediately; **closing the dialog** or letting the window expire hands the request back **unchanged** to the official
  path (the DSH UI shows the same card).
  **Nothing is ever auto-approved** — `allowed-once` can only come from a click, and there is no "always allow".
- The question enters the DSH session as a **plain user message** (`source: { kind: 'user' }`): provenance stays in
  the first line of the text (`From the editor: <file>[:<line>]`), and the panel folds it into the Context row.
- **The bridge is completely read-only**: it never writes files, applies edits, or runs commands — all four routes
  (`/health`, `/sync`, `/old`, `/event`) are reads. The only route that can change state is the DSH-same-origin
  `POST /api/code-server/ask/approve`, which can only **answer an approval request that already exists**
  (see invariant 2 below). The agent's writes still go through its own `fs` tools; the bridge only *knows about*
  them and carries your answer back.
- Status bar shows `$(plug) DSH` while connected (click it for the log in the "DSH Editor Bridge" output channel).
- **The extension ships as a built-in**: `dshcs-editor-bridge` is installed into
  `<tree>/lib/vscode/extensions/` next to `dshcs-open-file` — an extension left in the *user* extensions folder is
  marked `.obsolete` (log line `Marked extension as removed`) by the VS Code server and skipped forever.
  To turn the bridge off use the plugin setting `editorBridge=false` (no mount, no tools).

### The channels (since 0.3.13 over **local IPC**: a Windows named pipe / unix socket)

```
extension → host   POST /code-server-bridge/sync    one round trip: push editor state + take events and the capability bit
extension → host   GET  /code-server-bridge/health  unauthenticated liveness probe
extension → host   GET  /code-server-bridge/old     fetch one "pre-write text" snapshot (events carry an opaque key)
extension → host   POST /code-server-bridge/event   report intent: open the dialog / open·close a file etc. (host log tail)
host → extension   <extensionsDir>/.dshcs-bridge/bridge.json   endpoint + token, re-read every 5s
                   (the same content is also written **next to the built-in extension** in
                   `<tree>/lib/vscode/extensions/.dshcs-bridge/` — the env var is only injected when the host
                   spawns the IDE, and an **adopted** IDE is a process from an earlier start that never saw it,
                   so the extension must be able to find the config from its own location alone)
```

Requests use `http.request({ socketPath })` (`fetch` has no socket support) and **no port is ever opened**.
All four routes are **read-only**; questions and approval answers do not go through the bridge but through the
DSH-same-origin `/api/code-server/ask/*` (called by the plugin's client half inside the DSH page, under DSH's own
cookie/Origin checks).

The four state fields the dialog actually consumes (`GET /api/code-server/ask/state?rev=N`; an unchanged revision
returns a single number):

| Field | Content | How the panel uses it |
|---|---|---|
| `entries` | **new content** entries (user / assistant / tool / approval) of the session the dialog watches; bounded: ≤120 entries per session, ≤8000 chars per body, ≤4 watched sessions | assistant bodies go to the official renderer; tools and approvals become compact summary rows |
| `approvals` | pending approval requests `[{id, toolName, reason, at}]` (≤4) | renders the card with a countdown; a click posts `/ask/approve` |
| `approvalHoldMs` | the approval window (300000 ms = 5 minutes by default) | countdown basis |
| `contextText` / `mode` | the title line (from the host's cached editor state) plus the ask intent | title text; `mode` decides whether line numbers / the selection travel with the question |

> **Why not HTTP (settled in 0.3.13, all three measured)**
> 1. **Desktop has no HTTP surface at all**: the renderer calls `host.fetch()` through Electron IPC
>    (`createSharedFetchHandler('/api')` in `apps/desktop-host/src/index.ts:308`) — an in-process call, unreachable
>    from another process; the only HTTP a plugin can mount is the web profile's `webServer`.
> 2. **`/api` cannot carry it either**: Connection puts a Host/Origin/cookie fence on `/api`
>    (`requestRejection` in `packages/client/connection/src/index.ts` → 401 without a cookie), while the bridge's
>    client is a **Node process inside the extension host** — it can never hold a browser cookie. Measured on 0.3.7:
>    polling `/api/code-server/bridge/sync` returned either 405 (it reached the launcher/VS Code) or 401 (the fence)
>    — the bridge had never actually synced.
> 3. The two ends are **processes on the same machine** anyway (extension host ← the IDE the plugin spawned ← the
>    plugin). Local IPC is strictly smaller than a port: no network surface, no Host/Origin confused-deputy path, and
>    **web and desktop share one path**. Token auth stays (see below); the Windows pipe name carries a random suffix
>    and the POSIX socket file is `chmod 0600`.
>
> History: 0.3.9–0.3.12 mounted it on DSH's `webServer` prefix — which left desktop permanently dormant.

**Why state is pushed, not pulled**: the extension host is a child process of the VS Code server and **listens on
no port** — the host cannot call into it. Editor state therefore rides the extension's own polling request, and
the host caches it for the tools (at most one 600 ms cycle behind; older than 10 s and the tool says so instead
of passing stale data off as fresh).

**Why no SSE/WebSocket**: the extension host has no HTTP server of its own; the bridge's shape is one
request/response round trip every 600 ms. Polling also buys two useful properties: it is idempotent (a dropped event
only costs one notification — the data always lives in the editor) and the cached state is inherently fresh.

**Event delivery contract (fixed in 0.3.56)**: `agent-edit` notifications live in a ring buffer and are fetched with
`since=<cursor>`; **the sequence is monotonic for the lifetime of one bridge endpoint (host process)**, the client's
cursor only moves forward, and a new endpoint (the pipe name carries the host pid) re-aligns with `since=0`.
From 0.3.9 through 0.3.55 the host called `reset()` after **every** `/sync`, and that call rewound the sequence
counter — so once the extension had seen `seq=1`, every later event was numbered 1 again and `seq > since` never
held: **at most one event per IDE session was ever delivered** (exactly the "a diff rarely shows up, and when it does
its old side is empty" the user reported). Now `reset()` only clears the buffer, `/sync` also returns `lastSeq` (the
high-water mark), and the extension uses it to notice a cursor that ran ahead and re-align to 0 on its own.
Regression: the "push → take → clear, twice" case in `scripts/test-bridge-routes.mjs`. This remains a
**notification channel**, not a reliable queue: 64 entries, oldest dropped, a lost event costs one notification.

### Security model (five invariants; read before touching `lib/bridge.mjs`)

The token lives in `<extensionsDir>/.dshcs-bridge/bridge.json`, **readable by any process of the same local
user**, so:

1. **`/code-server-bridge/*` is read-only, with two bounded exceptions.** No route writes files,
   edits documents, runs commands, or spawns processes. A leaked token is therefore bounded to "sees information
   that is in the editor" and **can never** become arbitrary file writes or command execution. A whitelist
   assertion in `scripts/test-bridge-routes.mjs` guards this.
   `/complete` (0.3.61, **experimental FIM completion, off by default**) is the one route that makes a **model
   call**: it takes two strings (the text before/after the cursor) and returns one string. It still writes
   nothing and runs nothing, is disabled unless the setting is on (403 otherwise), and is bounded by
   length/rate/concurrency/timeout caps — so the worst case for a leaked token grows only to "spends a little
   completion budget and reads back one completion".
   `/old` (added in 0.3.55) lives under the same invariant: it only reads the bounded cache of "pre-write copies of
   the last few agent writes" (≤8 entries, ≤1 MB each, ≤4 MB total, 5-minute TTL) by **opaque key**, 404s when it
   is gone, takes no path argument (so it cannot read arbitrary files) and does not consume (repeat polls get the
   same text).
2. **The four constraints on `/approve`** (drop one and it becomes an arbitrary-command-execution back door):
   (a) it can only **answer** an approval request that already exists — the body is exactly `{id, outcome}`, with
   **no free text, paths, or command arguments**, so it can answer questions but never start an action;
   (b) `id` must belong to a request this process created and that is **still pending** (single use);
   (c) `outcome` accepts only `allowed-once` / `rejected` — there is **no "always allow"**;
   (d) when no panel is watching, the panel is closed, or the window (5 minutes by default) expires, the request goes
   **back to the official
   path** — never auto-approved (DSH's `approval/request` itself fails closed; this bridge can only keep
   "nobody answered" as "nobody answered"). `pnpm test:ask-dialog` asserts these four plus the host-side whitelist.
3. **Any request carrying `Origin` gets 403.** Browsers always send one (including a sandboxed iframe's literal
   `Origin: null`); the Node extension host never does. Origin is checked **before** the token — otherwise the
   bridge would be a "did you guess the token right" oracle for a web page.
4. **Paths are confined to the editor's current workspace folders.**
5. **Everything is bounded**: 200 diagnostics, 500-char messages, 256 KB request bodies, a 64-entry event ring,
   ≤120 thread entries per session (≤8000 chars each, ≤4 watched sessions), ≤4 pending approvals and ≤8 pre-write
   snapshots (≤1 MB each, ≤4 MB total, 5-minute TTL — see `/old`).

This layer stops "another local app or a browser page that got hold of the file". A malicious program running as
the same user could read your files and the token anyway — that is outside this plugin's threat model, exactly
as stated for the loopback port.

### Turning it off / diagnostics

| How | Effect |
|---|---|
| `config.editorBridge: false` in `cordis.patch.yml` | next start writes no `bridge.json` and registers no tools |
| `code-server.editorBridge: false` in the settings document | **immediate**: config removed, tools unregistered, the extension goes dormant |
| disable the `dshcs-editor-bridge` extension inside the IDE | the bridge simply becomes unavailable |

Diagnostics: `GET /api/code-server/status` exposes
`bridge: { enabled, live, toolsRegistered, supported, url, file }` — **never the token** (that only exists in the file).

## FIM completion (experimental, since 0.3.61, **off by default**)

When you pause while typing, a grey continuation appears after the cursor (Tab accepts, Esc discards).
It is **off by default**; turn it on with that row in the settings card — it takes effect immediately
(no host restart, no reinstall).

| Item | Value |
|---|---|
| Endpoint | DeepSeek **FIM (Beta)**: `POST https://api.deepseek.com/beta/completions`, params `prompt` (prefix) + `suffix` (suffix) |
| Model | `deepseek-flash` (the model the official FIM doc uses — also this deployment's default) |
| Credential | Reuses the `DEEPSEEK_API_KEY` DSH already has: `ctx.get('credentials').resolve(...)`, the same path the official adapter takes (falling back to the launch environment) |
| Measured latency | **112–416 ms** (non-streaming; streaming was *slower*, hence non-streaming on purpose) |
| When it fires | After a ≥250 ms pause and only past the gates: non-empty selection / non-`file` document / empty context / document >20k lines — those **never send a request** |

**How it is wired in (option A)**: FIM speaks the Completions API, while `ctx.llm.stream(GenerateOptions)`
only knows `messages` (no `prompt`/`suffix`; `purpose` is a closed union of `'compaction' | 'session-title'`).
So the plugin **registers its own LLM adapter route** `dshcs-fim`: the prefix/suffix travel inside a
`messages` envelope with a fixed marker (`dshcs-fim/1 `), and the adapter decodes it before hitting that
endpoint. The call therefore still goes **through DSH's LLM service** — cancellation, timeouts, terminal
chunks and stable error codes all follow the service contract (instead of the plugin bypassing it with a
raw fetch). Evidence and measurements: B6/B7 of `docs/analysis-continuedev-reuse.md`.

**Three knobs (0.3.62, all in the settings card, effective immediately)**:

| Setting | Default | Effect |
|---|---|---|
| Pause in ms | `250` | How long typing must stop before a request. Range 100–3000 ms (clamped on save); the endpoint round trip measured **112–416 ms**, so the pause *is* the perceived latency |
| Allow multi-line | on | Off ⇒ the host returns the first line only; an empty first line means no completion. Turn it off to be less intrusive |
| Disable by glob | empty | In these files **no request is sent at all**. Semantics: `*` does not cross directories, `**` does, a pattern without `/` matches the basename, a pattern with `/` matches any path suffix (so `vendor/**` and `src/*.ts` work at any depth), a trailing `/` means `/**`. Example: `*.md;vendor/**;**/dist/**` |

> Both sides implement these semantics independently (the extension is a static file shipped with the package
> and cannot import host code); `scripts/test-fim.mjs` pins their equivalence with one shared (pattern, path)
> corpus.

**Safety and bounds** (this is the only capability of the plugin that sends content out):

- **Still read-only**: the extension never writes files and never runs commands — it only *proposes* text;
  insertion happens when you press Tab;
- The bridge gains its fifth route `POST /complete` (**the only route that makes a model call**) only while
  the setting is on; with it off the route answers 403 and no request is made;
- Bounded: prefix/suffix ≤6000/2000 chars (120/40 lines, whichever comes first), output ≤2000 chars,
  4 s timeout, 120 ms minimum interval, concurrency 1, 60 calls/minute; over-limit requests are rejected
  (409/429) and the extension simply shows no completion for that beat;
- One more layer in the extension: turning the setting off disposes the provider immediately (no requests at
  all), and identical context hits a local 2-minute cache;

**Usage is visible in exactly two places**: these calls are **not session requests**, so they are not written
to the session log and DSH's own token accounting (per-turn usage, context pressure, telemetry) **excludes
them**. Usage therefore shows up in ① the IDE status bar's DSH item — a `$(zap) 1.2k` counter when on, with
input/output/cache-read/last-latency/last-error on hover, and ② the `fim` field of
`GET /api/code-server/status` (same snapshot).

**Known limits**: the model occasionally invents an insertion where nothing is needed (2/2 reproduced at a
cursor position that needed none); the filter pipeline strips code fences and control markers, but "should
this be completed at all" stays your call — Esc or typing on makes it disappear. A more reliable shape needs
a faster completion route, or DSH making completion a first-class request (at which point only the adapter's
data call changes; the caller stays as it is).

## Legacy DSH (unsupported since 0.2.3)

**Behaviour**: when `sidebarRightTabs` / `sidebarRight` cannot be found, the plugin registers a single settings notice (location per "Settings"):

> **Code Server** — this DSH version is unsupported (no right-sidebar service)
> Since 0.2.3 this plugin no longer supports older DSH versions.
> The right-sidebar plugin services `sidebarRightTabs` / `sidebarRight` were not detected, so the plugin exposes no
> entry point at all (the old floating ball and floating window have been removed) and will not start the IDE in the
> background. Upgrade DSH to 0.2.0-rc.2 or newer: Code Server then appears as a
> right-sidebar tab, this page shows the full settings again, and no reinstall is needed — a page refresh is enough.

- **Where the notice lives**: it is a read-only block on the only settings seat (`plugins.bundle.config`,
  driven by the `configForms` channel); an old-generation DSH has neither, so on those deployments all that is
  left is the console warning `[code-server] 未探测到右侧栏服务…`. Behaviour is unchanged: **no IDE start,
  no entry point at all**.
- **No other UI**: no `shell.overlay` registration (floating ball), no file-address claim, no resident preload.
- **Host side**: the client posts `/api/code-server/ui-mode { sidebar:false }`; the host then ① stops auto-prestarting
  the IDE (`maybePrestart` returns immediately) and ② **recycles** an instance it had just auto-prestarted (unless it
  was adopted), so no unusable IDE process or port is left behind. A user-started/adopted instance is never stopped.
- **Why delete instead of keeping**: the internal floating window was a stopgap from the era of early-2026 DSH builds
  without right-sidebar services. The resident surface, clipboard handling, shortcuts and panel collapsing all build on
  DSH's right sidebar, so maintaining two carriers costs more than it is worth. The old-generation compatibility
  branches (the rc / alpha lines' seats, channels and the `current` fallback) were deleted on 2026-10-01 as well —
  **users who still need an old-generation DSH (≤ 0.1.7-rc.x) should pin `dsh-code-server-app@0.3.69`**
  (`dsh plugin --profile web add dsh-code-server-app@0.3.69`), the last version that still carries those branches.
- **Rollback**: for an old-generation DSH, drop to `0.3.69`
  (`dsh plugin --profile web add dsh-code-server-app@0.3.69`); on a 0.2-generation DSH no rollback is needed.

## code-server workspace and process lifecycle

- code-server's workspace **follows the active DSH session/workspace**: switching sessions/workspaces while the IDE is open moves code-server to the new directory
  (resolution order: current session cwd → session's `workspace.path` → workspace of the most recently active session → first workspace.path;
  **there is only one source for "the current session"**: the session-scoped standard prop `sessionId` (this 0.2 generation;
  the session-list snapshot's `current` fallback used by the old rc line has been deleted with the old-generation branches) — see the 0.3.48 bullet below; the logic is inlined in `lib/client.js`
  (the "workspace resolution" section) and the contract is pinned by `scripts/test-client-bundle-cwd.mjs` directly against the entry file);
  the opened directory is shown inside code-server (`?folder=<cwd>`, the page reloads when following a switch);
  implementation note: the iframe `src` must carry `?folder=<cwd>` — code-server's front-end remembers the "last workspace" and restores it by itself;
  a bare root URL only shows the previously opened directory and does not follow switches (verified locally).
  **Windows path format (verified)**: the `folder` parameter must start with `/` and use forward slashes only, e.g. `/C:/Users/User/Desktop/biss`;
  a bare Windows path (`C:\...`) is parsed as a URI scheme and the drive letter is stripped (page shows `\Users\User\...` with an empty file tree),
  while `file:///C:/...` reports "Workspace does not exist".
- **0.3.48 fixes "opening Code Server no longer opens the matching workspace"**: DSH **0.1.6-alpha.2** removed `current`
  from `SessionListState` (upstream refactor: view selection remains outside the Controller), while 0.3.46 and earlier read
  the current session from `useSessions(s => s).current` — so the cwd was always undefined, the client **stopped sending `cwd`**
  to the host, and the IDE started with an **empty workspace** (measured locally: `cwd`/`launchCwd` both empty in
  `$DSH_HOME/code-server/pid.json`, with nothing visible in the UI). Since 0.3.48 it reads the session-scoped standard prop
  `sessionId` (the same source DSH's own right-sidebar tab uses — `ui-deliverables`' ReviewTab does
  `useSessions(s => s.byId[sessionId]?.cwd)`); **the old-generation `current` fallback was deleted with the
  old-generation branches** (2026-10-01), and when the source does not resolve it **does not guess a directory**
  (no cwd is sent, the workbench keeps its current one) and logs a
  `[code-server] 未能解析当前工作区目录…` warning — the silence is exactly what made this bug hard to find.
- **The switch is lightweight (since 0.2.12)**: a running instance is **not restarted** when the workspace changes — the host
  only updates `state.cwd` and the workbench re-navigates with the new `?folder=` (the workspace directory was always the
  client URL's business; the process cwd only affects the server's own relative-path resolution at spawn time). The switch is
  much faster and no longer throws away the extension host, background tasks or server-side state.
  - In `status`, `cwd` is the current workbench directory; `launchCwd` is the directory the **process was started with**
    (diagnostics only; it does not change on a switch).
  - The trade-off, stated plainly: background processes/terminals started by the IDE in the **old** directory are no longer
    killed automatically (a full restart used to take them with it) — clean them up yourself if needed. That is the same coin
    as "nothing is lost".
  - The trigger does not depend on the tab being visible: **the tab body is not unmounted while the sidebar is collapsed**,
    so it also follows in the background (behaviour deliberately kept in 0.2.12).
  - Regression: `scripts/test-workspace-switch.mjs` (5 assertions: adopting an instance, cwd change keeps pid/status, the
    process stays alive, same-directory idempotence, no-cwd does not switch; it fails again if the old behaviour returns).
- Process lifecycle is managed by the host plugin: startup writes `$DSH_HOME/code-server/pid.json`, stop kills the tree (`taskkill /T` or process-group SIGKILL),
  crash/exit updates status live; after a DSH host restart the plugin **adopts** a still-running instance (verifies pid + `/healthz`), without duplicate start or killing unrelated processes;
- `node_modules` and the pack-time artifact `vendor/` are git-ignored; after cloning, follow
  "Install the plugin (script-free install; code-server bundled)" below — `pnpm install` → `pnpm run vendor:vscode` →
  `pnpm pack` + `dsh plugin --profile web add` (after 0.3.58/0.3.59 the client half **and** the ask panel are
  committed hand-written source: there is no build step anywhere on that chain).

> Verified locally (BM: Windows 11 ARM64): the whole tree/dependency chain hangs directly off the plugin's
> dependency table — the tree package `@jinsiyu/dshcs-vscode-server` (currently 4.151.0, a ~59 MB tarball),
> the pure-JS inner dependencies plus the 4 platform-independent repacks in `dependencies`, and the 8
> platform-specific repacks (win32-arm64 / win32-x64) in `optionalDependencies` with their own os/cpu gates;
> the original names are restored by junctions created at runtime (`lib/native.js`)
> → healthz 200 → stopped → fully recycled.
> (The 0.1.37-era "one big platform package" layout is gone — see "Upgrading the VS Code tree" below.)

## Packaging (how to build the tarball)

```powershell
cd C:\Users\User\Desktop\dsh-code-server-app
pnpm install             # one dev dependency left (@deepseek-ai/schemastery); allowBuilds is explicit → no postinstall runs
pnpm run vendor:check    # optional: show the bundled tree version vs the latest code-server release
pnpm run vendor:vscode                            # ① produce vendor/vscode (the trimmed VS Code tree, ~170MB)
pnpm run repack:build -- --target win32-arm64,win32-x64 --pack   # ② one script builds every sub-package
pnpm run publish:repacks                         # ③ publish every @jinsiyu/* sub-package (default dist-tag: next)
pnpm pack                                        # ④ → dsh-code-server-app-<version>.tgz
pnpm run publish:plugin                          # ⑤ publish the plugin itself (default dist-tag: next)
# once the user has restarted dsh web and confirmed it works, promote latest:
pnpm run promote -- <version>
```

> **dist-tag policy (mandatory)**: every release goes to **`next`** and **never touches `latest`**;
> `latest` always points at the most recent *confirmed bug-free* version and is only moved by
> `pnpm run promote -- <version>` (= `npm dist-tag add dsh-code-server-app@<version> latest`)
> **after the user restarts `dsh web` and confirms it works**. That way
> `dsh plugin add dsh-code-server-app` (no version) — and anything else resolving `latest` — never picks up an
> unverified build. Sub-packages (`@jinsiyu/dshcs-*`) are referenced by exact versions,
> so their dist-tags do not affect resolution, but they default to `next` as well.
> Inspect the current tags with `npm dist-tag ls dsh-code-server-app`.

> **There is no build step on this chain**: `lib/client.js` — including the "ask DSH" dialog panel — is committed
> hand-written source, and so is the extension (plain JS). `prepack` is down to `vendor:vscode`, the published
> package carries no frontend bundle, and `devDependencies` holds exactly one entry (`@deepseek-ai/schemastery`,
> used by the tests).
> The per-version analysis of the panel and the DSH page lives in `docs/analysis-code-server-as-dsh-plugin.md`.

`repack:build` (`scripts/vendor-repacks.mjs`) is the **single script that produces every sub-package**:

| Sub-package | Content | os/cpu |
|---|---|---|
| `@jinsiyu/dshcs-vscode-server@<code-server version>` | the trimmed VS Code tree (`lib/vscode` + `out/browser` + `src/browser`; **without** code-server's `out/node` and its 136 runtime deps) | platform-independent |
| `@jinsiyu/dshcs-<name>[-win32-<arch>]` ×13 | the VS Code inner packages that need building (node-pty / @vscode/sqlite3 / kerberos / spdlog / @parcel/watcher / …) | gated when platform-specific |
| `lib/vendored.json` (**not** a package) | the "original name → repack sub-package" table shipped inside the plugin; `lib/native.js` uses it to create the junctions. Since 0.3.45 there is **no platform aggregator** | — |

| Goal | Command |
|---|---|
| **Build from the latest upstream release** | `pnpm run vendor:latest` (= `--force`): pulls `code-server@latest`'s tree into `vendor/vscode`; afterwards you **must** re-run `repack:build` and republish every sub-package |
| **Pin a version** | `pnpm run vendor:vscode -- --version 4.151.0` |
| **Snapshot from an existing tree** | `pnpm run vendor:vscode -- --from <code-server dir>` (seconds) |
| **Rebuild every sub-package** | `pnpm run repack:build -- --target win32-arm64,win32-x64 --pack` (without `--from` it unpacks and compiles the source tree itself — slow (from 4.146.0 the tree ships a `pnpm-lock.yaml` and the generator installs from that lock; older trees ship `npm-shrinkwrap.json` and take the npm branch)) |
| **Rebuild only the tree + dependency table** | `node scripts/vendor-repacks.mjs --reuse --target win32-arm64,win32-x64 --pack` (reuses the natives already in `repack/build`; also rewrites `lib/vendored.json` and the plugin dependency table) |
| **Recompute only the dependency tables** | `node scripts/vendor-repacks.mjs --tables-only` (for machines whose toolchain cannot build the natives: it only rewrites `lib/vendored.json` and the plugin dependency table, leaving the tree package and the hard gate to the `repacks.yml` legs; that is how the 4.146.0, 4.150.0 and 4.151.0 rounds shipped their tables from Windows) |
| **Publish sub-packages** | `pnpm run publish:repacks` (`--dry-run` to preview; `--only <substr>` to filter; `--otp <code>` / `--limit N` for 2FA) |
| **Publish the plugin itself** | `pnpm run publish:plugin` (publishes the exact tarball that was verified; no re-packing; default dist-tag `next`) |
| **Promote `latest`** | `pnpm run promote -- <version>` (only after the user restarted and confirmed; `--dry-run` shows the current tags first) |
| **Just report versions** | `pnpm run vendor:check` |
| **Watch for upstream releases** | `pnpm run watch:upstream` (local watchdog: watches only `code-server`'s `latest` on npm and raises a Windows notification plus the upgrade chain when it moves; see the next section) |

> `pnpm pack`'s `prepack` runs the vendor-vscode-server script once; when `vendor/vscode` already exists it is
> a **no-op that takes seconds**, so after ordinary code changes you can just run `pnpm pack` (it will never
> silently upgrade code-server). Upgrading code-server requires an explicit `pnpm run vendor:latest`
> (or `--force` / `--version`) **plus** republishing the sub-packages.

### Upstream update monitoring (a local automation task)

The **start** of the upgrade chain is an upstream release — and nothing currently looks for one: all three
workflows are push/PR/manual (**there is no `schedule` anywhere**), and the `vendor:check` step inside CI is
`continue-on-error`. So "upstream shipped a release weeks ago while the bundled tree still sits on the previous
one" is completely invisible inside an all-green run. `scripts/watch-upstream.mjs` closes exactly that gap.

```powershell
node scripts/watch-upstream.mjs            # one check; on a new version → report + Windows notification; otherwise one line
pnpm run watch:upstream                    # same, but first goes through pnpm's dependency pre-flight (see the note below)
node scripts/watch-upstream.mjs --json     # machine readable (what a DSH in-session reminder parses); human output goes to stderr
node scripts/watch-upstream.mjs --no-notify # report only, no notification (regressions / unattended)
node scripts/watch-upstream.mjs --fixture f.json # use a local JSON file as the registry response (offline)
node scripts/watch-upstream.mjs --local 4.151.0  # override the local baseline for a dry run (does not read vendor/)
node scripts/test-upstream-watch.mjs       # regression suite (offline, never notifies)
```

> **Why the docs lead with `node scripts/…` rather than `pnpm run …`**: `pnpm run` performs a dependency
> status pre-flight first and runs `pnpm install` whenever things are out of sync. **Mid-upgrade that is
> guaranteed to bite**: `package.json` pins the new `@jinsiyu/dshcs-vscode-server@<new version>` first, but
> that version does not exist until `pnpm run publish:repacks` has run — and in the meantime `pnpm run` /
> `pnpm test` fail right there with `ERR_PNPM_NO_MATCHING_VERSION`, never reaching the script (hit for real
> while upgrading to 4.139.1 on 2026-09-30: the registry only had 4.136.2 / 4.137.0 / 4.138.0 then).
> The watchdog must not be blocked by the state of the release flow, so the scheduled reminder invokes node
> directly; the two forms are equivalent once dependencies are in sync.

| Exit code | Meaning |
|---|---|
| `0` | Check succeeded — **a new upstream version is still success** (this reports, it does not gate) |
| `1` | Check failed (network down / bad registry response / no local baseline). **Strictly distinct from "no update"** |
| `2` | A new version exists *and* `--fail-on-update` was given (only if you want it as a gate) |

Signal scope (**upstream version only**, deliberately narrow): `registry.npmjs.org/code-server/latest` against the
local baseline, which falls back in three steps — `vendor/VENDOR.json` → `vendor/vscode/package.json` → the
`@jinsiyu/dshcs-vscode-server` pin in `package.json` (a fresh CI clone has no `vendor/`, so it takes the third).
It does **not** look at `@jinsiyu/*` sub-package drift, and does **not** decide whether *our* repack of the new
version has been published — that belongs to the upgrade flow itself.

Notifications go to the **Windows Action Center** (a system notification, not a popup window):

- Signed as **`dsh-code-server-app 上游监控`**. On first use it writes a `DisplayName` under
  `HKCU\SOFTWARE\Classes\AppUserModelId\dsh-code-server-app.UpstreamWatch` — the script's **only system side
  effect**; disable it with `--no-register-notify-id`, and deleting that key undoes it completely.
- **Delivery is verified**: right after showing the toast it reads the notification history back with
  `History.GetHistory($AppId)`, so the report states *delivered* as evidence rather than "the command did not
  error, so it probably went out". If the lookup misses, it says so plainly.
  (Gotcha we hit: the **parameterless** `GetHistory()` overload resolves the *calling process's own* AUMID, so
  inside `powershell.exe` it always fails with `0x80070490 ELEMENT_NOT_FOUND` — do not be misled by it.)
- **Throttling**: each upstream version notifies once; after 7 days without an upgrade it reminds again (so
  "we notified once" never decays into "never again"). State lives in `.upstream-watch.json` (gitignored).
  State is recorded **only after a notification actually goes out** — a routine `--no-notify` run must not consume
  the slot, or that version would never be announced at all, which is the "silent miss" failure mode.
- **Transient network errors are retried** (3 attempts with backoff) so an occasional `ECONNRESET` is not reported
  as a check failure; false alarms are what make people stop reading reminders.

It also works as a DSH in-session reminder: when the reminder fires, run `pnpm run watch:upstream`, paste the
report if there is an update, and answer with a single line if there is not.


## GitHub Actions (CI + tag-triggered release)

Both workflows live in `.github/workflows/`, and the regression list exists exactly once
(`scripts/run-all-tests.mjs`, i.e. `pnpm test`):

| Workflow | Trigger | What it does |
|---|---|---|
| `ci.yml` | push to `main` / PR / manual | `ubuntu-latest` + `windows-latest` matrix: `pnpm install --frozen-lockfile` → `pnpm test` (the whole suite; since 0.3.59 there is **no build step in front of it**) → `vendor:check` (report only) |
| `release.yml` | push a `v<version>` tag / manual (rehearsal, never publishes) | prepares `vendor/vscode` **at the version pinned in `dependencies`** → builds → full suite → `pnpm pack` → verifies the tarball manifest → **really installs it twice** (windows-latest proves the 16 win32 sub-packages, ubuntu-latest the 10 Linux ones: each deploys a real DSH, installs via the official path `dsh plugin --profile web add <tgz>`, then runs the `test:installed` + `dump-config` assertions; both legs must pass before anything is published) → publishes to npm **`next`** → creates a GitHub Release with the tgz attached |
| `linux-repack-probe.yml` | push to this file / manual | **feasibility probe (never publishes; superseded by the Linux legs of `repacks.yml`)**: on Linux, builds the platform-specific repack packages per target (`linux-x64` → `ubuntu-latest`, `linux-arm64` → `ubuntu-24.04-arm`) and reports which modules really produce a `.node` and which are Windows-only. It runs the existing `vendor-repacks.mjs` itself; all writes happen in a copy of the repo under `$RUNNER_TEMP`. **Note**: it emits one notice per module, which hits GitHub's ~20-annotations-per-check-run cap and leaves only the tail; for the full verdict use the Linux legs of `repacks.yml` (one summary line per target) |
| `repacks.yml` | manual (`publish` and `probe_oidc` both default to **false**, the four `build_*` legs default to **true**) / push to this file / push `.github/oidc-probe.enabled` | **builds and publishes the platform-specific sub-packages** (`@jinsiyu/dshcs-*`): one host-architecture runner per target (`win32-x64` → `windows-latest`, `win32-arm64` → `windows-11-arm`, `linux-x64` → `ubuntu-latest`, `linux-arm64` → `ubuntu-24.04-arm`); by default it only builds and uploads `repack/tgz/*.tgz`, and only publishes to npm (default `next`) when `publish` is checked. Ownership and ordering (**five legs, disjoint sets**): the `independent` leg runs **first** (windows-latest; it produces the **VS Code tree package + the 8 platform-independent repacks**, which are the same artifact for all four targets and are therefore published only once); the four platform-specific legs `needs: independent`, build with `--skip-independent` and publish with `--only <their own target>` ⇒ a broken base layer blocks the rest (no half-published state) and no package name is ever published twice. **Auth**: with no `NPM_TOKEN` it uses OIDC (per-package trust entries, all with workflow `repacks.yml` — see below). The Linux legs additionally verify that the `lib/vendored.json` / `package.json` they generate match the committed ones (the platform policy is meant to be host-independent). A `probe-oidc` job additionally does a **staged-only** probe of that OIDC route, so the channel can be proven without publishing anything real |

### Linux support (x64 / arm64): what changed, what is still missing

Supporting Linux is not mainly about "compiling a few more packages" — it is about replacing
**host scanning** with an **explicit platform policy**:

- Upstream packages barely declare `os`/`cpu` (of the 16 modules, only `@vscode/windows-ca-certs` does),
  and the tree manifest lists all 8 native modules as ordinary `dependencies` — so on Linux npm installs
  the Windows-only ones anyway. `analyze()` classifies by "does this host have a `.node`", so **the
  classification drifts with the host**: on Linux `windows-registry` looks platform-independent and would be
  written into `dependencies`, which then makes the Windows runtime look for a `-win32-*` sub-package that
  is not there.
- Therefore `scripts/repack-platforms.json` is the single, human-reviewed declaration: each module's
  `platform` (does it need per-platform packaging) and `targets` (which targets have a sub-package). The
  generator only reads it, and derives from it: the per-module `targets` in `lib/vendored.json` (at runtime
  `lib/native.js` uses them to **skip modules that do not apply to this platform**, instead of reporting
  `dshcs-vscode-windows-registry-linux-x64` — a name that can never exist — as missing) and the plugin's
  `optionalDependencies` (no longer blindly module × every target).
- The generator also now: keeps table entries it cannot see on this host (building only the host target with
  `--target` must not drop the other platforms' modules), **skips** a per-platform package when no `.node`
  was produced for that target (rather than publishing an empty shell), and validates ELF `e_machine` for
  Linux targets (mirroring the PE machine check for win32).
- **Version policy (independent of host *and* of when you run it)**: the version recorded for each module in
  `lib/vendored.json` is **the one we have actually published to the registry**; upstream drift never changes
  it silently. Two measured cases with the same `code-server@4.137.0`: `kerberos` resolves to upstream `2.1.1`
  while we published `2.1.1-dshcs.1`, and `@vscode/proxy-agent` resolved to `0.44.0` for the maintainer but to
  `0.45.0` on a fresh install today (the dependency range allows drift, and `0.45.0` was never published for
  our sub-package). Writing the tree's version would point the plugin's dependency at a version that does not
  exist — an install that simply fails, on a different host or another day.
  **To adopt a newer upstream version**: pin `"version"` for that module in `scripts/repack-platforms.json`,
  re-run `vendor-repacks.mjs`, publish the new sub-packages, then refresh the dependency table and
  `pnpm-lock.yaml`. The generator always prints such drift (`· <module>: 沿用表里已发布的版本 …`), so follow
  that line.
  > Keep the two dependency classes apart: the rule above governs **our own repack sub-packages**
  > (`@jinsiyu/dshcs-*`, whose version must be one we published). **Upstream pure-JS direct dependencies**
  > (the `declare` set: `cookie`, `ws`, `@vscode/proxy-agent`, …) take their version from the source tree —
  > whatever the tree installed came from npm, so following the tree is safe. Differences there are
  > **time**-related (a fresh install of the same commit on another day can differ), which is why
  > `repacks.yml` reports them as a notice rather than a warning.
- **System headers needed to build the native packages on Linux**: `kerberos` needs the GSSAPI headers
  (`gssapi/gssapi.h`), so both Linux legs run `sudo apt-get install -y libkrb5-dev` and assert the header is
  present. Without it `make` fails outright and the `kerberos` sub-package cannot be produced (exposed by the
  hard gate on 2026-09-16). Do the same before re-packing locally on Linux.
- **Measured on Linux** (both legs really compile; the verdict line reads
  `[repack] linux-x64: 平台专属产出 5 个(…)`): five modules produce a `.node` —
  `@vscode/deviceid`, `@vscode/native-watchdog`, `@vscode/spdlog`, `@vscode/sqlite3`, `kerberos`;
  `windows-ca-certs` / `windows-process-tree` / `windows-registry` are Windows-only (whitelisted for
  `win32-*` and reported as "excluded by the whitelist" on Linux). The earlier manual probe
  `linux-repack-probe.yml` has been **removed**: its job (build without publishing) is now done by these two
  legs, and its per-module notices hit GitHub's ~20-annotations-per-check-run cap, so only the tail was
  readable.

**Linux go-live status (updated 2026-09-17)**:

1. ✅ **The 10 Linux sub-packages are published** (5 modules × x64/arm64). A trust entry cannot exist before
   the package does, so the maintainer did the first publish locally with 2FA (`npm login --auth-type=web`,
   then one `npm publish <tgz>` per package). Versions match `lib/vendored.json` exactly, and
   `os=linux` / `cpu=x64|arm64` were verified against the registry.
2. ⏳ **Add one trust entry per new package name** (one command each; browser confirmation is enough,
   **no OTP needed**):

   ```powershell
   $env:npm_config_auth_type = 'web'; npm login     # skip if already logged in
   $names = @(
     '@jinsiyu/dshcs-kerberos-linux-arm64','@jinsiyu/dshcs-kerberos-linux-x64',
     '@jinsiyu/dshcs-vscode-deviceid-linux-arm64','@jinsiyu/dshcs-vscode-deviceid-linux-x64',
     '@jinsiyu/dshcs-vscode-native-watchdog-linux-arm64','@jinsiyu/dshcs-vscode-native-watchdog-linux-x64',
     '@jinsiyu/dshcs-vscode-spdlog-linux-arm64','@jinsiyu/dshcs-vscode-spdlog-linux-x64',
     '@jinsiyu/dshcs-vscode-sqlite3-linux-arm64','@jinsiyu/dshcs-vscode-sqlite3-linux-x64')
   foreach ($n in $names) {
     npm trust github $n --file repacks.yml --repo jinsiyu/dsh-code-server-app --allow-publish -y
   }
   ```
   Afterwards you can **delete `NPM_TOKEN`** from the repository secrets — CI then uses OIDC and will no
   longer hit the "token without bypass 2FA ⇒ EOTP" trap (which only mattered for first-publishing a name).
3. ✅ **The dependency table is wired up**: `publishedTargets` in `scripts/repack-platforms.json` now includes
   `linux-*`; `package.json` has **26** `optionalDependencies` (16 win32 + 10 linux, derived from
   "per-module whitelist ∩ published targets", verified item by item by `test-vendored-table.mjs`);
   `pnpm-lock.yaml` was refreshed (10 additions, nothing else changed); and the 10 `@version` pairs were
   added to `minimumReleaseAgeExclude` in `pnpm-workspace.yaml` (freshly published packages are held back
   by the supply-chain cooldown otherwise).

   > What remains is our own release flow: bump the plugin version → `pnpm pack` → install once locally via
   > `dsh plugin --profile web add <tgz>` → tag it and let `release.yml` publish. On Linux, `lib/native.js`
   > then links the `-linux-*` sub-packages back to their original names through the same junction path
   > Windows already uses.

The regression suite (also the single list CI uses) is:

```powershell
pnpm test                    # runs them all: scripts/run-all-tests.mjs
pnpm test:claim-types        # claim-type syntax and defaults
pnpm test:bridge-routes      # bridge route whitelist (read-only + /approve + /old) / Origin-vs-token order / token header agreement
pnpm test:edit-snapshot      # pre-write snapshots: value.before from tools/post-execute, session-cwd path resolution, triple-bounded cache, /old's 400-404-200
pnpm test:bridge-extension   # extension-side pure logic (dirty buffers, diagnostics, diff old-side priority, delivery, ask intent + "dialog unavailable" notice)
pnpm test:ask-dialog         # ask-dialog wiring: no artifacts/build chain left, the host's four ask routes, the extension only reporting editor state, the four approval constraints, the bridge's safety invariants
pnpm test:launcher-routes    # launcher HTTP surface (spawns a real process; slow)
pnpm test:workspace-switch   # switching workspaces does not restart the process
pnpm test:workspace-cwd      # "current workspace directory" resolution: the session-scoped standard prop `sessionId` is the only shape (the old rc line's snapshot `current` fallback is gone)
pnpm test:client-cwd         # the same contract, but asserted against the **client entry** lib/client.js
pnpm test:client-tabs        # "one code-server tab on the DSH side": a new tab closes the old one in the same pane
pnpm test:client-entry       # client-entry guard: classic script + factory wrapper, require whitelist, src/ gone, parity with lib/claim-types.js
pnpm test:apply              # apply() under a stub ctx (ReferenceError regressions) + the settings data plane: volatile leaves are read and settings/document-updated is followed (the legacy line that registered a schema and subscribed scope.watch is gone)
pnpm test:client-seat        # settings surface (**one seat** `plugins.bundle.config` + **one channel** `configForms`): seat declared × channel present/absent — all 4 combinations must apply (injection guard)
                             # the only write path is mutate and registration is gated by whileServed, plus **anti-assertions**: the old seat `settings.plugin.item` / old channel `settingsScope` must not come back, and a missing channel must leave the sidebar tab and the resident preload untouched
pnpm test:fullscreen         # opening the tab goes fullscreen
pnpm test:vendored           # repack table ↔ plugin dependency table (no npm: aliases, no aggregator)
pnpm test:installed          # install smoke: assert on what was **installed into a profile**
                             # (default <DSH_HOME>/profiles/web): every `files` entry present, repack
                             # packages complete for this platform, no missing natives, the installed
                             # copy imports, the tree is in place — nothing the repo suite can see
pnpm test:metadata           # plugin-page icon & copy contract: icon relativeness / media-type whitelist /
                             # realpath inside the package / ≤256 KiB / covered by `files`; dictionary
                             # en.json anchor, language ids, identical key sets, copy length caps, and the
                             # silent "dictionaries must be exported" guard
```

**The dist-tag policy is unchanged**: `release.yml` only publishes `next` and never touches `latest`; `latest` is
still moved by hand with `pnpm run promote -- <version>` after a restart of `dsh web` confirms the build is good.

Release flow (now it is just a tag):

```powershell
# 1) bump package.json's version → commit to main → wait for ci.yml to go green
# 2) install it locally into the web profile, restart DSH, confirm it works
git tag v0.3.47; git push origin v0.3.47   # 3) release.yml rebuilds the tarball, publishes next, opens a Release
pnpm run promote -- 0.3.47                 # 4) promote latest by hand once confirmed
```

One-time setup (repository / account side, no files involved):

- **npm trusted publishing (recommended, no long-lived credential)** — two equivalent routes to create a trust
  relationship that lets **only this workflow** publish the package:
  - **CLI (one command, dry-run verified locally)**:

    ```
    npm login                                   # already jinsiyu? skip
    npm trust github dsh-code-server-app --file release.yml \
      --repo jinsiyu/dsh-code-server-app --allow-publish
    ```

    `--allow-publish` is **required** (without it the entry is created but cannot publish);
    `--file` takes the bare filename (`release.yml`), npm expands it to
    `.github/workflows/release.yml`; the command itself **requires 2FA** (it will ask for an OTP).
    In a sandboxed shell, an `EPERM … npm-cache` error means the npm cache is not writable —
    point it at a writable directory with `npm_config_cache`, and do **not** put `--cache` before
    `trust` (that breaks npm's subcommand parsing with `Unknown positional argument: github`).
    Verify with `npm trust list dsh-code-server-app` (that endpoint can return 403 for older tokens —
    then check the Trusted Publisher list on the npm website instead).
  - **Web UI**: npmjs.com → `dsh-code-server-app` → Settings → Trusted Publisher → GitHub Actions:
    Organization/user = `jinsiyu`, repository = `dsh-code-server-app`, workflow filename = `release.yml`,
    **environment name left empty** (the release job declares no `environment:`).
  - Semantics: this trust relationship means "**anyone with write access to this repository can publish
    this package**" (npm's own wording).
  - Alternative: add an `NPM_TOKEN` repository secret and set the repository variable
    `NPM_AUTH_MODE=token` (that mode does not attach provenance). Note npm is restricting legacy
    2FA-bypassing tokens, so OIDC is the durable option — once it works, delete the token.

**Authentication for `repacks.yml` (the platform-specific sub-packages)** — two routes; the workflow picks
one itself (with no `NPM_TOKEN` it uses OIDC):

- **A. `NPM_TOKEN` (least friction today)**
  1. npmjs.com → avatar → **Access Tokens** → **Generate New Token** → **Granular Access Token**;
  2. any name (e.g. `github-actions-repacks`) and an expiry (90 days is fine);
  3. **Packages and scopes** = **Read and write**, tick only the **`@jinsiyu`** scope (not "All packages");
  4. you **must** tick **"Bypass two-factor authentication (2FA)"** — otherwise an unattended publish
     stalls waiting for a one-time password;
  5. the token is shown **once** — copy it immediately;
  6. GitHub repository → Settings → Secrets and variables → **Actions** → **New repository secret**,
     the name **must** be `NPM_TOKEN` (that is what the workflow reads).
  ⚠️ Per npm's announcements: since 2026-07-31 bypass-2FA tokens can no longer perform account/package
  management, and **from January 2027 they lose direct publish** (only reading private packages plus staging
  a publish, which a maintainer approves with 2FA) — so plan to move to B.
  - **How to read a failed publish** (`publish-repacks.mjs` first runs a token health check: it prints only
    the token's length and shape, never its content, then uses `npm whoami` to prove it authenticates):
    · `E401` / `ENEEDAUTH` ⇒ **the token value is wrong**: surrounding quotes or a trailing newline, a
    truncated paste, or a revoked token ⇒ generate a fresh one and paste it again (a granular token looks
    like `npm_…` followed by a long random string; a classic one is a 36-character UUID);
    · `npm whoami` succeeds but publishing returns **`EOTP` (This operation requires a one-time password)**
    ⇒ **the value is fine**, what is missing is a permission attribute: the token does not have step 4's
    **"Bypass two-factor authentication (2FA)"** ticked. npm also requires 2FA for the **first publish of a
    new package name**, and a trust entry cannot exist before the package does ⇒ the first publish has to be
    done locally with `npm publish <tgz> --access public --tag next` and an OTP (publish only that target's
    own `-<target>` packages; do not re-publish the already-published tree package), after which one trust
    entry per new name switches those packages to OIDC.
- **B. per-package trusted publishing (the durable route)**: npm trust entries are **per package**
  (since 2026-09 a package may have several, but there is **no scope-level** entry), so these 25 packages
  need 25 entries. Generate the commands, then run them one by one after a single browser authorization:
  ```powershell
  node -e "const t=require('./lib/vendored.json');const p=require('./package.json');const tree=Object.keys(p.dependencies).find(n=>n.endsWith('/dshcs-vscode-server'));const names=[tree,t.modules.flatMap(m=>m.platform?t.targets.map(x=>m.package+'-'+x):m.package)];require('fs').writeFileSync('trust-all.txt',names.flat().map(n=>'npm trust github '+n+' --file repacks.yml --allow-publish -y').join('\n')+'\n')"
  Get-Content trust-all.txt | ForEach-Object { Invoke-Expression $_ }
  ```
  Afterwards delete `NPM_TOKEN` (the workflow then uses OIDC). npm also lets each entry be **staging-only**
  (a version only goes live after you approve it with 2FA) — safer, but each batch then needs manual
  approvals for several versions.
  Verify with `npm trust list <package>`, which should show `file: repacks.yml` and
  `repository: jinsiyu/dsh-code-server-app` (all 25 packages are required — a missing one fails at publish
  time with "no matching trust configuration", and that line shows up as an annotation in the run without
  needing a token).
- **Verifying that route (without waiting for a real publish)**: `repacks.yml` has a `probe-oidc` job that does a
  **staged** publish for four real sub-package names (`vscode-fs-copyfile`, `node-pty`,
  `kerberos-win32-arm64`, `vscode-server`), with versions like `2.0.1-oidc-probe.<run>`.
  This only works from CI: OIDC tokens are minted at run time, and a trust entry matches on
  repository + **workflow filename** + package name — which is also why the probe has to live in
  `repacks.yml` itself. `npm stage publish` follows exactly the same auth path as `npm publish`, but the
  version lands in the staging queue and **never in the registry's published version list** (the script
  re-checks that with `npm view <pkg> versions`), so no version number is consumed and no dependency
  resolution changes. Trigger it either from Actions → repacks → Run workflow with `probe_oidc` checked, or
  token-free by committing the sentinel `.github/oidc-probe.enabled` and pushing. Results are emitted as
  `::notice::` / `::error::` annotations, readable on a public repo without logging in
  (`GET /repos/jinsiyu/dsh-code-server-app/check-runs/<id>/annotations`). Afterwards **reject** the staged
  probe versions (`npm stage list`, then `npm stage reject <id>`; needs 2FA on your machine) — do **not**
  approve, since approving is what would turn a probe into a real version. Delete the sentinel file to
  return to "no automatic probe".

Things you must know:

- **`release.yml` rebuilds the tarball on the runner; it does not upload the file built on your machine.** Same
  commit + same pinned tree version ⇒ same content, the only differences being the `platform` / `preparedAt` /
  `sizeMB` metadata in `vendor/VENDOR.json` (at runtime only `codeServerVersion` and `productPath` are read).
  That is why step 4 above still installs into the web profile before promoting `latest`.
- **CI never runs `pnpm pack`**: on a fresh clone its `prepack` pulls `code-server@latest` from the registry, which
  does not match the tree version pinned in `dependencies` (it would break the "tree package is pinned exactly"
  assertion). Packing happens only in `release.yml`, after
  `node scripts/vendor-vscode-server.mjs --version <pinned>`.
- **Release gates** (any failure stops the run; `next` is never advanced): tag ≠ `package.json.version`, the
  version already exists on npm, the tree version does not match (`test:vendored`), the suite fails, or the
  tarball manifest / the two real-install legs disagree. (0.3.59 dropped one gate: the panel renderer no longer
  needs to match the deployed DSH UI — it *is* that instance.)
- `@deepseek-ai/schemastery` is a **devDependency** (pinned to 3.18.2, the version the deployment uses):
  `lib/index.js` normally takes it from the DSH deployment (in production, the copy hoisted inside the
  profile), and a clean clone / CI runner has no DSH at all — without this devDependency the `apply`-style
  tests throw `schemastery not found`. It never ships to users (devDependencies are not installed for a
  dependency). A CI job that actually deploys DSH is possible (`@deepseek-ai/dsh` is public on npm), but it
  pulls the whole harness (~1.3GB profile), so it belongs in a slower job, not on every push.
- The reverse case — an **installed copy** (not a repo checkout) has no repo `node_modules` — is why the
  deployment-layout table in `lib/dsh-resolve.mjs` must cover every real layout: since 0.3.49 it knows the
  running deployment (`argv[1]`/`execPath` resolution), `%APPDATA%\npm`, `npm --prefix` (`~/.npm-global`),
  pnpm global, nvm, system `/usr/local|/usr`, and the `$DSH_HOME` profile level. The 0.3.48 Linux install-smoke
  leg (CLI installed into `~/.npm-global`) failed precisely because that table was too narrow (the smoke threw
  `schemastery not found` and `publish` was skipped); regression: `scripts/test-dsh-resolve.mjs` builds each
  layout in a temp directory, since a developer machine never hits them by accident.
- The first release must use a **version that has never been published** (npm versions are immutable).
  `release.yml` supports a `workflow_dispatch` **rehearsal** (full pipeline, nothing published) — run it once
  before pushing a real tag.
- `pnpm-lock.yaml` is **committed** now (CI installs with `--frozen-lockfile` and the cache key is derived from
  it); it is not in `package.json`'s `files` allow-list, so it never ships in the npm package.

## Install the plugin (one command; all dependencies installed by the package manager)

```powershell
# no postinstall in the package → no pnpm approve-builds / allowBuilds; one command installs everything
dsh plugin --profile web add dsh-code-server-app@0.2.1
# a local tarball works the same way:
dsh plugin --profile web add C:\Users\User\Desktop\dsh-code-server-app\dsh-code-server-app-0.2.1.tgz
```

Ready to use immediately — **no second step, no "Install environment", no install-guide modal**.
The main package is only **~361KB** (the plugin's own code plus the launcher); everything else is dependencies:

- **the VS Code tree** (`lib/vscode` 205.9MB + `out/browser` + `src/browser`) is a **platform-independent package**
  `@jinsiyu/dshcs-vscode-server@<code-server version>` declared in the plugin's `dependencies`; it runs from
  `<profile>\node_modules\@jinsiyu\dshcs-vscode-server\vscode` (the old full tree at
  `@jinsiyu/dshcs-code-server/code-server` and the 0.1.37 platform sub-packages are **no longer recognised**);
- the **pure-JS part** of VS Code's inner dependencies (37 packages: xterm / katex / typescript / ws / tar / @hpke/core / libsodium-wrappers …) is
  declared in the plugin's `dependencies` and installed by pnpm into the profile's `node_modules` (hoisted);
- the **binary part** comes entirely from `@jinsiyu/dshcs-*` sub-packages, declared **directly on the plugin's own
  dependency table** (since 0.3.45): the 4 platform-independent repacks (`node-pty` /
  `@parcel/watcher` / `@vscode/fs-copyfile` / `@vscode/proxy-agent`) go into
  `dependencies` under their real names; the 8 platform-specific ones (`@vscode/sqlite3` / `spdlog` / `kerberos` /
  `deviceid` / `native-watchdog` / `windows-registry` / `windows-process-tree` / `windows-ca-certs`) go into
  `optionalDependencies` once per target (real names + their own os/cpu gates), so one command picks the right arch;
  the **original names** are restored at runtime by junctions created from `lib/vendored.json`;
- consequently the dependency graph contains **no package with pre/install/postinstall or a `binding.gyp`** →
  no profile `allowBuilds`, no build script ever runs, and **the user machine needs no C++ toolchain**;
- **upgrading the plugin no longer re-downloads the tree**: the tree package is cached by version
  (~59MB, ~170MB unpacked).

### Install mechanism (why it is built this way)

- **The pnpm 11 hard constraint**: any package in the dependency graph whose manifest has
  `preinstall|install|postinstall` (or that ships a `binding.gyp`/`.hooks`) counts as "needs building" and must be
  approved by the **host profile's** `pnpm-workspace.yaml` via `allowBuilds`, otherwise `dsh plugin add` exits 1 with
  `[ERR_PNPM_IGNORED_BUILDS]`. A dependency's own `pnpm.allowBuilds`, `.npmrc`, `patch:` protocol and
  `optionalDependencies` do not help (measured 2026-09, pnpm 11.25);
- **the tree** is prepared at pack time with `npm install code-server@<version> --ignore-scripts` (skipping the official
  `sh ./postinstall.sh`, which cannot run on Windows), then `scripts/vendor-vscode-server.mjs` keeps **only the VS Code
  tree**: `lib/vscode/**`, `out/browser/**`, `src/browser/**` plus the license files are copied to `vendor/vscode/`, and a
  generated root `package.json` records the upstream code-server version. code-server's own `out/node/**` and its 136
  runtime dependencies **no longer ship** — they are replaced by `lib/launcher.mjs`;
- **the packages that need a toolchain** are repacked into `@jinsiyu/dshcs-*` by `scripts/vendor-repacks.mjs`:
  the compiled package directory is copied and its `scripts` / `files` / `binding.gyp` / `.hooks` / `.npmignore` are
  **removed** (the built `.node` and every runtime file stay) → sibling packages in its dependency list become `npm:`
  aliases → platform-specific ones get `os`/`cpu` plus a `-<platform>-<arch>` suffix. For win32 targets the script also
  verifies each `.node` PE machine (0x8664=x64 / 0xaa64=arm64) so a cross-compiled artifact cannot ship the wrong arch;
- **how the original names come back** (since 0.3.45): a repack's real name is `@<scope>/dshcs-<name>` while VS Code
  imports `node-pty` / `@vscode/sqlite3`; pack time writes the "original name → real name" table into
  `lib/vendored.json` (shipped with the plugin) and `lib/native.js` creates `<tree>/node_modules/<original name>`
  junctions to the real directories (idempotent, self-healing).
  **Why the old "platform aggregator + `npm:` aliases" is gone**: pnpm's incremental hoisted install drops those
  aliased packages when they sit inside an **optional subtree** (measured: 9 of 16 missing) while dsh-desktop
  validates the dependency graph right after the install ⇒ the first install always failed with `requires missing`;
  with real-name direct dependencies the same install command plus the validator's own predicate passes end to end
  (reproduction in `docs/desktop-first-install-root-cause.md`);
- **resolution path**: the host finds the tree with `require.resolve('@jinsiyu/dshcs-vscode-server/package.json')`
  (then the inner `vscode/` directory) and the entry is `vscode/lib/vscode/out/server-main.js`; VS Code's inner deps are
  resolved upwards from that root (`vscode/lib/vscode/node_modules` → package `node_modules` → `<profile>/node_modules`).
  The old full tree (`@jinsiyu/dshcs-code-server`) and the in-package `vendor/code-server` are **no longer
  recognised as fallbacks** — they were deleted with the old-generation branches;
- **runtime layout self-healing** (`ensureRuntimeLayout()` in `lib/native.js`, idempotent, run **at activation before
  `envCheck` and again before every start**): the host adds two kinds of **junctions** (Windows junctions / POSIX dir
  symlinks) plus one stub package into the tree:
  1. `ensureAliasLinks()`: links the 16 **original names** listed in `lib/vendored.json` into `<tree>/node_modules`
     — the real-name packages live in the plugin's dependency graph, and `lib/vscode/out/server-main.js` uses
     **ESM imports** (ESM ignores `NODE_PATH`), so a missing link means an immediate 500;
  2. `ensureInnerModuleLinks()`: restores VS Code's **inner dependency directories**
     `lib/vscode/node_modules` and `lib/vscode/extensions/node_modules` from the two `package.json` files — the trimmed
     tree ships neither, and code that builds dependency paths explicitly (e.g. the bundled TypeScript extension looking
     for `<ext>/../node_modules/typescript/lib/tsserver.js`) otherwise reports
     "VS Code's tsserver was deleted by another application…" (measured with 1.136.1).
  3. `ensureExcludedModuleStubs()`: provides a minimal stub for a dependency that the repack **excludes on
     purpose** but upstream now imports **statically**. Currently only `@microsoft/copilot-sdk` (as of VS
     Code 1.150; 1.146–1.149 called it `@github/copilot-sdk`): `server-main.js` has always had a top-level
     `import{CopilotClient,RuntimeConnection}from"@microsoft/copilot-sdk"` (used by the agent-host
     certificate commands) and `agentHostMain.js` also wants `createAttributedPermissionResult`, which the
     stub exports too. The stub only makes **resolution** succeed (it exports those names and throws with an
     explanation when constructed/called); its version comes from the tree manifest's dependency range, and a
     real package installed in that spot (no `dshcsStub` marker) is never touched. Why not ship the real one:
     the per-platform runtime package `@microsoft/copilot-sdk-<platform>` is **187MB / 98 files** unpacked
     and pulls `koffi` (install scripts) —
     the very reasons the repack excludes Copilot wholesale.
> **Size note** (win32-arm64, 56 packages measured against the registry): the plugin tarball is **~361KB**;
> `@jinsiyu/dshcs-vscode-server` is **~59MB** (~170MB unpacked); the 8 platform-specific sub-packages add
> 42.5MB (~174.2MB unpacked) and the 4 platform-independent ones 7.5MB (~27.1MB unpacked).
> A full install downloads roughly **150MB** (~523MB unpacked). Neither `vendor/` nor `repack/` is committed to git (see `.gitignore`).

> **Upgrading from ≤ 0.1.43**: the tree package used to be `@jinsiyu/dshcs-code-server` (the full code-server tree with
> `out/node` and 136 runtime deps) and is now `@jinsiyu/dshcs-vscode-server` (the trimmed tree); **the old package name
> and the old platform sub-packages are no longer recognised as fallbacks** — only the current layout remains (see
> "Tree and install-location resolution"). The install command is unchanged
> (`dsh plugin --profile web add dsh-code-server-app@<version>`), and pnpm drops the old
> `dshcs-code-server` sub-package. The current version still defaults to `serve: loopback` (equivalent to 0.1.43);
> switch to `serve: dsh` for same-origin mounting.

> **Upgrading from ≤ 0.1.35**: the old install root `<profile>\.code-server-app` (~1.4GB of inner dependencies) and the
> "Install environment" step are both unnecessary — and that probing was **deleted with the old-generation branches**:
> the plugin no longer detects the directory and no longer logs a "safe to delete" hint, so leaving it in place is
> harmless. To clean it up, run
> `Remove-Item -Recurse -Force <profile>\.code-server-app`. Old entries such as `dsh-code-server-app: false` left in
> the profile's `pnpm-workspace.yaml` can go too (the current version needs no build approvals at all).

> **Uninstall**: `dsh plugin --profile web remove dsh-code-server-app` is enough; the tree package and the native
> packages are separate dependencies, so for a full cleanup also remove `@jinsiyu/dshcs-vscode-server`
> (or `pnpm remove` it inside the profile). Only a profile that was upgraded from ≤ 0.1.43 can still carry the old
> tree package `@jinsiyu/dshcs-code-server` and the old install root `<profile>\.code-server-app` — delete those by
> hand (the plugin no longer recognises them).

### Why the client half has no build step (since 0.3.58)

**`lib/client.js` *is* the source** — hand-written, committed, not minified. What was removed: `src/**`
(five ES modules), `scripts/build-client.mjs`, `client.banner.js` / `client.footer.js`, and the
`build:client` step in `prepack`/CI/release.

Why it can go away: DSH loads the client entry as a classic `<script src>` (`/plugins/<pkg>/client.js`), so it
**must be one file** in the `window.__ModuleLoader__.load({id, factory})` shape (no ES modules; package-local
splitting would need `require.async('client.*.js')`, which this plugin does not use). If the artifact can only be
a single file, it may as well be the source: no intermediate artifact, no bundler, and no "I forgot to rebuild".

Costs and rules (read before editing `lib/client.js`):

| Rule | Why | Enforced by |
|---|---|---|
| No top-level `import`/`export`/`await` | syntax errors in a classic script ⇒ the whole client half fails to load (empty UI) | `pnpm test:client-entry` E1 + the harness really loading it (E3) |
| `require(...)` may only name DSH module-table seed words (`react` / `react/jsx-runtime` / `react-dom/client` / `@deepseek-ai/dsh-client-ui-primitives`) | the DSH module table is frozen; anything else throws "unknown module" | E1 (and, when a local DSH install exists, it cross-checks the real `staticModules` list word by word) |
| Every section's top-level identifiers share one scope | after inlining, a `var`/`function` collision is a **silent overwrite** (real hit: `state` existed in both the surface and the plugin body — the former is now `surfaceState`) | no automatic guard ⇒ grep before adding a top-level name |
| The claim-types section is a **copy** | a classic script cannot reach the host module `lib/claim-types.js` | E2 compares both over a sample table |

Size: ~114 KB uncompressed (was a 49.7 KB minified artifact) — a one-time download; the rev/caching mechanism is
unchanged. Test hook: the entry exports `__internals` only when `window.__dshcsTestHooks === true` (used by
`test-workspace-cwd.mjs` / `test-sidebar-fullscreen.mjs` to call pure functions); DSH never sets that flag.

### Why the "ask DSH" dialog has no build step

The dialog's panel (conversation stream, collapsible thinking rows, approval cards, input box) lives **inside
`lib/client.js`** — hand-written, committed, with no artifact, no `/ask/bundle`, no injected `<script>` and no fake
`acquireVsCodeApi`.

Why it can work that way: the dialog already runs **inside the DSH page**, and the shell's module table
(`staticModules` of `dsh-web-frontend`) freezes `react` / `react/jsx-runtime` / `react-dom` / `react-dom/client` /
`@deepseek-ai/dsh-client-ui-primitives` / … — so the panel simply requires them:

- the renderer, the design tokens, the KaTeX styles and the shiki grammars **all come from the page** (the same
  instance the DSH UI uses) ⇒ typography matches the UI and a version mismatch is impossible;
- the panel creates its own React root via `require('react-dom/client')` (its container is the dialog's own div);
- opening the dialog has no "fetch + parse + execute" step to wait for — there is no artifact.

Costs and rules:

| Rule | Why | Enforced by |
|---|---|---|
| CSS injected into the page may only target `.dshcs-*` | the styles land in DSH's own document; touching `:root`/`body` would restyle the whole UI | `pnpm test:ask-panel` P3 (every selector + a ban on at-rules) |
| Every `var(--vscode-*)` needs a fallback | the DSH page has no `--vscode-*`; a bare `var()` is invalid at computed-value time ⇒ transparent buttons/inputs | P3 |
| A component with hooks may only be written as `React.createElement(Name, …)` | there is no JSX here; `Name({…})` puts the child's `useState` into the parent's hook chain, and a changed branch throws "Rendered more hooks than during the previous render" | P4 (source-level lookbehind regex) |
| Official components must be resolved as "function **or** `{$$typeof}` object" | `MarkdownText` is a `React.memo` product (an **object**); testing `typeof === 'function'` silently degraded every body to `<pre>` | P4's `askComponent` cases |
| Missing seed words / official components must degrade | the panel is the primary path; a blank panel means asking is broken | P5 (`<pre>` body, native `button`) + an error boundary |
| Three message routes (ask / approve / close) | panel and shell share one window (no postMessage), so messages must reach `/ask/send|approve|close` | P6 |

The extension side has no build step either: it is plain JS (`extension.js` + `lib/*.js`) and only reports intent.
Those two "no build step" claims are guarded by `pnpm test:client-entry` / `pnpm test:ask-panel` (the panel itself)
and `pnpm test:ask-dialog` (the wiring, plus "not one trace of the build chain may remain").

### Development: install from source (changes take effect immediately)

```powershell
dsh plugin --profile web add C:\Users\User\Desktop\dsh-code-server-app
```

> A source path installs via `link:`. On a dev machine without `vendor/vscode`, run
> `pnpm run vendor:vscode -- --dev-links` first (the old-generation fallback to an in-package
> `vendor/code-server` is **gone**, so `vendor/vscode` must exist). Dependencies (inner JS deps + the platform aggregator) are installed by pnpm
> too — but the not-yet-published local `@jinsiyu/*` packages must either be published first, or the
> `repack/tgz/*.tgz` files must be installed into the profile as `file:` dependencies.
>
> **Changing the client half / the ask dialog**: edit `lib/client.js` directly (it is **hand-written source**:
> no build step, no `src/**` layer; the format rules are in that file's header and are enforced by
> `pnpm test:client-entry` and `pnpm test:ask-panel`). After installing into a profile a hard refresh picks it up.
> **Changing the extension**: edit `assets/extensions/dshcs-editor-bridge/{extension.js,lib/*.js}` (plain JS, no
> build). The IDE side needs one restart to load the new extension code, because the extension host caches loaded
> extensions.

### Pack-machine environment (the user machine needs nothing)

**A toolchain is needed at pack time only — never on the user machine.**

| Env | Version / requirement | User machine | Pack machine |
|---|---|---|---|
| Node.js | **v24.x** (latest code-server requirement; v24.13.1 here) | required | required |
| npm / pnpm | npm ships with Node; pnpm comes from DSH | required (installs deps) | required |
| **MSVC build tools** | **VS Community 2026 + C++ desktop workload** | ❌ **not needed** | pack time (14 native packages) |
| **VS Spectre-mitigated libs** | one set for ARM64 **and** one for x86/x64 ("MSVC v14x Spectre-mitigated libs") | ❌ not needed | pack time (otherwise MSB8040) |
| Python | **3.13.x** | ❌ not needed | pack time (node-gyp) |
| node-gyp | **13.x** (older versions don't recognize VS 2026) | ❌ not needed | pack time |

> **Packing still works without the Spectre libs**: when a package fails to compile, `vendor-repacks.mjs` downgrades
> `SpectreMitigation` to `false` in that architecture's `*.gyp` files and retries (only the Spectre hardening is
> lost, functionality is unaffected) and says so in the log.

### Windows native build notes (pack time, verified locally ARM64)

- **VS needs the Spectre-mitigated libraries** (MSB8040): Visual Studio Installer → Individual components →
  "MSVC v14x Spectre-mitigated libs" — **install the ARM64 and the x86/x64 sets separately**.
- **node-gyp 13.x** (9.x does not recognize VS 2026): `npm install -g node-gyp@latest`.
- **x64 cross-compiling**: `vendor-repacks.mjs` uses `npm install --os=win32 --cpu=x64 --ignore-scripts` to fetch
  the packages, then `npm rebuild --arch=x64` per package; the resulting PE machine types were verified
  (kerberos / sqlite3 / spdlog …).
- Latest code-server requires **Node v24**.
- If you don't need the self-contained install (e.g. a global code-server already exists), skip it:
  the plugin falls back to a configured/PATH `bin` (see the "Config" table).

### Upgrading the VS Code tree (upstream = a code-server release)

- **The version is decided at pack time**: `pnpm run vendor:latest` (= `--force`) pulls the tree of the npm **latest**
  release; or use `pnpm run vendor:vscode -- --version 4.151.0` / `DSHCS_CODE_SERVER_VERSION`.
  With an existing `vendor/vscode`, a plain `pnpm pack` never upgrades (it is a no-op).
  **Source-tree precedence (fixed in 0.2.13)**: an explicit `--from` uses that tree, while an explicit
  `--force`/`--version` now **always goes to the registry** — before the fix a local source tree won
  (`defaultSourceTree()` hit `vendor/code-server` or an installed profile tree first), so the documented
  "`vendor:latest` takes latest from the registry" silently kept the old version (hit while upgrading to 0.2.13:
  the bundled tree stayed at 4.136.2). A run with neither flag still reuses a local tree to save the download.
- **Sync the inner dependency pins when the tree changes**: in `--reuse` mode the pure-JS install set is read from
  the **plugin's package.json**, so update those pins from the new tree's `lib/vscode/package.json` first
  (this time: 10 `@xterm/*` beta bumps). The rule is "only move a pin that no longer satisfies the new range",
  which keeps already-newer pins such as `cookie`/`ws`/`tar`/`node-addon-api` from being downgraded.
- **Check first**: `pnpm run vendor:check` prints the bundled version / upstream latest.
- **A version bump means rebuilding and republishing the sub-packages** (all with the same script):
  1. `pnpm run repack:build -- --target win32-arm64,win32-x64 --pack` → the new tree package
     (`@jinsiyu/dshcs-vscode-server@<new version>`) and the natives rebuilt against the new inner dependencies (the
     script also rewrites the plugin's pure-JS `dependencies`, writes the 12 repacks under their real names into
     `dependencies` / `optionalDependencies`, and rewrites `lib/vendored.json`);
  2. `pnpm run publish:repacks` → publish; then bump the plugin version → `pnpm pack`
     → publish the plugin.
- **Upstream changed its dependency manager (pnpm as of 4.146.0)**: `lib/vscode` no longer ships
  `npm-shrinkwrap.json` but `pnpm-lock.yaml` + `pnpm-workspace.yaml` (`extensions/` has its own too,
  lockfileVersion 9.0). npm cannot read a pnpm lock, so a plain `npm install` resolves 23 of the 51 direct
  dependencies past the lock (`@parcel/watcher` 2.6.0, `@vscode/deviceid` 0.1.6, `koffi` 3.3.4 …) and the
  artifacts stop matching the versions in the tables. The generator therefore installs **from the lock**:
  `--lockfile-only --no-frozen-lockfile` first (to align the checksum/config — the upstream `.pnpmfile.mjs`
  is a build-time file the tarball does not carry, so an empty-hooks stub is written; the `packages:` list and
  `ignoredOptionalDependencies` are dropped, `minimumReleaseAge` set to 0, `packageImportMethod: copy`), then
  it verifies **no already-locked package changed version** (set additions/removals are fine: 13
  `@parcel/watcher-<platform>` optional packages appear), and finally installs with `--frozen-lockfile`.
  The repacks CI legs therefore install pnpm (`pnpm/action-setup`, version from `packageManager`).
- **Upstream 4.150.0 flipped pnpm from `nodeLinker: hoisted` to `isolated`**: every direct dependency in
  `node_modules` becomes a symlink into `.pnpm/`, and the generator's `collect()` only accepts real
  directories (`Dirent.isDirectory()` is false for links) ⇒ an isolated tree yields zero packages (the first
  `--tables-only` run on 4.150.0 died with a `TypeError` inside `analyze()`). `normalizePnpmRoot()` therefore
  forces `nodeLinker: hoisted` again: the lock still pins every version, only the layout changes, so the
  version contract of the analysis and the artifacts is unchanged.
- **Upstream 4.151.0**: the direct-dependency list is still 50 entries with no additions or removals; the
  only repacked module that changed version is `@vscode/proxy-agent` (`^0.46.0` → `^0.47.0`, lock 0.47.0) ⇒
  pin 0.47.0 and republish that sub-package. Four pure-JS direct pins follow the lock: `@vscode/diff`
  0.0.2-175 → 0.0.2-176, `tar` 7.5.22 → 7.5.24, `ws` 8.21.0 → 8.23.1, `zod` 4.4.3 → 4.6.7;
  `@microsoft/copilot-sdk` 2.0.10-unstable… → 2.0.12-unstable… (still EXCLUDEd wholesale; the stub version
  is read from the tree manifest at runtime).
- **When upstream drops a module from the dependency graph**: declare it in `scripts/repack-platforms.json`'s
  **`dropped`** list — deleting it from `modules` alone is **not** enough, because the generator's
  "keep entries this analysis cannot see" branch resurrects old table rows verbatim (measured 2026-09-30 while
  dropping `koffi`). `dropped` is honoured in both places (analysis + keep branch), so one rebuild removes it from
  `lib/vendored.json` and the plugin dependency table; `test-vendored-table.mjs` guards against its return.
  Example: only `@microsoft/copilot-sdk` (already excluded by `EXCLUDE`) depends on `koffi`, no code in the tree
  imports it, and our repack never contained a native binding (`cnoke` build disabled by `allowScripts: false`).
  Second example: `@microsoft/mxc-sdk` was still a direct dependency of the 4.141.0 tree, but the 4.143.1 upstream
  manifest and `npm-shrinkwrap.json` no longer contain it and a whole-tree grep finds nothing ⇒ moving it to `dropped`
  removes a 68 MB package with no caller from both the plugin dependency table and `lib/vendored.json`.
- `productPath` (`<quality>-<commit>`, part of the client WebSocket path) is **computed from `lib/vscode/product.json`**,
  so upgrading the tree needs no code change — but the routes are registered at activation, so restart `dsh web` afterwards.
- **No runtime auto-upgrade anymore**: nothing fetches latest at startup; the version is fully determined by the bundled artifact.
- Bundled locally right now: the tree of `code-server@4.151.0` (VS Code 1.151.0, `productPath=stable-65ea9ef6…`).

### Tree and install-location resolution

**Only two candidates remain** (since 2026-10-01): `@jinsiyu/dshcs-vscode-server/vscode` (**the real layout since
0.2.0**) > the in-package `vendor/vscode` (development). The old-generation fallbacks —
`@jinsiyu/dshcs-code-server/code-server` (the full tree, 0.1.40–0.1.43),
`@jinsiyu/dshcs-code-server-<platform>-<arch>/code-server` (the 0.1.37 platform sub-packages) and the in-package
`vendor/code-server` — plus the old install root `<profile>\.code-server-app` (probing and the "safe to delete" log
line alike) are **all deleted**: if the current layout is missing, startup fails instead of silently landing on an
old directory.

## Settings (since 0.3.50: the plugin page)

The settings surface is **one seat + one data channel** (since 2026-10-01):

| Seat (declaration-driven: `slots.inject` only fires for a declared slot) | Data channel (capability probe) |
|---|---|
| `plugins.bundle.config`, **key = package name** `dsh-code-server-app` — plugin page → `dsh-code-server-app` → the settings block sits **between the description and the rows** (the page draws title/icon/crumb itself; we only render the form + save control) | `ctx.configForms.get('code-server')` — the configuration **is the plugin entry's own `Config`**, and the only write path is one atomic `mutate(ops, revision)` |

> The old-generation lines (the rc line's old seat `settings.plugin.item` + old channel `ctx.settingsScope`, and
> 0.1.6-alpha.2's {new seat, old channel} combination) were **deleted wholesale** with the old-generation branches —
> both UIs (web and desktop) are on this 0.2 generation now, so the seat × channel matrix is no longer needed.
> One rule still holds: **the channel is always probed at runtime, never declared in `inject`** — putting
> `configForms` into `inject` leaves the entry **pending forever** on a host without that service, and the
> right-sidebar tab, the settings block and the resident preload **all vanish together**, leaving only
> `web boot: 1 entry did not activate` / `pending (waiting for service: …)` in the log. So the client `inject`
> keeps only the universally present `['slots']`, and `configForms` is only reached through
> `ctx.get('configForms')` (property access to an undeclared service throws in DSH).
> Regression: `pnpm test:client-seat` (one seat × one channel: injection guard over the 4 seat-declared ×
> channel-present combinations + anti-assertions that the old seat/channel must not come back + a missing channel
> must leave the sidebar tab and the resident preload untouched).

**Configurable fields** (these fields carry `.volatile()` in the host
`Config`, so saving re-resolves that leaf **in place** without remounting the plugin):

| Key | Default | Description |
|---|---|---|
| `claimExtensions` | `*` + three exclusion groups (preview-friendly / executables / Office; full lists in the "Claim types" section) | **Claim types** (0.2.11, replaces 0.2.5's `fileOpenScope`): decides by extension which files go to VS Code, semicolon-separated; `*` claims every other type, `!ext` excludes (exclusion wins). The default leaves the four categories DSH's preview renders well (markdown/html/images/PDF) to DSH and sends everything else to the IDE; an empty value claims nothing. **Scope (session vs absolute) is no longer distinguished** |
| `fullscreenOnOpen` | `true` | **Fullscreen on open** (0.2.9): opening the Code Server tab (including clicking a file) switches the right sidebar to fullscreen (fills the window); off keeps DSH's default push mode (side by side with the conversation). Only the moment of opening is affected — a manual "Exit fullscreen" is never fought back |
| `keepResident` | `true` | **Resident in background**: on, the host preloads the IDE into a parked surface right after start — switching tabs or collapsing the sidebar never reloads it and the first open needs no cold start; off loads it only when the panel is opened (saves memory) |
| `fim` | `false` | **FIM completion (experimental, 0.3.61)**: when on, pausing while typing shows a grey inline continuation (Tab accepts, Esc discards). **Off by default** — it is the only capability of this plugin that sends content out (a bounded slice of code around the cursor, per completion), and those calls **do not enter DSH's token accounting**, so usage is visible only in the IDE status bar. See the "FIM completion" section |
| `fimDebounceMs` | `250` | **FIM · pause in milliseconds** (0.3.62): how long typing must stop before one completion request is sent. Effective range **100–3000 ms**, clamped on save (same rule as the host); empty/invalid falls back to 250 |
| `fimMultiline` | `true` | **FIM · allow multi-line completions** (0.3.62): off means the host returns the first line only (an empty first line = no completion this time). The model does invent insertions where none are needed, and multi-line amplifies that noise |
| `fimDisableGlobs` | empty | **FIM · disable by glob** (0.3.62): semicolon/newline separated. `*` does not cross directories, `**` does, a pattern without `/` matches the basename, a pattern with `/` matches any path suffix, and a trailing `/` means `/**`. Examples: `*.md`, `vendor/**`, `**/dist/**`. **Checked on both sides**: the extension first (no request at all), the host again |

Two more fields are **writable but have no row** (as before, so they can be driven from config/settings
documents): `serve` (serving mode, see "Serving mode") and `editorBridge` (editor-bridge switch) — both are
editable in the `cordis.patch.yml` `config` and in settings; changes apply immediately (`serve` on next start).

(Since 0.2.9 the card keeps only those settings (0.3.61 added FIM completion, 0.3.62 its three sub-rows); `windowedOpen` and `reserveComposer` are gone — leftover keys in an old
settings document neither fail nor apply.)

> Changes apply immediately, no dsh restart needed: changes arrive through the `settings/document-updated` event
> and land in the same commit function (the old channel's `scope.watch` was deleted with the old-generation
> branches). The host
> status API returns `keepResident`, `claimExtensions` and `fullscreenOnOpen`, and the client applies them at
> once. **After adding new setting keys, restart dsh web before first use**: the form only offers the
> **volatile** fields of an active, uniquely locatable entry.

Since 0.2.7 the card has **no** "Entry", "dependency install" or "environment check" rows: the entry lives in the sidebar's
guide page (and in DSH's own file clicks), and diagnostics stay out of the UI — the `/api/code-server/status` `env` field still
reports the tree version / `productPath` / server entry, VS Code inner dependencies and **prebuilt native packages**
(platform aggregator name + resolved module count) for scripts, and the DSH host log carries the `[code-server]` lines.

### Plugin-page icon and copy (since 0.3.67)

The **icon and the title/description of the plugin row and card are resolved by the host from package metadata** —
they are not drawn by our client half:

| Item | Source | Hard constraints (host `readPluginMeta` / `iconOf`) |
|---|---|---|
| Icon | `package.json` top-level `"icon": "./assets/favicon.svg"` | must be a **relative path** (absolute paths or any scheme throw); extension must be **svg / png / jpg / jpeg / webp**; must stay inside the package directory after realpath; must be a regular file; **≤ 256 KiB**. The host inlines it as `data:…;base64` for the client's `<img src>` |
| Title / description | `locale/en.json` (the anchor) plus `locale/zh.json`, shaped `{"meta":{"title":…,"description":…}}` | filenames must be language ids and are de-duplicated case-insensitively; **without `en.json` there are no dictionaries at all**; dictionaries are located through the **module resolver**, so `exports` must expose `./locale/*.json` |

Two **silent failure modes** (the UI says nothing, it just degrades): an illegal or missing icon falls back to the
placeholder artwork; dictionaries that are not exported leave the English UI showing the 2000-character
`description` from `package.json` (that one is for the npm page — plugin-page copy always comes from the
dictionaries). Regression: `pnpm test:metadata` (`scripts/test-plugin-metadata.mjs`, which also pins the
"dictionaries must be exported" and "copy length caps" traps).

## Config (`config` in cordis.patch.yml; all have defaults)

| Key | Default | Description |
|---|---|---|
| `bin` | `''` (empty = use the bundled launcher) | Escape hatch: point at an external code-server executable / `out/node/entry.js` to fall back to the old model (bypassing `lib/launcher.mjs`) |
| `host` | `127.0.0.1` | Bind address; `auth: none` only allows loopback (localhost/127.0.0.1/::1) |
| `port` | `0` | Port for loopback mode; **`0` = a random free port assigned per start** (the actual one is written to `endpoint.json` and read back by the host). Give an explicit port to pin it; when that port is taken and no valid `pid.json` exists, startup fails with diagnostics instead of killing a stranger |
| `auth` | `none` | `none` \| `password`; non-loopback host automatically requires password |
| `passwordToken` | `''` | Token for password mode (passed to code-server via the `PASSWORD` env var) |
| `userDataDir` | `$DSH_HOME/code-server/user-data` | User-data isolation directory |
| `extensionsDir` | `$DSH_HOME/code-server/extensions` | Extensions directory |
| `readyTimeoutMs` | `60000` | `/healthz` readiness probe timeout |
| `editorBridge` | `true` | **Editor bridge** (since 0.3.0): the read-only channel between the in-tree `dshcs-editor-bridge` extension and the host (see "Working with DSH"). Off = no `bridge.json`, no `editor_context`/`editor_diagnostics`, the extension stays dormant. `code-server.editorBridge` in the settings document toggles it **live** |

User-level override example (write in `$DSH_HOME/profiles/web/cordis.patch.yml`, using the `- id: code-server` row):

```yaml
- id: code-server
  config:
    port: 8091
    # Explicit (overrides dependency-install probing): a globally installed shim, or any entry.js
    bin: C:\Users\User\AppData\Roaming\npm\code-server.cmd
```

## JSON API (same-origin fetch; identical paths in web and desktop)

**No `webServer` dependency**: the host half registers its routes on DSH Connection's shared `/api` channel through
`ctx.connection.fetch.register`. In the web profile Connection mounts the `/api` prefix on webServer itself (with the
Host/Origin fence and browser auth); in the desktop profile `apps/desktop-host` feeds `/api/*` into the same
`createSharedFetchHandler('/api')` (IPC framed pipe, no HTTP server). The client only writes relative paths
(`fetch('/api/code-server/<op>')`), so both carriers behave identically.

| Method | Path | Description |
|---|---|---|
| GET | `/api/code-server/status` | `{ ok, running, status, host, port, pid, cwd, url, version, error, logTail, adopted }` (also the `env` environment check) |
| POST | `/api/code-server/start` | body `{ cwd? }` (omit cwd to keep the current workspace); idempotent; changing cwd while running only **switches the directory, without restarting the process** (0.2.12) |
| POST | `/api/code-server/stop` | Stop and recycle the process tree |
| POST | `/api/code-server/open-file` | body `{ file }` — writes the signal consumed by the built-in `dshcs-open-file` extension to open the file in code-server |
| GET | `/code-server-bridge/health` | editor-bridge liveness (**unauthenticated**; no editor data). Runs over **local IPC** (named pipe / unix socket), not under `/api`, and needs no `webServer` |
| POST | `/code-server-bridge/sync` | editor bridge: the extension pushes state (`{context, diagnostics, workspace, at}`) and takes back events; `?since=<seq>` is the event cursor. Requires `x-dshcs-bridge-token`, and **any Origin header is 403** |
| POST | `/code-server-bridge/ask` | editor bridge: push an editor question into the current session (`{text, file?, lineStart?, lineEnd?, selection?, languageId?}`); **409** when no session can receive it |
| POST | `/code-server-bridge/event` | editor bridge: extension reports open/close and similar (host log tail). Requires the token |

> `/api/code-server/setup` (the 0.1.36 "Install environment" compatibility no-op) and the `status` `setup` field
> are **deleted** (2026-10-01): now that dependencies are installed by the package manager they had no effect
> left, and keeping them only suggested an "Install environment" step still existed. For the environment
> self-check use `status.env` or the `[code-server]` lines in the host log.

> All four bridge routes carry their own token check — they **cannot** rely on DSH's cookie fence, because the
> extension host has no browser cookie — and they are read-only by construction. See "Working with DSH" above.

> The plugin no longer registers `/code-server/*` webServer-only routes, and the code-server icon is inlined as a data URI
> in the client bundle — the client requests no plugin-owned HTTP resource at all.

## DSH Desktop (no webServer)

- The host half is `inject = ['connection', 'settings']` (**no `webServer`**) — the desktop profile disables webserver/web-runtime
  and the plugin still works: `/api/*` requests travel Electron `dsh-app://` protocol handler → IPC framed pipe → `createSharedFetchHandler('/api')`.
- The right-sidebar tab, guide entry box, file-address claim, and settings card behave the same as in web (code-server remains an
  iframe to the local `http://127.0.0.1:<port>`; the desktop renderer uses `webSecurity: true` with no CSP, so the cross-origin iframe loads).
  The desktop build ships `dsh-client-ui-sidebar-right` in its seed package set as well, so the 0.2.3 "right-sidebar DSH only" rule is
  not a regression for desktop; the only difference is the missing `webServer`, where `serve: dsh` falls back to loopback (that path
  genuinely needs a webServer).
- **The editor bridge works on desktop since 0.3.13**: it runs over local IPC (named pipe) and does not involve `webServer` at all —
  the extension host is a child of the IDE the plugin itself spawned, so both ends are on the same machine. The host injects
  `DSHCS_EXTENSIONS_DIR`, the extension finds `bridge.json`, and `/status` reports `bridge.supported=true` with the pipe name.
- Install into the desktop profile through the **desktop plugin manager** (not the CLI, see below).
- **Desktop installs face a 24-hour supply-chain policy (measured 2026-09-10; this is how 0.2.4 got installed)**:
  - the CLI path is unavailable: `dsh plugin --profile desktop …` is rejected (*"profile "desktop" is managed exclusively by the
    Electron application"*), so desktop installs only go through the app's package transaction (`pnpm add <spec> --save-exact`,
    executed in `~/.dsh/desktop/staging/<uuid>/profile` before activation);
  - that transaction's pnpm (the app bundles **11.7.0**, patched by DeepSeek) runs a **lockfile supply-chain verification** before
    `add` ("Verifying lockfile against supply-chain policies (717 entries)") which requires packages to be **at least 24 h old**,
    otherwise `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`;
  - **the two stages behave differently (measured)**:
    - verifying an **existing lockfile**: `minimumReleaseAgeExclude` is *not* honoured (exact versions and bare package names
      were both tried);
    - **resolution** (no lockfile to verify, e.g. after `pnpm clean --lockfile`): the list *is* honoured, and pnpm even appends
      entries itself (the install log prints *"Added N entries to minimumReleaseAgeExclude…"*);
  - so the working recipe for a **just-published** (<24 h) version on desktop is to start from a clean, lockfile-free profile:
    1. `pnpm clean --lockfile` (**note: it also deletes `node_modules`**, leaving the profile to be reinstalled);
    2. with the app's bundled runtime, run `add <spec> --save-exact --trust-lockfile` in the profile directory
       (runtime/store/config live under `~/.dsh/desktop/pnpm/{store,cache,state,config,home}`,
       `--config.userconfig=…/config/npmrc`, otherwise pnpm fails with `ERR_PNPM_UNEXPECTED_STORE` /
       `…UNEXPECTED_VIRTUAL_STORE`);
    3. the app's boot command (`install --offline --frozen-lockfile --trust-lockfile`) then passes (lockfile matches
       package.json, packages are in the store); if the plugin name is already in `dsh.profile.bundles` nothing else is needed.
  - do **not** try to bypass it with `minimumReleaseAge: 0`: it does clear the check, but that key is **not** one of the policy
    sections the app tolerates (`project-manager.ts` ignores only `minimumReleaseAgeExclude:` / `trustPolicyExclude:` and validates
    the manifest before every `mutate()`), so persisting it makes the app fail with
    *"core package mapping does not match desktop-packages.json"*.
  - Alternatively **wait out the 24 h** and install normally from the plugin manager. The web profile is unaffected: its
    `pnpm-workspace.yaml` sets `minimumReleaseAge: false`.
  - this plugin's closure contains platform native sub-packages (`@jinsiyu/dsh-code-server-runtime-win32-*`) published together with
    the plugin itself, so every new version hits that policy on desktop.
- **Desktop client bundles are cached by Electron; restarting the app does not guarantee a new one** (measured 2026-09, hit while shipping 0.2.5):
  - symptom: `lib/client.js` in the profile is the new version, yet the renderer keeps running the old code —
    `%APPDATA%\@deepseek-ai\dsh-desktop\Code Cache\js` only contains strings unique to the old version (e.g. `dshcs-artifacts`)
    and none unique to the new one (`claimExtensions` / `fullscreenOnOpen`), and `Cache\` still holds an old response body referencing
    `dsh-code-server-app`. The same applies to first-party plugins (the cached `ui-deliverables` even lacks the current
    `data-presented-files-row` marker);
  - diagnosis (byte level — do **not** use `Select-String`, which reads files with the console encoding and gives false
    negatives on non-ASCII markers): search `Code Cache\js` for an **ASCII** marker unique to the new version
    (since 0.2.11 ours is `claimExtensions`); a hit proves the new bundle really was compiled;
  - fix: fully close the app, delete the `Cache`, `Code Cache` and `GPUCache` directories, then start it (cache only —
    profiles, sessions and settings are untouched):
    ```powershell
    Remove-Item -Recurse -Force "$env:APPDATA\@deepseek-ai\dsh-desktop\Cache","$env:APPDATA\@deepseek-ai\dsh-desktop\Code Cache","$env:APPDATA\@deepseek-ai\dsh-desktop\GPUCache"
    ```
  - scope: this is not specific to this plugin — **any** client plugin may keep running old code after an upgrade;
    after a release, confirm with the marker trick above that the renderer actually swapped bundles.

## File-open plumbing (what the plugin itself still does)

DSH's own chips and preview buttons are what users click (see "Opening files" above); this plugin adds no row of its own.
What remains on the plugin side:

- the tab body parses `navigation.address` and posts the absolute path (plus an optional `line`) to
  `/api/code-server/open-file`, which writes a signal file;
- the bundled `dshcs-open-file` extension polls that file and calls `showTextDocument` — VS Code Web has no official
  "open this file from outside" API, so this is the only way to aim the workbench at a file. It is installed as a
  **built-in** extension (in `lib/vscode/extensions`), so users cannot remove it from the extensions panel, and the
  installer re-syncs it whenever its content changes.

## Third-party and license

This project is **MIT**-licensed (see [`LICENSE`](LICENSE)). Its experimental **FIM completion** feature was
**designed with reference to** [continuedev/continue](https://github.com/continuedev/continue)
(Apache License 2.0, Copyright 2023 Continue) — specifically the settings taxonomy of upstream
`tabAutocompleteOptions` (`debounceDelay`, `useAutocompleteMultilineCompletions`, `disableInFiles`) and its
debounce / cursor-window / filtering / bounded-cache approach.

**No source code, template strings or files from continuedev/continue are included here** (completion
requests target DeepSeek's official FIM (Beta) endpoint; the prompt shape comes from DeepSeek's docs and
local measurement). The standard Apache License 2.0 text ships as
[`LICENSE-Apache-2.0.txt`](LICENSE-Apache-2.0.txt), and the per-location reference log is
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) — so Apache-2.0's obligations (notices, marking modified
files, keeping an upstream NOTICE if one appears) are already satisfied should a code fragment ever be ported
in. Apache-2.0 grants no trademark rights; this project does not use "Continue" as a name or in promotion.

## Known limitations

- **~~The editor bridge needs DSH to provide `webServer`~~ no longer true (fixed in 0.3.13)**: the bridge now runs
  over **local IPC** (Windows named pipe / unix socket via `http.request({ socketPath })`), so **web and desktop share
  one path**, with no `webServer` and no open port. History: 0.3.9–0.3.12 mounted it under DSH's webServer prefix
  (⇒ desktop stayed dormant); up to 0.3.7 it was registered under `/api/code-server/bridge/*` and was killed by
  Connection's cookie fence (401). **File opening** was never affected (it uses the signal file).
- **`/code-server-bridge/health`'s `bridge` field does not mean the extension is running** (clarified in 0.3.12):
  it only says the bridge *target* is configured. Whether the extension actually runs shows up in the exthost log
  or by simply calling `editor_context` — 0.3.0–0.3.11 sat in the state "health says bridge:true, extension never
  loaded" (cause above: the user-level install was marked `.obsolete`).
- **Bridged state can lag by up to 600 ms**, and the tools say "stale" rather than serving data older than 10 s.
- **The dialog renders only "new content"**: the subscription starts when the dialog opens, the history
  `records` from `follow`'s opening frame are discarded, and the panel has **no "load earlier"** (the history-paging
  API `sessionController.page()` is deliberately not called in this version). Switch to the DSH UI for older content.
- **Highlighting follows DSH's own lazily-loaded grammar set**: the panel uses the page's renderer instance, so
  there is no "the artifact only carries a few grammars" limitation.
- **A renderer version mismatch is impossible**: the panel requires the very instance the UI uses.
- **The approval window in the panel is 5 minutes**: while the panel is open, approvals ask the panel first (the card
  shows a countdown); **closing the panel** or letting the 5 minutes run out hands the request back to the DSH UI —
  after that, that request can **only** be answered there (the card disappears from the panel and the thread keeps an
  audit row).
- **Unsaved buffers are reported, not taken over.** The agent still edits via its own `fs` tools, i.e. against
  disk. What the bridge adds is a notice *before* writing a dirty file, a diff *after*, and a warning instead of
  an overwrite. It does not decide whether the user saves — that would mean changing the agent's read path,
  which is out of scope for this version.
- **The diff's left side is the pre-write disk content (since 0.3.55).** It comes from `result.value.before` in
  `tools/post-execute` (`write`/`edit` both hand over the whole file), so a **file that is not open in the editor
  still gets a complete left side** — up to 0.3.54 the only sources were "the editor's live buffer" and "the
  extension's own cache", and when neither hit you got an empty left pane titled "no pre-change content".
  Two cases still come up empty and the tab title says so: tools whose output is a plain string
  (`str_replace_editor` — no `value` at all) and pre-write content larger than 1 MB (not cached).
  Note `value` is execution-local: it never reaches the session log, so a host restart cannot replay an old diff.

- ~~No sub-path~~ **no longer true (corrected with measurements in 0.2.0)**: the workbench HTML VS Code renders references
  **only relative URLs** (9 references measured, 0 absolute; `serverBasePath="."`, `rootEndpoint="."`), and the client
  builds its WebSocket path from `location.pathname + join(serverBasePath ?? '/', <quality>-<commit>)`. The IDE can
  therefore be mounted directly under DSH's own `/code-server/*` (`serve: dsh`) — no second port, no HTML rewriting.
  Item-by-item evidence: `docs/analysis-code-server-as-dsh-plugin.md`.
- **`serve: dsh` cannot proxy forwarded-port WebSockets**: `registerUpgrade` matches exact paths while `/proxy/:port`
  carries the port in the path, so WebSocket forwarding for the Ports panel is unavailable in that mode (HTTP forwarding
  works). Use `serve: loopback` when you need it.
- **`serve: dsh` shares DSH's origin**, so the iframe is not sandboxed there (same-origin plus `allow-same-origin` is
  escapable by the frame itself); in `loopback` mode the iframe is cross-origin and `sandbox` stays as real protection.
- **Single instance across sessions**: one shared IDE per host; switching cwd only re-navigates the workbench (since 0.2.12 no process restart, so the old directory's background terminals are not collected).
- **Older DSH versions are unsupported (since 0.2.3; converged to one generation on 2026-10-01).** On a DSH without
  `sidebarRightTabs` / `sidebarRight` the plugin
  offers nothing but an upgrade notice on the settings page. Exactly **one generation** is supported:
  **DSH ≥ 0.2.0-rc.2** (web and desktop are the same generation), and the verdict is still a capability probe
  (`sidebarRight`/`sidebarRightTabs` present or not), never a version comparison. The old-generation compatibility
  branches (the rc / alpha lines' seats, channels and the snapshot's `current`) are deleted;
  **users who still need an old-generation DSH (≤ 0.1.7-rc.x) should pin `dsh-code-server-app@0.3.69`**
  (`dsh plugin --profile web add dsh-code-server-app@0.3.69`) — the last version that still carries them.
- **Sidebar tab switching** (no longer reloads since 0.2.2): DSH's right sidebar renders only the active tab's body, and
  a React unmount moves the iframe away; the plugin keeps it as a singleton resident surface and shuttles it between the
  dock slot and a document-level park container with `Element.moveBefore()` (a state-preserving atomic move), so
  switching tabs or collapsing the sidebar and back **does not reload** it. Browsers without `moveBefore` fall back to
  the old behaviour (`appendChild` → full reload), reported as `degraded`; see "Why switching tabs no longer reloads".
- **Remote access**: with `serve: dsh` the browser only needs to reach DSH itself (one port, protected exactly like `/api`);
  `serve: loopback` binds to loopback only (random port + path token + Host allowlist — see "Security model of the loopback
  port"), so use `serve: dsh` for cross-machine access (0.2.0 no longer supports `auth: password`).
- **The loopback token rotates per instance**: port and token change on every new start; adoption after a host restart
  matches the live instance through the `endpoint.json` and `path-token` files, so **do not delete those two files**
  (without them the host cannot recognise the old instance and treats the port as foreign).
