# What changed

The website shows this at https://evoker.run/changelog.html, and each release has its own part of it. Write what a
person notices, in plain words. What is under "Next" is shown nowhere until it gets a version and a date.

## Next

- **A new home.** One ring shows all that goes on: a circle for each project or piece of work, with its spark as far round as it is. Light runs along it while agents work, and it is amber when it needs you. What needs you most stands beside it, large, and you can say what you want from the foot of the screen. **It is yours to arrange:** the pencil makes the ring, what needs you, and what goes on into pieces you can move, resize or take off, with any card beside them, on your phone and your computer each its own way. The cards you arranged before are under **Your cards** at the top. If you like them better as your home, choose that in Settings.
- **One home, and cards that belong on it.** The separate page Your cards is gone, as the home itself can be arranged. If you had arranged it, it is a page of your own now. Cards lie right on the page, as the ring and the list do, and are only as high as what is in them: the size you give one is the most it takes. The cards of the add-ons that come with Evoker follow this look.
- **One card for one thing.** Several cards said the same. What needs you and what goes on are Evoker's own pieces, and the add-on Needs you is not needed any more. What goes on shows the steps of each thing. What was finished is the card Today, which shows nothing else now, and all work is the card Board. A card you placed that is gone gives its spot to the one that does its job. Without those two add-ons, "What was finished" is a line below what goes on.
- **Settings you can see.** Each thing you can set is a picture of how it is now, which is also where you change it: limits on a line you drag, looks as small homes, the way of a change with a place for a reviewer, your backups in time. What is long, such as all about one add-on, is a page of its own. Nothing was taken away.
- **The place to write stays at the end of the home.** On an iPhone it could float in the middle of the screen, with the list showing below it.
- **Better screens in what you have built.** Agents read a guide to design before they make a screen for an app or a page. They choose a character for it, look at it on a computer and a phone, and mend what they see. What you like is kept in `DESIGN.md` in its repository, so the next agent knows it too.
- **Agents are told not to keep each other waiting.** Their guides now say to keep an app quick to build and start from a fresh copy, and not to fill the queue of formal checks with throwaway models.
- **Agents no longer wait for formal checks.** They go on building while Evoker searches, and are told what came out. Several checks run at the same time. If a rule breaks after a change went in, the chat tells you. A switch in Settings puts them off: agents then build without them, and what is in place is checked when you want it again. An add-on you allow it can show you the same switch.
- **The guide for add-ons describes the new look only.** It still told agents to put every list in a box, so new pages came out in the old style. It has a new example, says how to bring an older page to the new look, and has pieces for large numbers and wide bars.
- **Mocks open with one press.** A page in HTML that an agent attaches opens in Evoker, also on a phone, where it used to be a file to download. It runs apart from everything else and reaches nothing. Links to what agents attached open the same way, and agents are told to give you such links.
- **You see what you are asked about.** The pictures an agent attached stand under its question, each with its number. Any picture opens large in Evoker: swipe to the next one, and press it for its full size.
- **One objective can wait for others.** Say in the chat that things should be done one after another, or choose "When another objective is met" and tick which ones. It starts by itself when they are met, also if they were met long ago or while the project was paused. If one it waits for ends without being met, your list says what stands still because of it. An objective that ended can be told to wait too, and then begins anew. (Projects 0.10)
- **No limit, if you like.** Leave the limit of an objective empty, or that of "One piece of work" under Settings, and nothing stops to ask for more. When work asks, "No limit" is one of the answers. The limit for 24 hours still holds, if you set one.
- **One limit for an objective.** All its work draws from it, with reviews and parts, and only the objective asks for more. Before, each piece had a limit of its own, and a reviewer got what the work before it had left, which could be cents. What you answer, an amount or "No limit", holds for all of the objective, also for what is being worked on, and "No limit" lifts the one for a piece of work too. (Projects 0.16)
- **Work no longer ends while its tests still run.** An agent that waited for something it ran in the background was cut off after ten seconds and counted as done, and an objective could fail that way. Now it goes on when the result is there. A lead that ends without saying what comes next is asked once more. (Projects 0.16)
- **No limit in Settings is no limit anywhere.** Objectives still began with $10 of their own, so they asked. Now a new one has no limit when one piece of work has none, and choosing that lifts the limits you did not set yourself, also for what waits. One you give an objective yourself still holds. (Projects 0.16.1)
- **An answer in the chat can go without a limit too,** under Settings.
- **The disk no longer fills up by itself.** What building leaves in an agent's folder can be many gigabytes for each piece of work, and stayed for good. Now it goes when the work is over. When space still runs low, it is on the list of what needs you, and new work waits rather than fails. How much is free, and a switch, are in Settings.
- **You see why agents pause.** When Claude Code or Codex is at its limit, the chat says so and when agents go on by themselves. The work says it too, and so do objectives (Projects 0.10.1). Before, it only said "Waiting".
- **The chat costs about the same however long it gets.** The lead reads your own words in full, its newest answers too, and the start of older ones. All of it is kept, and it looks up the rest when it matters.
- **What a project has cost** is added up again when another add-on, such as one of your own, has work too. It said $0.00.
- **The same card many times.** An add-on can let you put a card on your screens as often as you like, each one set up its own way, such as a chart for each project.
- **Formal checks take less time.** A model that Evoker saw hold is never searched again while its files stay the same, also when other work or a review asks. "Check again" still does. Agents are told to begin with small models, and hear it when a check took over a minute.
- **One formal model for several cases.** A model can have more setups, such as with and without reminders, in a small file each. All must hold, and only a setup that is new or changed is searched. Agents had to copy the whole model for that.
- **The mark tells how things stand.** The spark of Evoker’s logo goes round while agents work, and is amber while something needs you.
- **Easier to read at a glance.** A tick is done, an open ring has yet to begin. Only the main thing to press has the bright colour, and menus look the same in every browser.
- **A card you add comes into view.** On a phone it could land far below, as if nothing had happened. What a card pushes down keeps its order.
- **Open screens never stay on an older build.** They load anew when Evoker does, also when the version has the same number.
- **For add-ons, the same look for less work.** `/add-on-parts.js` has the ring, the reader of Markdown, how work stands and the field for dollars, just as Evoker's own screens have them. `setGoing` puts what goes on in your add-on on the home, and `going` reads it. The guide says how to make a page in the new style. Projects 0.13 uses all of it.
- **Today, Board, Talk and In numbers have the new look.** Each first says in one sentence or one number how things stand, and marks work as Evoker's own screens do. Work that waits for your yes is amber on them too.
- **For add-ons:** `"many": true` on a card, and `evoker.card`, which says which one it is. `evoker.openWindow` shows a page over the screen, such as to set a card up. `was` keeps placed cards when you rename or merge them. `limitCents` of work is null when it has no limit. `pausedUntil` of work, and `evoker.time`, say when it goes on.

