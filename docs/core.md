# What Evoker's core is

Evoker is a place where you say what you want and agents build it. It is software you shape
yourself: the core is small, and everything else is an add-on you can make, change or remove.

The core can build anything: a new app, a change to a repository you have, a script, a written
answer, or an add-on for Evoker. An add-on is only one of the things it can make.

## You and the lead

You talk to a lead in one chat. The lead does the work alone or hands parts to other agents, and
chooses which agents and how many. Something an add-on looks after can have a chat of its own too, about
only that. What you say about it in the one chat is passed on there, word for word.

- You can steer as closely as you like: "use two agents", "show me before you go on". What you say
  goes before what the lead would choose.
- If you say nothing about how, the lead decides. The core imposes no way of working.
- "Build me X" is enough to start, up to your spending limit. Beyond it, the lead asks.
- You can see what is running and what it has cost, and stop it, at any time.

## What the core offers

| Part | What it does |
| --- | --- |
| **Chat** | The one place to say anything, with files and pictures, and where answers and questions come back |
| **Connectors** | What offers models: Claude Code, Codex, Pi, a service with an API token, or one of your own such as Ollama. Signed in as Evoker's computer is, or with a token |
| **Agents** | Somebody with a name who uses a model of a connector: its effort, and how many things it may do at once |
| **Building** | Agents work in a sandbox, each on a copy of its own. What they make lives in a repository of its own |
| **What you've made** | A plain list of your repositories. Bring in one you have on GitHub: changes go back as pull requests, right away, or not at all |
| **Opening it** | What is in a repository starts with one press, in the sandbox, and rests when nobody looks. A change can be tried on a copy of the data before it goes in, and what is pointed at goes to the lead ([how a repository says how it starts](apps.md)) |
| **Good screens** | Agents that make a screen read [a guide](design.md) first: choose a character, keep what people can do, show only what is true, and look at it on a computer and a phone. What you say about a look goes first, and a repository keeps it in its `DESIGN.md` |
| **Proof** | Checks, a review by another agent, and [formal models](models.md) that Evoker checks itself, each time one changes. Settings leads to a page with all of them and how each stands |
| **Home** | A ring with a circle for each thing that goes on: how far it is, whether agents work on it, whether it needs you. Beside it what needs you most, and below it the place to say what you want. The pencil makes it into pieces that can be moved, resized and taken off, with any card beside them. Add-ons put their own things on it, and [use its parts](add-ons.md#parts-of-evokers-own-screens) on their pages |
| **Canvas** | Where a person arranges things: the home, Your cards, which can be the home too, and those the person adds. Any card goes anywhere, at any size, arranged for each person and device. One menu has them and the pages of add-ons |
| **Themes** | How everything looks. Pick one, or make your own |
| **Needs you** | A mark at the top of every page, and behind it one list of everything that waits for you, with what was checked beside each yes |
| **Settings** | Your agents, your limits, and your add-ons with their off switches |
| **Add-ons** | Installing them, what each may do, and the door they all use |

## Proof

Proof works on anything the core builds.

- For your own things, the lead decides what is worth proving, and you can ask for more.
- The lead always says what was checked, and what was not.
- You can have another agent review every change, in Settings. An add-on can ask for it with a rule.
- A change to Evoker itself always passes its checks and a review by an agent on another model. A
  change to a limit also needs its formal model to hold.

## What always holds

These protect you. No agent, add-on or setting can get past them, and the core enforces them
without relying on an agent to behave.

1. Agents work only in the sandbox. They do not see your files, your accounts or Evoker's data.
2. Every piece of work has a spending limit, and stops when it reaches it. Only a person can raise it, or do without one.
3. Nothing is published, bought or sent to anyone without your yes.
4. Nothing is deleted for good without your yes.
5. A change to stored data asks first, and makes a backup.
6. Only you install a new version of Evoker or an add-on, and you can go back.
7. Agents cannot change the code that enforces this list. They can suggest a change, and you decide.

## Add-ons

Every add-on stands on its own, the official ones too. For now ours live beside the core, in `addons/`, and move to repositories of their own later. They all use the same door,
so ours can do nothing that yours cannot. That door is the API, below.

- **An add-on can** put cards and pages on the canvas, store its own things, teach the lead new
  abilities, start work, and set rules for how agents are managed.
- **It asks first.** When you install it, you see what it wants and accept or refuse. The core
  checks that again each time the add-on uses it.
- **It runs in a box.** It reaches its own things, and what you allowed, and nothing else.
- **It can be switched off.** Its cards, abilities and work go. What it stored stays until you
  delete it.
- **It can replace the core's screens**: the chat, the work, what you've made, or the whole home. You
  choose that in Settings. If it breaks or is removed, the core's own screen comes back.
  Agents and Settings can follow once the API can change them.
- **It can never replace, cover or imitate** signing in, questions that need your yes, the list of
  add-ons with its off switches, or the way back to the core's screens.

**Goals shows why rules matter.** With the core alone, you tell the lead how to work each time.
Goals lets you write it down once: what must be true before something is done, what it may spend, who
builds, who reviews, and when to ask you. The core then holds the lead to those rules. An add-on's
rules can be stricter than the list above, never looser.

## The API

There is one [API](api.md), and everything uses it: the core's own screens, add-ons, and programs you write
outside Evoker, in any language.

- **Each caller has a key of its own**, with only the permissions you accepted. You can see every
  key and take it back.
- **It works both ways.** A caller can ask and act, and can also listen for what happens, such as
  work that finished.
- **Agents reach it too.** The core offers the same abilities to agents as MCP tools, made from the
  API, so an add-on describes an ability once.
- **Your yes is not in it.** Accepting permissions, approving a question and installing happen only
  on the core's own screens, with you signed in. No key can do them.
- **It has versions.** Until version 1 it may change. After that, what works goes on working, or
  you are told well before it stops.

## Themes

A theme is a set of named choices: colours by what they mean, type, spacing, corners and movement.
It holds no code, so it can change how things look and nothing else.

- The core comes with a dark theme and a light one.
- Every card receives the current theme and follows it when it changes.
- The core comes with a guide for add-ons: what each name is for, ready-made buttons, fields and
  lists, and examples. Agents get the guide whenever they build something for the canvas.
- A check tells an add-on's maker where it ignores the theme, or where text becomes hard to read.
- The questions that need your yes always stay readable, whatever the theme says.

## Not in the core

- **Ideas, Projects and Goals.** Evoker builds these as its first add-ons, without seeing the old
  code. We compare them with the old ones to learn how good Evoker is.
- **Running the apps it builds.** Not yet.
- **Stewards, charters, specs accepted by hand, and the older app.** Gone.

## How we build it

- A new repository, `evoker`, and an empty database. Nothing in it reads the old storage.
- Brought over and cleaned up: the sandbox, running agents and counting their cost, sign-in,
  backups and installing, the protection of the limits, the formal model tooling, and the canvas.
- Written new: storage, the chat and its lead, agents, settings, proof, and the add-on door.
- The old tests are our list of lessons. Each one is carried over, or dropped on purpose.
- Anything that is a matter of taste or budget is a setting, because others will run Evoker too.

**It is finished when**, with no add-ons installed, you can ask for an app and get a working one,
keep changing it, and then ask for an add-on, accept what it wants, and place it on your canvas.
