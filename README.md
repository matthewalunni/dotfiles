# Dotfiles

Personal dotfiles managed with [chezmoi](https://www.chezmoi.io/).

## Quick Start

```bash
# Initialize the repo. You're asked once for your git name/email and an
# optional neovim config repo; answers stay in ~/.config/chezmoi/chezmoi.toml
# (never in this repo). Leave them blank to keep your own git identity.
chezmoi init <repo_url>

# Apply changes from this repo to your home directory
chezmoi apply

# Edit a dotfile (e.g., .zshrc)
chezmoi edit ~/.zshrc

# See what would change (dry run)
chezmoi diff

# Apply changes after editing
chezmoi apply
```

## Workflow

### Adding New Files

```bash
# Add a file to chezmoi
chezmoi add ~/.config/newfile

# Edit it
chezmoi edit ~/.config/newfile

# Apply changes
chezmoi apply
```

### Making Changes

```bash
# Edit files directly in chezmoi source directory
cd ~/.local/share/chezmoi
nvim dot_zshrc

# Use chezmoi edit command if necessary
chezmoi edit ~/.zshrc

# Preview changes
chezmoi diff

# Apply to home directory
chezmoi apply

# Commit changes as normal
git add .
git commit -m "Update zsh config"
git push
```

### Syncing to Another Machine

```bash
# Pull latest changes
cd ~/.local/share/chezmoi
git pull

# Apply to home directory
chezmoi apply
```

## File Naming

Chezmoi uses prefixes to determine how files are managed:

- `dot_` → `.` (e.g., `dot_zshrc` → `~/.zshrc`)
- `executable_` → makes file executable
- `private_` → sets permissions to 600

## Install Scripts

Two scripts are included for bootstrapping a fresh machine.

### `install.sh` — Full desktop install

On Arch, installs the complete environment: Hyprland, Waybar, Rofi, audio,
Bluetooth, fonts, display manager, containers, and all dotfiles via chezmoi.

On macOS, installs Homebrew, applies the dotfiles, then installs everything in
the `Brewfile` with `brew bundle`.

```bash
bash install.sh
```

The macOS path works on Apple Silicon and Intel Macs.

On any other Linux (Ubuntu, Debian, Fedora), it installs chezmoi and applies
the dotfiles; apply does the rest. This is also what GitHub Codespaces runs
when dotfiles are enabled, from its clone of the repo.

You usually don't need to rerun it: `chezmoi apply` keeps tools in step by
itself. On macOS it runs `brew bundle` whenever the `Brewfile` changes. On
Linux (pacman, apt or dnf) it installs any missing CLI tools this repo uses
(ripgrep, jq, fd, bat, fzf, zoxide, ...), fetches official release builds into
`~/.local/bin` for what the distro lacks or ships too old (starship, lazygit,
yazi; fzf < 0.58, fastfetch < 2.49, Neovim < 0.12, tree-sitter CLI < 0.26.1),
installs nvm into `~/.nvm` with the current Node LTS, and makes zsh the login
shell. Add a tool to the `Brewfile` or to the list in
`run_onchange_before_10-install-packages-linux.sh.tmpl`.

### `install-minimal.sh` — Terminal-only install

A lean setup for cyberdecks, Raspberry Pis, or any machine where you want just
the terminal environment. Includes zsh, tmux, neovim (via bob), and the usual
CLI tools — no desktop or GUI packages.

```bash
bash install-minimal.sh
```

> **Note:** Before running either script on a fresh machine, update the
> `CHEZMOI_REPO` variable at the top to point to your actual GitHub repo URL.

---

## Color Themes

Terminal colors are managed via chezmoi templates. The active theme is set in
`.chezmoidata.toml` and applied across Ghostty, Alacritty, tmux, and lazygit
with a single `chezmoi apply`.

Available themes: `tokyonight`, `earthcode` (`earthcode-moss` is a Herdr-only
theme and can't be set as the shell theme)

```bash
# Edit the theme value in .chezmoidata.toml
chezmoi edit ~/.local/share/chezmoi/.chezmoidata.toml
# Change: theme = "earthcode"  →  theme = "tokyonight"

# Apply to all configs
chezmoi apply
```

To add a new theme, add a `[themes.mytheme]` block to `.chezmoidata.toml`
with the same keys as an existing theme, then set `theme = "mytheme"`.

---

## Desktop Flag

Some configs (Hyprland, Waybar, Rofi, etc.) are only relevant on Arch desktop machines.
They are gated by the `desktop` flag in `.chezmoidata.toml`:

```toml
desktop = false  # default: don't apply Arch-only configs
```

On a desktop Arch machine, override this in your local config:

```toml
# ~/.config/chezmoi/chezmoi.toml (not tracked)
[data]
desktop = true
```

Then `chezmoi apply` will include the Hyprland and desktop-specific configs.
On non-desktop machines (macOS, WSL, headless servers), leave it as `false`.

---

## Git Worktree Helpers

Defined in `dot_config/zsh/worktree.zsh` (sourced by `.zshrc`). They keep
worktrees in a gitignored `.worktrees/` container at the repo root and copy your
gitignored `.env*` files into each new tree so apps run immediately.

```bash
# Create-or-enter a worktree and cd into it.
# Branches off the repo's default branch (origin/HEAD → main → master).
worktree <name>

# Same, but branch off a specific base ref.
worktree <name> <base-ref>

# No arg: fzf-pick an existing worktree to cd into.
# The preview pane shows that worktree's branch and recent commits.
worktree

# Remove a worktree by name (prompts to delete its branch too).
wtrm <name>

# No arg: fzf-pick a worktree to remove (the main checkout is excluded).
wtrm

# Create-or-locate a worktree and print only its path (no cd, no fzf).
# The non-interactive half of `worktree`, exposed for non-shell callers.
worktree-create [-b branch] <name> [base-ref]
```

Both `worktree` and `worktree-create` go through the same `_wt_create`, so the
interactive and scripted paths cannot drift. The `agent` CLI (below) uses
`worktree-create` rather than reimplementing worktree setup.

Inside tmux, `prefix + W` prompts for a worktree name and runs `worktree-cd`,
which sends a `cd` into every pane currently SSH'd into the codespace so the
whole window follows you into that worktree at once.

The fzf pickers set their own git-log `--preview`, overriding the global
`bat`-based `FZF_DEFAULT_OPTS` preview (which can't render a directory path).

Run the test suite with `zsh tests/worktree.test.zsh`.

---

## Learning Commands with Tab (`cmd-help`)

fzf-tab menus get a preview pane that shows the docs for whatever is
highlighted (`dot_config/zsh/completion.zsh`, `dot_local/bin/executable_cmd-help`):

| Highlighted | Preview |
|---|---|
| a flag (`rg -<Tab>`) | its entry in the man page or `--help`, scrollable to the end |
| a subcommand (`git <Tab>`, `hunk <Tab>`) | that subcommand's page (`man git-clone`, `hunk diff --help`) |
| a command name | `tldr` examples, else the man page |
| a file / directory | `bat` / `eza` |

Keys in the menu: `ctrl-o` opens the full page in `less`, jumped to the
flag; `ctrl-f` enlarges the preview; `ctrl-/` hides it; `ctrl-d`/`ctrl-u`
scroll it; `<`/`>` switch groups. Your query matches candidate names only;
`alt-d` toggles matching descriptions too (handy for "which subcommand
does X?"). In a narrow pane the preview moves below the list. On the prompt, `Alt-H` opens the page for
what you've typed so far, jumped to the flag under the cursor.

Also in that file:

- zsh's own `_git` is used instead of Homebrew git's bash-wrapper version,
  which has no flag descriptions.
- `git <Tab>` offers everyday commands; plumbing (`cat-file`,
  `checkout-index`, …) only appears when nothing else matches. Group header
  rows are hidden (`show-group brief`); rows stay color-coded by group.
- `git clone <Tab>` lists your GitHub repos (from `gh`, cached for a day in
  `~/.cache/zsh/gh-repos.tsv`) instead of local directories and ssh hosts.
  Type `git@` for ssh URLs, `https` for https; otherwise it follows
  `gh config get git_protocol`. A name fragment works too:
  `git clone dispa<Tab>`.
- Tools that ship a completion generator but don't install it (`hunk`) are
  cached under `~/.cache/zsh/completions`; any other command with no
  completion gets flags parsed from its `--help`.

Previews only ever run `tool --help` / `tool sub --help`, and only for
executables that contain the string `--help`, so a script that ignores its
arguments is never run by moving through a menu.

Help text is cached in `~/.cache/cmd-help`, keyed on the tool's (or man
page's) mtime and size, so each page is generated once per version. The
first preview of a new tool can take a moment (scanning a large binary for
`--help`); after that previews are ~30ms. `rm -rf ~/.cache/cmd-help` to
reset.

Run the test suite with `zsh tests/completion.test.zsh`.

## Searching Keybindings (`sk`)

`sk` puts every keybinding from the applied configs (AeroSpace, Herdr, tmux,
Ghostty, zsh `bindkey`) into one fzf list: tool, key, a note (the comment at
the end of the binding's line, else the one above it), and the action. The
preview shows the binding in its file; `enter` opens the chezmoi source at
that line in `$EDITOR`. `alt-?` (AeroSpace) opens it in a floating window.
`sk --list` prints the table for grepping.

It parses the config files rather than asking each tool, so a binding only
shows up if it's written in one of those files (built-in defaults don't).

## Floating Terminal (`float-term`)

`alt-shift-enter` opens a Ghostty window that floats over the AeroSpace tiles,
opaque and centred at 70% of the screen. `float-term CMD` does the same but
runs `CMD`, and the window closes when it exits (`alt-?` is `float-term sk`).

It asks the running Ghostty for the window over AppleScript instead of
`open -na Ghostty -e`, which starts a separate app instance and can stop on
an "Allow Ghostty to execute …?" prompt. The first use asks once for
permission for AeroSpace to control Ghostty and System Events.

## Sweeping Landed Worktrees

`sweep` (in `dot_local/bin/`) audits every worktree in the current repo against
the default branch and reports which ones are safe to delete. It reports by
default and only removes things when you ask.

```bash
sweep              # audit and report; changes nothing
sweep --apply      # remove landed, clean worktrees and their branches
sweep --apply -y   # same, skipping the confirmation prompt
sweep --branches   # also delete landed branches that have no worktree
```

A branch counts as *landed* if its commits are ancestors of the base branch, or
if its tree was squash-merged — checked by synthesizing a commit and running
`git cherry`, since ancestry alone reports a false negative for the usual
squash-merge PR workflow. Worktrees that are dirty, locked, or hold commits that
exist nowhere else are reported but never removed, as is the one you're standing
in. There is a matching `/sweep` Claude command in `dot_claude/commands/`.

---

## Reclaiming Cache Space (`reclaim-disk`)

`reclaim-disk` (in `dot_local/bin/`) frees developer cache space that nothing
else garbage-collects. Like `sweep`, it reports by default and only deletes when
asked.

```bash
reclaim-disk              # audit and report; changes nothing
reclaim-disk --apply      # delete, with a confirmation prompt
reclaim-disk --apply -y   # same, skipping the prompt
reclaim-disk --keep 10    # keep 10 newest runs per workspace (default 5)
reclaim-disk --all --keep-sim <udid>   # also simulators, DeviceSupport, all DerivedData
```

XcodeBuildMCP has no retention logic of its own: every `test_sim` run leaves a
`test-products` bundle, a result bundle and a log under
`~/Library/Developer/XcodeBuildMCP/workspaces/`, and nothing ever removes them —
a few hundred MB per run, which is what fills the disk. `reclaim-disk` keeps the
newest few of each per workspace, drops `DerivedData` builds untouched for a
fortnight, and prunes the npm and pnpm caches. A workspace with a non-empty
`locks/` is skipped: a build is in flight and its artifacts are live.

It refuses to run against any root outside `~/Library/Developer`, so a mistyped
override can't point it at `$HOME`. Simulators, iOS DeviceSupport and
`~/Downloads` are left alone unless you opt in — those are judgment calls, not
garbage:

- `--simulators` deletes devices shut down and not booted for `--stale-days`
  (default 7), unavailable devices, then runtimes no surviving device uses and
  nothing has used in that window (so the CI runner's runtimes survive). Booted
  devices and any `--keep-sim <udid>` (or `RECLAIM_KEEP_SIMS`) are never touched.
  Everything goes through `simctl`, never `rm`.
- `--device-support` keeps only the newest OS per device model.
- `--derived-age N` changes the DerivedData threshold; `0` clears it all.
- `--all` is all three at their most aggressive.

Run the test suite with `zsh tests/reclaim-disk.test.zsh`.

---

## Parallel iOS Agents (`agent`)

`agent-ios/` holds a small Go CLI for running several coding agents against one
iOS project at once, each in its own worktree with its own simulator, so they
don't fight over build directories or devices. It is listed in `.chezmoiignore`
— it lives in this repo but is never deployed into `$HOME`; build it instead:

```bash
agent-ios/build.sh          # gofmt + go vet + install to ~/.local/bin/agent
```

```bash
# Launch an agent in its own worktree, leasing a free simulator
agent spawn claude <branch> [--scheme X] [--base ref] [--sim UDID] [--create-sim]

# Target the one connected physical device instead (an exclusive lease)
agent spawn codex <branch> --device
agent device status|claim|release

# Inspect
agent list                  # active agents
agent simulators            # simulators and who holds them
agent devices               # physical devices and who holds them
agent config <agent-id>     # that agent's launch command and MCP wiring
agent doctor                # environment and state drift

agent kill <agent-id>       # release its leases
```

Spawning creates the worktree via `worktree-create`, writes a per-agent MCP
config pointed at that agent's leased device, and starts the coding agent in it.
`--no-launch` registers and leases without starting anything.

---

## Herdr Deck

The deck lives in `dot_config/herdr-app/mods/deck`. Its views open at ⌥⌘1
(Terminal), ⌥⌘2 (Teams), ⌥⌘3 (Issues) and ⌥⌘4 (Goals). Teams replaced the Chat
view; its `deck-chat` agent is retired, and you talk to agents in their own
terminals.

### Teams

The Teams view is the active terminal with a sidebar laid out like Slack's
beside it. The Terminal view keeps its own sidebar (spaces, machines, agents).
Clicking a Teams row puts that terminal on screen.

- **Needs you** jumps to the next thing waiting on you: the most urgent team
  ask first, then solo agents that are blocked or finished. **Working** walks
  the agents that are working.
- **Teams** come first. A team is an orchestrator plus the lanes it runs, and it
  can span spaces and machines. Its row (`# <slug>`, with a red badge for open
  asks) opens the orchestrator. The lanes are folded under it.
- **Spaces** follow, one section each, holding the agents you drive yourself.
  They're listed like direct messages, with a status dot and a badge when one
  is blocked or finished.
- Keys, like Slack's: ⌥↓ / ⌥↑ go to the next / previous conversation in the
  sidebar (folded lanes are skipped), and ⌥⇧↓ / ⌥⇧↑ to the next / previous one
  that needs you. While Teams is shown, ⌘1–9, ⌘] and ⌘[ also follow its order
  and stay on Teams.
- On the deck layout, ⌘K and ⌥↑ / ⌥↓ / ⌥⇧↑ / ⌥⇧↓ belong to Teams, so they no
  longer reach programs in the deck's terminals (⌘K won't clear the screen).
- ⌘K moves the keyboard into the sidebar and, pressed again, back to the
  terminal (Esc or Ctrl-w l also go back). Ctrl-a stays your pane prefix and Ctrl-w is never taken from
  terminals.
- The machine chips under the title (All, Mac, dev…) show each machine's
  agents, a spinner while one works, and what needs you there. Click one to
  show only that machine; click it again for all.

A terminal joins a team by label. Set them when launching, or on a running
terminal without a restart:

```
hc label dev/t1n deck.team=first-dollar-race deck.role=orchestrator deck.asks="race queue"
hc label t6w deck.team=first-dollar-race deck.role=lane deck.lane=readflow
```

`deck.asks` is a shell command run on the orchestrator's machine every 30 s.
It prints the team's ask queue in `race queue` form, which sets the badge
counts. Terminals without `deck.team` are solo.

---

## What's Included

- **Alacritty**: Terminal emulator config
- **Neovim**: Editor setup (bob version manager)
- **Zsh**: Shell configuration with zinit, starship, fzf, zoxide
- **Starship**: Shell prompt theme
- **Lazygit**: Git TUI configuration
- **Tmux**: Tmux configuration
- **Git worktree helpers**: `worktree` / `wtrm` / `worktree-create` commands (see above)
- **sweep**: reaper for worktrees and branches whose work has landed (see above)
- **agent**: isolated worktree + simulator environments for parallel iOS coding agents (see above)

---

## Agent screen recording

`obs-ctl` (in `dot_local/bin`) records an agent's screen with OBS and pauses
while the agent waits for you, so the file only holds it working. The
`/record` skill tells agents when and how to use it.

- The agent runs `obs-ctl start --scene "Agent Coding" --title "..."` (or
  `"Agent CAD"`) and `obs-ctl stop` when done. Stop writes a `.json` next to
  the video: title, times, every pause.
- `dot_claude/hooks/agent-record.sh` runs on Claude Code's hook events: `Stop`,
  `Notification`, `PermissionRequest` and `AskUserQuestion` pause; prompts and
  tool calls resume; `SessionEnd` stops. It exits at once when nothing is
  recording, and only acts for the session that started the recording.
- `obs-ctl pause --hold` stays paused until `obs-ctl resume` (secrets on screen).
- `obs-ctl setup` creates the two scenes with a full-screen capture.

Per machine, not in this repo: OBS with Tools > WebSocket Server Settings >
Enable on, and optionally `~/.config/agent-record/config.json`
(`{"dir": "...", "host": "...", "port": 4455, "password": "..."}`). With OBS on
the same machine the password is read from OBS's own config. Recordings go to
`~/Movies/agent-recordings` unless `dir` says otherwise. Python 3.9+ standard
library only, so it runs on a fresh macOS VM. Tests: `python3 tests/obs-ctl.test.py`.

## Personal Claude settings

`~/.claude/settings.json` is generated from `dot_claude/settings.json.tmpl`,
which holds only what this repo's workflow needs. Your own preferences (model,
plugins, voice, permission rules, ...) go in `~/.claude/settings.overrides.json`
and your auto mode rules in `~/.claude/automode.local.json`. Both are merged in
by `chezmoi apply`, and neither is part of this repo.

## Tests

```bash
tests/run.sh   # herdr deck (node) plus the zsh helper suites
```
