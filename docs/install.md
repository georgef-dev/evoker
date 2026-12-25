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

It is tried on Debian 13, Arch and NixOS.

## Start it

`evoker service` starts Evoker, now and whenever your computer starts, and prints a link that signs you in. Run it
again after you install another program for agents, so that Evoker finds it. `evoker service --remove` ends that.

`evoker` alone runs it in the window you are in, until you close that.

It listens on `http://127.0.0.1:7778`, which only your own computer reaches. When you have no link any more,
`evoker invite your-name` makes a new one.

## From your phone

Do not open its port to the internet. A private network does it: with [Tailscale](https://tailscale.com) on
both, run `tailscale serve --bg 7778`, open the address it gives, and add your phone under **Settings, Devices**.

## Update, or take it off

- **Update:** run the install line again, then `evoker service`. Evoker copies everything it keeps before a new version
  touches it.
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

We have not tried this ourselves yet. If it does not help,
[tell us](https://github.com/georgef-dev/evoker/issues) what `evoker check` says.

## macOS

The Mac version is new, and **has not run on a real Mac yet**. It is built and signed for Apple silicon and for
Intel, and its rules for the sandbox are tested only as text. So that this is safe to try, Evoker tests the sandbox
when it starts: if a program in it can read a file it should not, no agent runs.

- Claude Code keeps its sign-in in the keychain, which the sandbox does not open. Run `claude setup-token`, and add
  what it gives as a connector under **Agents**. Codex and Pi work as they are signed in.
- Git comes with `xcode-select --install`.
- The sandbox hides what is in your files, but an agent can tell that a file exists. When Evoker is killed, not
  ended, an agent may go on until its turn is over.

Please [say how it goes](https://github.com/georgef-dev/evoker/issues), with what `evoker check` says.
