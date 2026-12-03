#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# Fresh install script for Arch Linux or macOS
# Installs dependencies and applies chezmoi dotfiles
# =============================================================================

CHEZMOI_REPO="https://github.com/matthewalunni/dotfiles"  # update if needed

# ── helpers ──────────────────────────────────────────────────────────────────

info()    { printf '\e[1;34m=> \e[0m%s\n' "$*"; }
success() { printf '\e[1;32m✔ \e[0m%s\n' "$*"; }
warn()    { printf '\e[1;33m! \e[0m%s\n' "$*"; }
die()     { printf '\e[1;31m✘ \e[0m%s\n' "$*" >&2; exit 1; }

# Make zsh the login shell. chsh only accepts shells listed in /etc/shells, and
# a Homebrew zsh isn't there by default, so register it first.
set_default_shell() {
    local z; z="$(command -v zsh)" || { warn "zsh not found; leaving login shell alone"; return 0; }
    [[ "$SHELL" == "$z" ]] && return 0
    info "Setting default shell to zsh..."
    grep -qxF "$z" /etc/shells 2>/dev/null || echo "$z" | sudo tee -a /etc/shells >/dev/null
    if chsh -s "$z"; then success "Default shell set to zsh"; else warn "chsh failed; run: chsh -s $z"; fi
}

require() { command -v "$1" &>/dev/null || die "Required command not found: $1"; }

apply_dotfiles() {
    if [[ -d "$HOME/.local/share/chezmoi/.git" ]]; then
        info "Applying existing chezmoi source directory..."
        chezmoi apply
    else
        info "Initialising chezmoi from $CHEZMOI_REPO..."
        chezmoi init --apply "$CHEZMOI_REPO"
    fi
    success "Dotfiles applied"
}

# ── macOS ─────────────────────────────────────────────────────────────────────

if [[ "$(uname -s)" == "Darwin" ]]; then
    if ! command -v brew &>/dev/null; then
        info "Installing Homebrew..."
        /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
        # Apple Silicon installs to /opt/homebrew, Intel to /usr/local
        for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do
            [[ -x "$b" ]] && { eval "$("$b" shellenv)"; break; }
        done
        command -v brew &>/dev/null || die "Homebrew installed but brew was not found"
        success "Homebrew installed"
    fi

    # Get the source directory (and its Brewfile) before bundling
    brew list chezmoi &>/dev/null || brew install chezmoi
    apply_dotfiles

    info "Installing Homebrew packages..."
    # Homebrew 7 refuses third-party taps until they are trusted; the Brewfile
    # listing a tap is the decision to trust it. (chezmoi's darwin package
    # script does the same before its own bundle.)
    if brew trust --help &>/dev/null; then
        taps=$(sed -n 's/^tap "\([^"]*\)".*/\1/p' "$HOME/.local/share/chezmoi/Brewfile")
        [[ -n "$taps" ]] && brew trust --tap $taps >/dev/null || true
    fi
    if brew bundle --file="$HOME/.local/share/chezmoi/Brewfile"; then
        success "Homebrew packages installed"
    else
        warn "Some Homebrew packages failed (see above); continuing"
    fi

    # Right after bundling, so it picks Homebrew's zsh, and before the
    # optional extras below, so their failure can't leave bash as login shell.
    set_default_shell

    if ! command -v harlequin &>/dev/null; then
        info "Installing harlequin (Postgres TUI)..."
        uv tool install 'harlequin[postgres]'
        success "harlequin installed"
    fi

    echo
    success "Installation complete!"
    exit 0
fi

# ── other Linux (Ubuntu, Debian, Fedora, GitHub Codespaces) ──────────────────
# Codespaces runs this script from its own clone of the repo when dotfiles are
# enabled, so it must not just bail out. Only chezmoi is needed here: apply's
# run_onchange script installs the CLI tools and switches the login shell.
if [[ ! -f /etc/arch-release ]]; then
    if ! command -v chezmoi &>/dev/null; then
        info "Installing chezmoi into ~/.local/bin..."
        sh -c "$(curl -fsLS get.chezmoi.io)" -- -b "$HOME/.local/bin"
        export PATH="$HOME/.local/bin:$PATH"
    fi
    script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd)"
    if [[ -f "$script_dir/.chezmoi.toml.tmpl" ]]; then
        info "Applying dotfiles from $script_dir..."
        chezmoi init --apply --source="$script_dir"
    else
        apply_dotfiles
    fi
    success "Installation complete!"
    exit 0
