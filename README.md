<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/evoker-dark.png">
  <img alt="Evoker on a computer and a phone: a chat with the lead, what agents are doing, a question that waits for an answer, and what was finished" src="docs/pictures/evoker-light.png">
</picture>

# Evoke software into existence

Say what you want. Agents build it on your own computer, prove it works, and wait for your yes.<br>
What they build becomes part of Evoker, so the tool turns into the one you need.

[Website](https://evoker.run) · [Install](#install) · [Make an add-on](#make-it-yours) · [Docs](https://evoker.run/api/) · [Contribute](CONTRIBUTING.md)

</div>

## Install

You need Linux or a Mac, and [Claude Code](https://claude.com/claude-code), [Codex](https://github.com/openai/codex) or [Pi](https://pi.dev). Nothing has to be compiled.

```sh
curl -fsSL https://evoker.run/install.sh | sh
evoker service
```

The first line puts one program in `~/.local/bin` and says what your computer still lacks, with the command that gets it. The second starts Evoker, now and with your computer, and prints a link. Open it, and say what you want.

| Your computer | |
| --- | --- |
| Omarchy, Arch | `sudo pacman -S bubblewrap git nodejs` first |
| Debian, Ubuntu, and Windows with WSL 2 | `sudo apt install bubblewrap git nodejs` first. Ubuntu 24.04 needs [one more step](docs/install.md#ubuntu-2404) |
| macOS, Apple silicon and Intel | `brew install node` first. It is **new here**: see [what to expect](docs/install.md#macos) |
| NixOS, or anywhere with Nix | `nix run github:georgef-dev/evoker` |

[More about installing](docs/install.md): updating, using it from your phone, and taking it off again.

## How it goes

1. **You say what you want**, in a chat, with files and pictures if they help. *“The walks app sent me into the rain. Leave those out.”*
2. **The lead splits it up.** It picks who does what from the agents you set up, and says what it will prove.
3. **Agents build it**, each in a sandbox on a copy of its own, at the same time.
4. **It is checked** by tests, by an agent on another model if you like, and where a mistake would be dear, by a formal model.
5. **You say yes.** Nothing becomes part of Evoker, and nothing new goes on GitHub, before that.

It can build anything: an app, a change to a repository you bring in, a script, or an answer.

## Make it yours

Evoker is small on purpose: a chat, agents, proof, and a home that shows what goes on. The rest is **add-ons**, and you get one by asking for it.

> *I want a place for my projects, where I say what to reach and agents take the steps.*

That sentence is how [Projects](addons/projects) began. An add-on can have cards, pages, things it stores, a program that wakes up when something happens, and tools for your agents. It can even stand in for Evoker's own chat. A whole one is this small:

```jsonc
// evoker.json
{ "name": "hello", "title": "Hello", "version": "0.1.0", "api": 0,
  "cards": [{ "name": "hello", "title": "Hello", "page": "hello.html" }],
  "wants": [{ "permission": "work.read", "why": "To count what was made" }] }
```

```html
<!-- hello.html -->
<!doctype html>
<link rel="stylesheet" href="/add-on.css" />
<script src="/add-on.js"></script>
<h2 id="count"></h2>
<script>
  evoker.live(`{ allWork(first: 100) { nodes { state } } }`, {}, ({ allWork }) => {
    const done = allWork.nodes.filter(({ state }) => state === "DONE").length;
    document.querySelector("#count").textContent = `${done} things made`;
  });
</script>
```

Try it on its own with `evoker try .`, and put it on your screen with `evoker offer .`. The [docs](https://evoker.run/api/first-add-on.html) take you through your first one. [Ours](addons/) use the same API as yours.

## What always holds

You let agents work alone here, so some things are not up to them. The core enforces these, and no agent, add-on or setting gets past them.

- **Agents work in a sandbox.** They have the internet, but not your files, your keys or Evoker's data. Add-ons have neither, except for the sites you allow.
- **Every piece of work has a limit** on what it may cost, and stops there. Only you can raise it, or do without one.
- **Your yes is yours.** It is not in the API, so nothing can give it for you.
- **You can go back.** Evoker keeps copies of everything, and makes one before an add-on goes in.
- **You see what was proved**, and what was not. Formal checks are run again by Evoker itself, not believed.

## Where it stands

Evoker is **young**. Its maker works with it every day, but the API is at version 0 and still changes, and things will break. It is for one person on their own computer, not for a team or a public server.

## Build it yourself

This is for working on Evoker. To use it, [install it](#install).

```sh
git clone https://github.com/georgef-dev/evoker && cd evoker
nix develop
(cd core/client && npm ci && npx vite build)
cd core && cargo run
```

| | |
| --- | --- |
| [`core/`](core) | The core, in Rust, with its screens in `core/client`. [What it is](docs/core.md) |
| [`addons/`](addons) | The official add-ons |
| [`docs/`](docs) | The [guide to add-ons](docs/add-ons.md), which agents read too, the one to [formal models](docs/models.md), and the one to [good screens](docs/design.md) |
| [`site/`](site) | [evoker.run](https://evoker.run) |
| [`release/`](release) | How the downloads are made |

[Apache 2.0](LICENSE). Found a hole in the sandbox? [Tell us privately](SECURITY.md).
