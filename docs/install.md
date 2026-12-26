# Installing Evoker

```sh
curl -fsSL https://evoker.run/install.sh | sh
```

It needs no root. It takes the newest release for your computer from GitHub, checks that it came whole, and puts
the program in `~/.local/bin` and three files beside it in `~/.local/share/evoker`. You can
[read it](../install.sh) first. By hand: take the file for your computer and `SHA256SUMS` from the
[releases](https://github.com/georgef-dev/evoker/releases), and put `evoker` on your `PATH`.

`evoker check` says at any time what is there and what is missing.

## What it needs

| | |
| --- | --- |
| **Claude Code, Codex or Pi** | Does the work. One is enough, installed and signed in, or with a token that you give Evoker under Agents |
| **Git** | Keeps what agents make |
| **bubblewrap** | The sandbox on Linux. Macs have their own |
| **Node** | Many add-ons need it |
| **Java** | Only for formal checks |

- **Omarchy, Arch:** `sudo pacman -S bubblewrap git nodejs jre-openjdk-headless`
- **Debian, Ubuntu:** `sudo apt install bubblewrap git nodejs default-jre-headless`
- **Fedora:** `sudo dnf install bubblewrap git nodejs java-latest-openjdk-headless`
- **Windows:** in WSL 2, as on Debian

It is tried on Debian 13, Ubuntu 24.04, Arch, NixOS and macOS.

## Start it

`evoker service` starts Evoker, now and whenever your computer starts, and prints a link that signs you in. Run it
again after you install another program for agents, so that Evoker finds it. `evoker service --remove` ends that.

`evoker` alone runs it in the window you are in, until you close that.

It listens on `http://127.0.0.1:7778`, which only your own computer reaches. When you have no link any more,
`evoker invite your-name` makes a new one. Under **Settings, Signing in** you can add a passkey or a password, so that
you need no link next time.

## From your phone

Do not open its port to the internet. A private network does it: with [Tailscale](https://tailscale.com) on
both, run `tailscale serve --bg 7778`, open the address it gives, and add your phone under **Settings, Devices**.

## Update, or take it off

- **Update:** Evoker looks once an hour for a new version, and asks you when there is one. On your yes it gets it, tries it
  on a copy of what it keeps, makes a backup and starts again. The settings have a switch for it. This
  also works for one you put somewhere yourself, if Evoker may write to that folder. What Nix or the system installed
  is updated there. By hand, or with a version before 0.1.3: run the install line again, then `evoker service`.
- **Take it off:** `evoker service --remove`, then remove `~/.local/bin/evoker` and `~/.local/share/evoker`. The
  second holds everything you made here, so copy what you want to keep.

Everything Evoker keeps is in `~/.local/share/evoker`. `EVOKER_DATA` or `--data` names another folder.

## Ubuntu 24.04

Ubuntu keeps most programs from making a sandbox. When `evoker check` says that bubblewrap is here but may not, load
the rules Ubuntu has for it:

```sh
sudo apt install apparmor-profiles
sudo cp /usr/share/apparmor/extra-profiles/bwrap-userns-restrict /etc/apparmor.d/
sudo apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict
```

If it does not help,
[tell us](https://github.com/georgef-dev/evoker/issues) what `evoker check` says.

## macOS

The Mac version is new. It installs and starts on Apple silicon and Intel, and its sandbox holds there, but **no agent
has done real work on a Mac yet**. Evoker tests the sandbox each time it starts: if a program in it can read a file it
should not, no agent runs.

- Claude Code keeps its sign-in in the keychain, which the sandbox does not open. Run `claude setup-token`, and add
  what it gives as a connector under **Agents**. Codex and Pi work as they are signed in.
- Git comes with `xcode-select --install`.
- The sandbox hides what is in your files, but an agent can tell that a file exists. When Evoker is killed, not
  ended, an agent may go on until its turn is over.

Please [say how it goes](https://github.com/georgef-dev/evoker/issues), with what `evoker check` says.