fi

# ── pacman packages ───────────────────────────────────────────────────────────

PACMAN_PKGS=(
    # system
    base-devel
    git
    openssh
    sudo
    unzip

    # shell / terminal
    zsh
    alacritty
    tmux
    starship
    zoxide
    fzf
    fd
    ripgrep
    jq
    bat
    fastfetch

    # wayland / desktop
    hyprland
    hyprpaper
    waybar
    rofi
    mako
    kanshi
    nwg-displays
    swayidle
    wl-clipboard
    cliphist
    xdg-desktop-portal
    xdg-desktop-portal-hyprland
    brightnessctl

    # audio / bluetooth
    pipewire
    pipewire-pulse
    pavucontrol
    bluez
    bluez-utils
    blueman

    # fonts
    ttf-jetbrains-mono-nerd
    ttf-nerd-fonts-symbols
    ttf-nerd-fonts-symbols-mono

    # display manager
    greetd
    greetd-tuigreet

    # tools
    lazygit
    yazi
    btop
    chezmoi
    github-cli
    gum
    libnotify
    wayland-utils

    # containers
    podman
    podman-compose
    podman-docker
    fuse-overlayfs
    fuse2
    slirp4netns

    # node
    nodejs
    npm

    # misc
    firefox
    obs-studio
    vim
    networkmanager
    tlp
    tlp-rdw
    sbctl
)

# ── AUR packages ──────────────────────────────────────────────────────────────

AUR_PKGS=(
    yay
    swaylock-effects
    greetd-regreet
    bibata-cursor-theme
    woff2-font-awesome
    displaylink
    evdi-dkms
)

# ── step 1: system update ─────────────────────────────────────────────────────

info "Updating system..."
sudo pacman -Syu --noconfirm

# ── step 2: install pacman packages ──────────────────────────────────────────

info "Installing pacman packages..."
sudo pacman -S --needed --noconfirm "${PACMAN_PKGS[@]}"
success "Pacman packages installed"

# ── step 3: install yay (AUR helper) ─────────────────────────────────────────

if ! command -v yay &>/dev/null; then
    info "Installing yay (AUR helper)..."
    tmp=$(mktemp -d)
    git clone https://aur.archlinux.org/yay.git "$tmp/yay"
    (cd "$tmp/yay" && makepkg -si --noconfirm)
    rm -rf "$tmp"
    success "yay installed"
else
    success "yay already installed"
fi

# ── step 4: install AUR packages ─────────────────────────────────────────────

info "Installing AUR packages..."
yay -S --needed --noconfirm "${AUR_PKGS[@]}"
success "AUR packages installed"

# ── step 5: install bob (neovim version manager) ──────────────────────────────

if ! command -v bob &>/dev/null; then
    info "Installing bob (neovim version manager)..."
    # bob is available via cargo or AUR; try cargo first
    if command -v cargo &>/dev/null; then
        cargo install bob-nvim
    else
        yay -S --needed --noconfirm bob
    fi
fi

if command -v bob &>/dev/null; then
    info "Installing latest stable neovim via bob..."
    bob install stable
    bob use stable
    success "Neovim installed via bob"
else
    warn "bob not found; skipping neovim install"
fi

# ── step 6: set default shell to zsh ─────────────────────────────────────────

set_default_shell

# ── step 7: apply chezmoi dotfiles ────────────────────────────────────────────

if command -v chezmoi &>/dev/null; then
    apply_dotfiles
else
    die "chezmoi not found even after install — something went wrong"
fi

# ── step 8: enable services ───────────────────────────────────────────────────

info "Enabling system services..."
sudo systemctl enable --now NetworkManager
sudo systemctl enable --now bluetooth
sudo systemctl enable --now tlp
sudo systemctl enable greetd
success "Services enabled"

# ── done ──────────────────────────────────────────────────────────────────────

echo
success "Installation complete!"
warn "Reboot recommended to start the desktop session."
