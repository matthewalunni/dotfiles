#!/usr/bin/env zsh
# Test harness for sk (keybinding search). Run: zsh tests/sk.test.zsh
# Builds a fake $HOME with one config per tool and checks `sk --list`.
emulate -L zsh
setopt no_unset pipe_fail

SK="${0:A:h}/../dot_local/bin/executable_sk"

typeset -gi PASS=0 FAIL=0
ok() { print -P "%F{green}✓%f $1"; (( ++PASS )); }
no() { print -P "%F{red}✗%f $1"; (( ++FAIL )); }

home=$(mktemp -d); home=${home:A}
trap 'rm -rf $home' EXIT
mkdir -p $home/.config/{herdr,ghostty,zsh}

cat > $home/.aerospace.toml <<'EOF'
[gaps]
inner.horizontal = 5

[mode.main.binding]
# Focus
alt-h = 'focus left'
alt-j = 'focus down'

alt-f = 'fullscreen'
alt-b = 'exec-and-forget open -a Firefox'  # Open Firefox
alt-e = 'exec-and-forget open ~'
# 2x2 grid
alt-shift-g = [
  'flatten-workspace-tree',
  'balance-sizes',
]

[mode.service.binding]
r = ['flatten-workspace-tree', 'mode main']
EOF

cat > $home/.config/herdr/config.toml <<'EOF'
[ui]
mouse_scroll_lines = 12

[keys]
prefix = "ctrl+a"
# Vim-style pane focus
focus_pane_left = "prefix+h"
zoom = "prefix+z"  # Zoom the pane

# Flip a split
[[keys.command]]
key = "prefix+space"
type = "shell"
command = "herdr-rotate-split"
EOF

cat > $home/.tmux.conf <<'EOF'
set-option -g prefix C-a
# Splits
bind - split-window -v
bind-key -n 'C-h' select-pane -L
bind-key -T copy-mode-vi 'v' send -X begin-selection
bind-key -T copy-mode-vi MouseDragEnd1Pane send -X copy-pipe-and-cancel "pbcopy"
EOF

print 'keybind = cmd+shift+t=new_tab' > $home/.config/ghostty/config
cat > $home/.config/zsh/widgets.zsh <<'EOF'
f() {
  # not a note for the binding below
  :
}
bindkey '^[h' my_widget
EOF
: > $home/.zshrc

out=$(HOME=$home $SK --list)

# has LABEL REGEX — some row of the table matches REGEX
has() { if print -r -- $out | grep -qE -- $2; then ok $1; else no "$1 — no row matches: $2"; fi }
hasnt() { if print -r -- $out | grep -qE -- $2; then no "$1 — unexpected row: $2"; else ok $1; fi }

has   'aerospace binding'                '^aerospace +alt-h +focus left +# Focus$'
has   'note carries through a run'        '^aerospace +alt-j +focus down +# Focus$'
has   'blank line ends the note'          '^aerospace +alt-f +fullscreen *$'
has   'multi-line array joined'           '^aerospace +alt-shift-g +flatten-workspace-tree; balance-sizes +# 2x2 grid$'
has   'exec-and-forget shown as run:'     '^aerospace +alt-b +run: open -a Firefox'
has   'end-of-line comment is the note'   '^aerospace +alt-b .*# Open Firefox$'
has   'end-of-line note stays on its line' '^aerospace +alt-e +run: open ~ *$'
has   'herdr end-of-line comment'         '^herdr +ctrl\+a  z +zoom +# Zoom the pane$'
has   'non-main mode is labelled'         '^aerospace +service: r +flatten-workspace-tree; mode main'
hasnt 'non-binding sections ignored'      'inner\.horizontal'
has   'herdr prefix expanded'             '^herdr +ctrl\+a  h +focus pane left +# Vim-style pane focus$'
has   'herdr command block'               '^herdr +ctrl\+a  space +herdr-rotate-split +# Flip a split$'
hasnt 'herdr non-key settings ignored'    'mouse_scroll'
has   'tmux "-" key is a key, not a flag' '^tmux +C-a  - +split-window -v'
has   'tmux root table has no prefix'     '^tmux +C-h +select-pane -L'
has   'tmux key table is labelled'        '^tmux +copy-mode-vi: v +send -X begin-selection'
hasnt 'tmux mouse bindings skipped'       'MouseDrag'
has   'ghostty keybind'                   '^ghostty +cmd\+shift\+t +new_tab'
has   'zsh bindkey, alt spelled out'      '^zsh +alt-h +my_widget *$'

# Preview mode prints the file around the line without needing fzf.
if HOME=$home $SK --preview $home/.tmux.conf 3 | grep -q 'split-window'; then ok 'preview shows the line'
else no 'preview shows the line'; fi

print "\n$PASS passed, $FAIL failed"
(( FAIL == 0 ))