## 0.1.6 (2026-12-27)

- **One list of what needs you.** A mark at the top says how many things wait, from every page. Press it to see them all: questions, changes that wait for your yes, repositories that cannot be reached, and what your add-ons put there, such as a project whose money is used up. The new add-on **Needs you** shows the same list as a card: `evoker add needs`.
- **Know what you say yes to.** Beside every **Approve** are three lines: what changes, what was checked, and where it goes.
- **Your first agent is set up right in the chat.** If a program is not signed in yet, it says what to do, and looks again when you press. Then a few examples show what you can ask for.
- **Give work the limit you want.** When work reaches its limit, you see it beside what is spent, and can set another: press +5, or write a number or a sum, such as `+10`. Every field for dollars takes sums. Yes gives at least $1 more, and says how much. Anything else you wrote there used to stop the work.
- **A Send button** beside answers you write yourself.
- **An open app says which version it is,** and shows a newer one by itself as soon as it runs.
- **Point is called Feedback now.** Press the thing you mean, or only write.
- **Add-on pages no longer stay blank** in Safari now and then.
- **Two new themes.** Silver pairs cool grays with blue, and Ember pairs warm neutrals with copper. Both have light and dark versions under Settings → Look.
- **Projects 0.9:** "Start again" is **Rework** now. It asks what should be different before anything starts. **Stop** ends what runs, and "Go on" takes it up where it was. "Leave it" takes something off your list without doing anything. It asks for the right to tell you what waits. When little of an objective's limit is left, it asks once for a new one, and no longer lets each piece of work stop to ask.
- **For add-ons:** `setNeeds` puts things in the list, `needs` reads it, `evoker.openNeeds` opens it, and `approval` on work gives the three lines.

## 0.1.5 (2026-12-26)

- **Open what was built.** One press on a project, an objective or a repository starts it and shows it, on a phone too. It rests a while after you leave, and keeps its data for the next time. Two arrows go back and forward in it, and ✕ closes it. An app never sees your sign-in to Evoker. Opening apps has not been tried with Evoker on a Mac yet: tell us how it goes.
- **Try a change before it goes in.** "Try it" opens a change that is done but not in yet, on a copy of your data. Then put it in, or say what should be different, and its agent goes on with it. A project can wait for you each time: the setting is "Before a change goes in". Your devices tell you when something waits.
- **Point at what is wrong.** Press Point, then the thing you mean, and write a few words. The lead gets them with a picture and the place in the app.
- **Reviewers use it too.** An agent that looks at a change can start it and use it, not only read it.
- **An app can use your sign-in to Claude Code,** if you let it. It asks once for each app, and you can take it back under "What you've made".
- **For add-ons and agents:** `openApp`, the tool `open_app`, and `evoker.run.json`, which says how a repository starts. Projects 0.8 uses them.
- **Evoker updates itself, however it got there.** One you put on a computer by hand gets a new version with one press too, as one from the installer does. Only one that Nix or the system looks after is left to them, and then the button says so.

## 0.1.4 (2026-12-26)

- **Talk to the lead of an objective.** Each objective in Projects has a page of its own now, with a chat beside it. Ask how it goes, change your mind, or decide something, also while agents work. Under each answer you see what came of it.
- **Say it anywhere.** What you say about an objective in the main chat is put into the chat of that objective, in your own words, and stays there. The main chat tells you where it went.
- **Agents listen while they work.** Something you add reaches an agent between two steps. It goes on with what it has, and does not begin again.
- **A project you can read on a phone.** Its page begins with the objectives, one line each, by a short name that the lead gives and you can change. The pictures of one feature are one line that unfolds. The repository, what everybody knows and the settings come last.
- **The newest message at the top or at the bottom.** You choose under Settings, Look, for every chat. The place to write is beside it.
- **A button to the newest message** floats over a chat when you read further back, with a dot when something new came. What you read stays where it is.
- **How many backups stay is yours to set:** how many of the newest, and for how long one of each week. Settings also says how much room they all take.
- **For add-ons:** a chat about anything they store, with `openThread`, and `tellWork` to tell an agent something while it works. Projects 0.7 uses both, and asks you for the right to have chats when you update it.

### Fixes

- An objective made right after its project could vanish when Projects was busy at that moment.
- Your answer is always heard. When you answered before an agent had ended its turn, it could finish without it. What you answer to a question the lead asked in the chat reaches the lead as well.
- What you stop is stopped: it starts nothing more, its open questions go away, and what carries it on waits until its agent has left the folder.
- Agents that wait for their turn do not begin when the limit is used up meanwhile. Each could cost one step more.
- When the power goes off while you go back to a backup, Evoker puts everything back as it was before. It could begin with nothing.

## 0.1.3 (2026-12-25)

Projects that keep one lead and remember what you decided, more ways to sign in, and pages of your own.

- **More ways to sign in.** Add a passkey, and your face, finger or security key signs you in. Or set a password. The link still works, and always lets you back in.
- **Pages of your own.** Add as many blank pages as you like, each with its own name and cards. One menu has them and the pages of add-ons, in the order you choose. On a phone it opens from the name of the page.
- **Cards line up by themselves.** Choose the cards you want on a page, press Align, and they fill the screen. Shuffle shows another good way, as often as you like.
- **Questions come to you.** What waits for your word shows as a card on whatever page you are, and you answer it right there. Press Later, and a mark at the top keeps it in mind.
- **Evoker updates itself.** It looks every hour for a new version and asks you. On your yes it checks what came, tries it on a copy of your data, makes a backup and starts again. Settings has a switch for it.
- **A lead that stays.** In Projects each objective has one lead, from the first plan to the last check. Tell it what you want more or different, also after the objective was met, and the same one goes on and remembers.
- **What everybody in a project knows.** A project has a page with what you decided, in your own words, the look you approved, and what is still open. Every agent reads it before it begins, and you can change it.
- **A second pair of eyes.** In Projects another agent checks each change before it goes in, and looks at screens beside the pictures you approved. What the screens share is made first. Under Settings of a project you choose who checks, or nobody. When a change comes back, the same one looks again, and only at what is new.
- **Agents open what others made.** Pictures and reports from earlier work can be opened, not just seen by name.
- **Changes go back to who made it.** Ask in the chat for a change to finished work, and the same agent does it, with what it remembers.
- **Add-ons in one line.** `evoker add who/what` gets one from GitHub, and `evoker add talk` one of Evoker's own. Or write it in Settings, Add-ons. You see what it asks for and where it comes from before you say yes.
- **A page with add-ons.** [Ours, and those of the community](https://evoker.run/add-ons.html), with a way to put yours on the list.
- **This changelog.**

### Fixes

- The link above a page leads back to where you came from, and says where that is. It always led to the same place.
- Agents commit with the private address GitHub gives you. GitHub refused their changes when you keep your own address private there.
- When GitHub still refuses a change for that reason, Evoker says so in plain words, and what to do.

## 0.1.2 (2026-12-25)

The first version tested on real Macs.

### Fixes

- Formal checks work on a Mac. Its sandbox did not let the checker write its files or open the port it needs for itself.

## 0.1.1 (2026-12-25)

The first version for everybody.

- **Repositories have an owner.** Two owners can each have one with the same name. What is only in Evoker is kept under `core` or `addons`.
- **Projects uses what you have.** When a repository with that name is there already, it offers that one instead of making an empty one.

### Fixes

- A project could not get a repository when another one had the same name.

## 0.1.0 (2026-12-25)

The first version, for a few testers.

- **A chat that builds.** Say what you want. A lead plans it, and agents build it in a sandbox, with Claude Code, Codex or Pi.
- **A screen of your own.** Put cards where you like, on a computer and on a phone, in the look you choose.
- **Add-ons.** Cards, pages, tools and programs that agents make for you. They get only what you say yes to, and can stand in for Evoker's own screens.
- **Proof.** Changes can wait for tests, for a review by other agents, or for a formal model that Evoker checks itself.
- **GitHub.** Bring in repositories, and get changes back as pull requests or directly.
- **Limits, backups and notifications.** What may be spent, copies of everything with a way back, and a message on your phone when something waits for you.
- **One line to install it,** on Linux and macOS.
