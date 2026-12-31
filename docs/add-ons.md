# Making an add-on

An add-on gives Evoker something new: cards for the person's screen, pages, things it stores, abilities
for the lead, and a program that works when nobody looks. It is a repository with an `evoker.json` at
the top. There is nothing to install or build unless you want to: plain files are served as they are.

**It lives inside Evoker.** Do not make a server, a sign-in or a database. Evoker has them.

## How to go about it

1. Write `evoker.json`, the pages, and the program if there is one. Pages follow
   [Evoker's design](#designing-a-page), unless the person asked for another look. The same goes when you change an
   add-on that does not follow it yet.
2. Run `evoker try .` in the repository, in the background. It starts a throwaway Evoker with only your
   add-on in it, and prints the addresses to open. Nothing there is real and nothing costs anything.
   Look at the cards and pages in a browser (`chromium` is there, if Evoker's computer has it), and check them
   against [Designing a page](#designing-a-page).
3. Commit, `submit`, and then `offer_add_on`. The person reads what it wants and says yes or no.

A newer version goes the same way. Leave names in `stores` as they are: what is stored must still fit.
New fields there cannot need a value (`String`, not `String!`), as older things have none.

## evoker.json

```json
{
  "name": "notes",
  "title": "Notes",
  "version": "0.1.0",
  "api": 0,
  "stores": {
    "Note": { "text": "String!", "done": "Boolean!", "answer": "String", "work": "Work" }
  },
  "cards": [{ "name": "open", "title": "Open notes", "page": "cards/open.html", "size": [8, 22] }],
  "pages": [{ "path": "/", "title": "Notes", "page": "pages/notes.html" }],
  "abilities": [
    { "name": "keep", "does": "Keeps a note the person wants to remember", "input": { "text": "String!" } }
  ],
  "program": { "run": ["node", "program.mjs"], "wakesOn": ["row.changed", "work.done", "work.failed"] },
  "wants": [
    { "permission": "work.start", "may": "READ", "why": "To find an answer to a note that asks something" }
  ]
}
```

- `name`: small letters and digits. It goes in front of everything the add-on has.
- `stores`: types, with their fields. A field is `String`, `Int`, `Float`, `Boolean`, `Time`, `JSON`,
  one of your own types, or one of the core's (`Work`, `Repository`, `Agent`, `Artifact`, `Question`,
  `Message`). `!` means it must be there, `[Note!]!` is a list. Money is in cents.
- `cards`: pieces for the person's canvas. `size` is in columns (24 across a wide screen) and rows of 16
  pixels, and the most room the card takes: with less in it, it is lower. The person can give them any size, so they
  must work narrow and low. A card is on a screen once,
  unless it has `"many": true`: see [a card that can be there many times](#a-card-that-can-be-there-many-times).
  `was` lists the names of cards of an earlier version that this one stands for now. Without it, those the person had
  placed go from their screens when you rename or merge cards. It can also name a card of another add-on, like
  `"lists/all"`, or one the core once had, like `"evoker/work"`: when that one is not there any more, or switched off,
  yours takes its spot. Use it when your card does the same job.
- **One card for one question.** Before you make a card, look at what is on the home already: what needs the person, what
  goes on, the chat, what was made. Add to those with `setNeeds` and `setGoing` instead of showing the same again.
- `pages`: whole pages. The one at `/` gets a link at the top of the screen. A page also gets every path
  below its own that no other page has: with a page at `/project`, `evoker.path` may be `/project/12`.
- `replaces`: on a card, `"chat"` or `"repositories"`; on a page, `"home"`. It can then stand in
  for that screen of Evoker, once the person switches it on in Settings. It needs the permission
  `replace`. See [standing in for a screen](#standing-in-for-a-screen).
- `thread`: on a page, the type of the things that have a chat beside it, such as `"Note"`. The path of the page
  then ends with the id of the thing. It needs the permission `threads`. See [a chat beside your page](#a-chat-beside-your-page).
- `abilities`: what the lead can do, as a tool called `notes_keep`. Agents doing work that your add-on
  started have them too. They need a program.
- `wants`: what it needs beyond its own things, each with a reason the person reads. Ask for little.

| Permission | Lets it |
| --- | --- |
| `chat.read` | Read the chat |
| `chat.speak` | Say something in the chat, with `say`. The lead does not answer it |
| `threads` | Have chats of its own beside its pages, and read what is said there |
| `work.start` | Start work, `may` `READ` or `CHANGE`. With `CHANGE` also make repositories |
| `work.read` | See all work. What it started itself it always sees |
| `replace` | Stand in for a screen of Evoker, once the person switches that on |
| `work.steer` | Stop work it did not start |
| `repositories.read` | See the repositories, and link to them |
| `repositories.make` | Make new private repositories on the person's GitHub, under an owner they chose. Also needs `work.start` with `CHANGE` |
| `agents.read` | See the agents, and choose who does work it starts |
| `rules.set` | Set limits for all work about one of its things |
| `checks.set` | Show the person the switch that puts formal checks off for everything, with `setChecksLater`. Only from a page or a card, when they press it: a program cannot |
| `network` | Reach the `sites` it names, from its program. See "The internet" |
| `notify` | Show what goes on with your things on Evoker's home, with `setGoing`, put what waits for the person on its list, with `setNeeds`, and send notifications to their devices, with `notify` |
| `<add-on>.read` | Read what another add-on stores |

## The API

One GraphQL API, for pages and program alike. Your types are in it with your name in front:

```graphql
{ notes_notes(first: 50, after: "12") { nodes { id text work { state answer spentCents } } next } }
{ notes_note(id: 3) { text } }
mutation { notes_putNote(input: { text: "Milk", done: false }) { id } }
mutation { notes_putNote(id: 3, input: { text: "Milk", done: true }) { id } }
mutation { notes_removeNote(id: 3) }
```

- **`put` with an id replaces the whole thing.** Give every field again, also those that stay.
- A link is given as an id, and read as the thing it leads to. Lists come newest first, in pages.
- A field that leads to something you may not see is empty.
- With `chat.read`, `message { files { nodes { id name bytes } } }` lists what the person gave. You get names, not contents.
- One request may load 2000 things and have 400 fields. Ask the schema itself for all there is:
  `{ __schema { types { name fields { name } inputFields { name } } } }`.

The core's own changes:

```graphql
startWork(input: {
  title: "In the person's list"   # a few plain words
  ask: "All the agent needs to know. It sees nothing else."
  may: READ                       # or CHANGE, which needs a repository
  limitCents: 200                 # optional: the most it may cost, with its parts. Leave it out unless you have a reason
  agent: 2                        # who does it. Leave it out for whoever is free
  repository: 5
  about: { type: "notes_Note", id: 3 }
  paidBy: { type: "notes_Note", id: 3 }   # optional: whose limit pays for it, see setLimit
  once: "note-3"                  # the same name again starts nothing, and gives the same work
  continues: 12                   # earlier work of yours that this carries on, by the same agent
  thread: 4                       # the thread of yours it belongs to
  says: true                      # what it answers is said in that thread
}): Work!
stopWork(id: ID!): Work!
tellWork(id: 7, text: "In minutes, not in hours"): Work!
openThread(input: { about: { type: "notes_Note", id: 3 }, title: "Ferns", page: "/note/3",
                    agent: 2, knows: "…" }): Thread!
closeThread(id: ID!): Boolean!
newRepository(name: "small-letters", about: "One line", owner: "a-company"): ID!   # the owner is optional
putOnGithub(repository: 5, owner: "a-company", name: "trail-map"): Boolean!   # asks the person, who says yes or no
setRule(about: { type: "notes_Note", id: 3 }, limitCents: 5000, atOnce: 2,
        reviewers: [4], needs: [TESTS], hold: true,
        lookAt: "What reviewers should look at too"): Boolean!
setLimit(of: { type: "notes_Note", id: 3 }, limitCents: 5000): Boolean!   # without limitCents there is none
release(id: ID!): Work!
sendBack(id: ID!, why: "The title is gone"): Work!
wakeAt(name: "every-morning", at: "2027-01-31T08:00:00Z"): Boolean!
say(text: String!): ID!
notify(title: "Rain at five", text: "Take a coat", open: "/today"): Boolean!
setNeeds(needs: [{ key: "bill-3", title: "The bill of May", text: "It is due on Friday.",
                   page: "/bill/3", does: "Pay it", tell: true }]): Boolean!   # all that waits now
setGoing(going: [{ key: "3", title: "Bird calls", text: "Recordings by day", page: "/note/3",
                   done: 2, of: 5, about: [{ type: "notes_Note", id: 3 }] }]): Boolean!   # all that goes on now
```

- **Work** is `WAITING`, `WORKING`, `ASKING` (the person is asked something), `HELD` (done, but not in
  yet), `DONE`, `FAILED` or `STOPPED`. Its `answer` is the text the agent ended with. Finished work of an add-on is not told in the
  chat: show it on your page.
- **To tell an agent something while it works**, use `tellWork`. It hears it between two steps, or at the latest
  when it would end, and goes on with what it has. Work that is done takes nothing more: start new work with
  `continues`.
- **To have the same agent go on**, for a change to what it made or for more of it, start new work with
  `continues` and the id of the earlier one. The agent remembers what it did and has its folder at the same
  place, made anew from the newest version. It waits until the earlier work ended. When remembering would be
  dear, because hours went by and there is a lot of it, the agent begins anew instead. You cannot tell
  beforehand, so write in `ask` all that matters, as always.
- **Files that work attached** are for agents too: they open them with the tool `open_artifact`. Give the
  numbers in `ask`, such as those of pictures the person approved.
- **Money is the person's to limit.** They set in Settings what one piece of work may cost and what your
  add-on may spend in a day. Work that asks for more gets what they set, so read `limitCents` back: it is null
  when they set no limit, and what you start without one then has none. Make
  up no limit of your own; where a limit is part of what you do, let the person set it on your page.
- **One limit for many pieces of work** is `setLimit`, and work that names its thing in `paidBy` draws from it, with
  all its parts and reviews. When nothing is left, all of it stops and the person is asked once, for the whole. What
  they answer holds for all of it. It takes the permission `rules.set`.
  - Call it when the thing is made, before you start work. Give that work no `limitCents`.
  - From a page or a card it is the person's choice, so call it there only when they set it. It holds at once, also for
    work that runs, and then the limit for one piece of work in Settings does not hold as well.
  - Your program can say what holds until they choose, with `beforeCents` for what was spent earlier. It does not change
    what they chose. For something that comes back, call it with `anew: true` each time, and it counts from 0.
  - `{ usualLimitCents }` is what the person lets one piece of work cost. When it is empty they want no limit, so begin
    without one: until they choose one for the thing itself, what your program sets does not hold then.
  - `{ limits { type id limitCents spentCents } }` gives all of yours. The event `limit.changed` tells you that the
    person chose another, on your page or in their answer. Take that over if you keep it too.
- **A rule** is kept by Evoker, whatever agents or your program do. All work about the thing, and its
  parts, may cost `limitCents` in all, and at most `atOnce` agents do it at a time. The rest waits. Work
  over the limit ends as `FAILED` and says so, and nobody is asked: where the person may give more, use `setLimit`. Set the rule before you start the work. For something that
  runs again and again, store each run as a thing of its own, and set the rule on that.
- **Before a change goes in**, a rule can want more. The core sees to it, whatever the agents say, and
  sends the work back to its agent until it is so. After three times the person is asked.
  - `needs`: proof of these kinds that held, `TESTS` or `MODEL`. What Evoker checked itself is `MODEL`.
  - `reviewers`: ids of agents that look at the change. All must let it pass. Take one on another model.
    `lookAt` tells them what to look at besides what is wrong, such as a look to compare with.
  - `hold`: it waits for you. You hear `work.held`, and `waitsFor` is `RELEASE`. Look at it, and call
    `release`, or `sendBack` with what to do. While it is reviewed, `waitsFor` is `REVIEW`.

  `setRule` sets the whole rule: say every part again that stays. The person can have every change
  reviewed, also without a rule. A review is work of its own, a part of what it reviews.
- **A repository may be elsewhere too**, such as on GitHub: then it has a `url`. Changes go there as the
  person chose, once the work is done. Work with a pull request has a `link` to it.
- **A notification** goes to the devices the person chose, and only while Evoker is not open in front of
  them. `open` is a path of one of your pages. It gives `false` when no device takes any. Send one only for
  what the person would want to be interrupted for: more than 20 an hour are refused.
- **An agent's answer is text.** When you need something structured from an agent, give it an ability
  to hand it in with, such as `notes_keep`, and tell it in `ask` to use that. Check what it gives: the
  program may refuse with a reason, and the agent tries again.

### Repositories on GitHub

Evoker holds the person's sign-in to GitHub, so never ask for a key of your own for this. With
`repositories.make`:

- `{ owners { name own } }` lists under whom one can be made: the person's own account first, then their
  organisations. It is null when they did not sign in to GitHub, which they do in Evoker's Settings. An
  organisation can be missing, so also let the person type a name.
- `newRepository(name:, about:, owner:)` makes a private one there and here, connected: what agents finish
  goes to GitHub by itself. **Ask the person for the owner first, each time you do not know it.**
- It throws an error to show when it cannot: the name is taken, or the owner does not let them. Ask again with
  the same name if there was no clear answer: you do not get two.
- Without `owner` the repository is only in Evoker. `putOnGithub(repository:, owner:, name:)` puts it there
  later, private and connected. Evoker asks the person first, on whatever page they are, and gives `true` once
  it asked: the repository gets its `url` when they say yes.
- `Repository.url` is where it is, and empty when it is only in Evoker.
- **A name alone does not say which one it is:** two owners can each have a `trail-map`, and Evoker may hold one
  too. Tell them apart by `id` or `url`, and show `owner/name`. The `owner` of one that is only in Evoker is a
  place Evoker chose: `core`, or `addons` for the add-ons it uses. It is no account on GitHub.

In `evoker try` GitHub only pretends: the owners are `you`, `a-company` and `refuses`, which never lets you.

## Pages and cards

```html
<!doctype html>
<html lang="en">
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Notes</title>
  <link rel="stylesheet" href="/add-on.css" />
  <script src="/add-on.js"></script>
  <div class="title"><h1>Notes</h1></div>
  <section class="group"><div id="list" class="panel"></div></section>
  <script>
    evoker.live("{ notes_notes(first: 50) { nodes { id text } } }", {}, ({ notes_notes }) => { /* show it */ });
  </script>
</html>
```

Each is in a frame of its own, with no sign-in, no storage and no network. It loads only its own files,
by relative addresses, and those of Evoker: the two above, and `/add-on-parts.js` with
[parts of its own screens](#parts-of-evokers-own-screens). `/add-on.js` gives:

- `evoker.ask(query, variables)`: a promise of the data. It throws an `Error` whose message can be shown.
- `evoker.live(query, variables, show, failed)`: the same, and `show` again whenever the data is
  different. It gives back a function that stops it. Do not write over a field somebody is typing in.
- `evoker.open("/project/12")`: opens one of your pages. A plain link to another page does not work.
  With `{ instead: true }` as well, nobody comes back to the page it is called from, like a form that is done.
- `evoker.openArtifact(id)`: opens a file that work attached, over the whole screen: a page in HTML runs there, by itself and without the internet. Call it from a press.
- `evoker.openApp({ repository, work, thread })`: starts what is built in a repository and shows it. With `work`, the
  change of that work, which is not in yet, on a copy of the person's data. With `thread`, what they point at goes to
  that chat. An Evoker before 0.1.5 has no `openApp`, so look whether it is there.
- `evoker.openWindow(path, { title })`: shows one of your pages in a window over what the person looks at, from a card
  or a page. It is for something short, such as setting up a card. Evoker draws the title and a Close button, so the
  page needs neither, and it is as high as the page. `evoker.close()` closes it from inside. A field that was typed in
  gets its `change` first, and what you asked is waited for, so keep each choice at once. In a style sheet it is
  `html[data-in="window"]`. An Evoker before 0.1.7 has no `openWindow`.
- `evoker.time(seconds)`: when something goes on, in the person's own way, such as "10:20 PM". Work whose agent's
  account is at its limit is `WAITING` and has `pausedUntil`; it goes on by itself then. Say so with
  this, so that nobody thinks it is stuck. An Evoker before 0.1.7 has neither, so look whether `evoker.time` is there.
- `evoker.openNeeds(id)`: opens the list of what waits for the person, at one of its `needs` if you give its id. An
  Evoker before 0.1.6 has no list, so look whether `openNeeds` is there.
- `evoker.back("/")`: goes to where the person came from, which may be their home or another page. `evoker.from` is
  what that is called. If they came from nowhere, it is `undefined`, and your page `/` opens.
- A plain link to a site, `<a href="https://…">`, opens in a new tab. The first time, Evoker shows the person
  the address and asks. `evoker.visit(url)` does the same from a button.
- `evoker.path`: where the person is within the add-on.

Text from people and agents goes in with `textContent`, never as HTML. An agent's text is Markdown.

## What goes on, on the home

Evoker's home is a ring: a circle for each thing that goes on, with its spark as far round as the thing is. Light runs
along it while agents work, and it is amber while it waits for the person. If your add-on has things that go on for
longer than one piece of work, such as projects or trips, put them there with `setGoing`.

- **Give all that goes on now, each time**, as with `setNeeds`. What you leave out is gone from the ring. Leave out
  what has not begun and what is done.
- One circle for each thing the person has in mind, not for each piece of work. Few is better: the ring has room for
  about five, and Evoker takes those that matter most.
- `text` is a short line below its name: what is done now, or what comes next.
- `done` and `of` say how far it is, in things that are really done. Up to twenty show as steps on its line. Leave them out when nobody can tell. Never guess, and
  never give a percentage that somebody made up.
- `about` names all things of yours that the work for it is about. From that work Evoker finds by itself how many agents
  are on it, what it cost, and whether it asks something. **You do not say that it is being worked on**, so it is never
  said when it is not so.
- `needs: true` says that it waits for the person for another reason. Put that reason on the list with `setNeeds` too.
- Work of yours that is about nothing on the ring gets a circle of its own while it goes on.

`{ going { id title text state done of atWork spentCents pausedUntil since page addOn work { id } } }` reads all of it,
with `work.read`. `state` is `NEEDS_YOU`, `WORKING` or `WAITING`. An Evoker before 0.1.7 has neither, so do not let your
program fail over it.

## What waits for the person

Evoker has one list of everything that needs the person, behind a mark at the top of every page. Questions, changes
that wait for a yes and repositories that cannot be reached are in it already. Put your own things there with
`setNeeds`, and do not send a notification for them as well.

- **Give all that waits now, each time.** What you leave out is gone from the list. An empty list clears it. So call it
  at the end of your program, from how things are, and do not keep track of what you said before.
- `key` is your own name for the thing. The same `key` stays the same line, also when its words change.
- `page` is where the person can settle it, and `does` is the word on the button that leads there: "Pay it".
- A new one is told to their devices, unless `tell` is false. Say false when they heard of it already, such as in a chat.
- Only what they have to do or decide belongs there. What is merely new does not.

`{ needs { id title text since addOn page does question { id } work { id } repository { id } } }` reads the list, with
`work.read`. The person answers and approves on Evoker's own screens: `evoker.openNeeds(id)` leads there.

If you have a button that lets a change go in, call it **Approve**, and show what there is to know beside it:
`{ work(id: 7) { approval { changes checked unchecked goes } } }`, in a `dl.approval`. It is empty when nothing waits.

## A chat beside your page

Something large, that the person steers for days, can have a chat of its own: a thread. Evoker shows it beside your
page about that thing, or on a phone on a tab before it. A press on something you put with `setNeeds` opens your page itself, at its top. Evoker draws the chat itself, so your page neither sees nor
changes it there, and questions that need the person's yes are safe in it.

```json
"pages": [{ "path": "/note", "title": "Note", "page": "pages/note.html", "thread": "Note" }],
"wants": [{ "permission": "threads", "why": "So that you can talk about each note" }]
```

1. Your program opens it with `openThread`, and from then on `/note/3` has a chat. Say in `knows` all that whoever
   answers must know: how things stand, and what to do with what the person says. Call it again whenever that changes.
2. The person writes there, and the agent you named answers, quickly. It can look things up, stop work of this thread
   or tell its agents something, ask the person, and use your abilities. It builds nothing itself. For that, give it an
   ability that starts work.
3. Start work with `thread`, and the person sees there when it runs, ends or asks something. With `says` its answer is
   said there too, as the lead's.

What the person says about it in the main chat gets there as well, in their own words: Evoker's lead passes it on and
says where it went. You do nothing for that.

## Standing in for a screen

A card or page with `replaces` takes the whole place of Evoker's own, for a person who chose that.

- **Load `/add-on.js`.** It says when the page is there. If it is not within ten seconds, or has an error
  that nothing catches, Evoker's own screen comes back, with a word about why.
- **What the person types is theirs.** Where it stands in for the chat or the home, `say` speaks as the
  person, and the lead answers. It needs `chat.speak`. Send only what they typed and sent themselves.
- **Files**, in the chat only: `await evoker.addFiles()` lets the person choose some and gives
  `[{ id, name }]`, whose ids go with `say(text: "…", files: [ID])`. `evoker.openFile(id)` opens one of a message.
- **Not yours to show:** questions that need the person's yes. Evoker shows them itself, in a card
  over whatever page is open. Settings, agents and the top of the screen are always Evoker's.
- It does all that the screen it stands in for does, or says where to go for it.

`evoker try` shows it in its place. `addons/talk` and `addons/today` are examples.

## The look, and themes

`/add-on.css` gives your pages Evoker's look, and every theme works without doing anything, **as long as
you name colours and never write them**. A theme changes these values:

| Value | For |
| --- | --- |
| `--page`, `--panel`, `--raised` | What things lie on: the page, a card, something on a card |
| `--ink`, `--ink-soft` | Text, and text that matters less |
| `--line`, `--line-strong` | Lines between things, and around what can be pressed or typed in |
| `--live`, `--on-live` | What runs now and the main button, and text on it. Use it little |
| `--need`, `--need-surface`, `--need-line` | What waits for the person |
| `--wrong` | What failed |

Sizes: `--space-1` (4px) to `--space-8` (64px), `--text-s`, `--text-m`, `--text-l`, `--text-xl`,
`--radius`, `--radius-l`, `--tap` (44px, the least height of what is pressed). For transparent shades use
`color-mix(in srgb, var(--ink) 20%, transparent)`.

Also there: `input`, `select`, `textarea`, `.fields` around labelled fields, `.meta` for small print, `.wrong`,
`.lede` for a sentence that explains, and the pieces of the next section.

## Designing a page

**An add-on looks like a part of Evoker, unless the person asked for something else.** What they say about the
look goes first. Otherwise follow this section.

**A page is words, large numbers and one picture, right on the page. It is not a stack of boxes.** Put side by side, that is:

| Evoker's look | Not Evoker's look |
| --- | --- |
| One large sentence that says how things stand | A title, and a row of boxes with a number in each |
| One picture as wide as the page: a ring, bars, a trail, a chart | A small bar inside each row of a box |
| Lists right on the page, told apart by space or a thin line | Each list in a frame with round corners |
| Two or three sizes of text that are far apart | Everything in the same small size, only bolder here and there |
| Notes on how it was counted folded away at the end | A line of explanation below every heading |

**A box is only for three things:** what waits for the person (`.need-box`), a form or settings (`.panel`), and a card
the person can move about. If your page has more than one kind of box, or a box around a list, it is the old look.

Decide in this order, before you write any of it:

1. **The sentence.** What does the person want to know when they open it? Say that, with the real name or number in
   it: "Reviews took the most time.", "Two trips need a date.", "27 loose ends."
2. **The picture.** What is the one thing to look at? Things that go on: the ring. Parts of a whole, or things compared:
   `.shares`. Steps: a trail. Days: a chart. It takes the full width, and the rest is quieter than it.
3. **The list** of what the picture shows. Often the picture is the list: each bar opens what is in it.
4. **The rest,** folded away with `.lines` or on a page of its own: old things, how it was counted, what is not known.

What waits for the person goes above all of it. Say each thing once: a number that is in the picture is not also in a
row of totals. One bright colour is for what is alive, and amber only for what needs the person now.

### When you are asked to bring a page to the newest look

That is a new page, not new class names. Leave the old page aside, write down what a person can see and do on it, and
decide the four things above anew. Then see that all they could do is still there. Look at pictures of the old and the new
one beside each other from far away: if the same boxes stand in the same order, you have not begun yet.

### The pieces

| For | Use |
| --- | --- |
| What a page says first | `h1.headline`: one short whole sentence. A page that is only for settings or for one thing has `.title` with an `h1` instead, and at most two buttons on its right |
| A sentence that explains it | `p.lede` right below. At most one |
| To choose what is shown | `.filters`: one row of `select` and `fieldset.choice`, below the headline |
| One to three numbers that matter most | `dl.numbers`, each a `div` with `dt` and `dd`. They are large and have no box. Leave them out when the picture says it |
| Parts of a whole, or things compared | `ul.shares`. In each `li` a `.share` with three things: the name, a `span.meter-bar` with a `span` as wide as its share, and the amount. As a `button`, `a`, or `summary` in `details`, it opens what is in it |
| How far several things are that go on | `<evoker-ring>`, always with the same in words beside it. `.with-ring` puts a ring and a list side by side |
| What goes on, and other lists of things | `ul.things` with an `a.thing`, `button.thing` or `div.thing` in each `li`: a `.dot`, `.thing-words` with a name and a line below it, and `.thing-end` for how far it is. With `is-needs-you` that end is amber. `.thing.small` for a long list |
| Lines that open something, or are folded away | `.lines` with `button.item`, or `details` with `summary.item` and then `.item-more` |
| A part of a page | `section.group` with an `h2` |
| The page of one thing | `button.back` on top, with `evoker.from ?? "Projects"` as its text and `evoker.back("/")` as what it does |
| How something stands | `.dot` and a word: `.dot.live` for what runs now, `.dot.need` for what waits for the person, `.dot.done` (a tick) for what is done, `.dot.wait` (an open ring) for what has yet to begin or go on, a plain one for the rest. Never a mark alone. If something is stopped until the person answers, say that, not that it is being worked on |
| What waits for the person | `.need-box`, at the top: what it is, and the button that settles it. `.need-box.big` when it is what the page is about: a `.meta` that says what kind of thing it is, an `h2`, and the buttons |
| Nothing there yet | The headline says it, a `p.lede` what will be here, and a `.button` begins. No box |
| What agents and people wrote | `<evoker-markdown>` |
| How work stands | `<evoker-work>` |
| An amount of dollars | `<evoker-amount>` |

**Settings and forms** are the one place for `.panel`: a `section.group` with an `h2` and one `.panel`, in it an `.item` for
each thing, with `.item-words` (its name, and one sentence in `.meta` about what it does) and `.item-end` for the control.
`.panel-foot` has the buttons of a form. When a control needs the width, use `.item.tall`: it then goes below.

| To choose or change | Use |
| --- | --- |
| On or off | `label.switch` with `<input type="checkbox" role="switch">` and an empty `span` |
| One of two to five | `fieldset.choice`: a `legend.sr-only`, and a `label` for each with a radio `input` and a `span` |
| One of many | `select` |
| A small number | `.stepper`: a button −, an `output`, a button + |
| Anything else | `input` or `textarea`, with a `label` |

### Parts of Evoker's own screens

```html
<script src="/add-on.js"></script>
<script src="/add-on-parts.js"></script>
```

These are the very same components that Evoker's screens are made of. Use them instead of making your own: they work
with every theme, by keyboard and with a screen reader, and what gets better in Evoker gets better in your add-on. Each
is an element. Set its properties, also again later, and it shows what is different.

| Element | Properties | Events |
| --- | --- | --- |
| `<evoker-ring>` | `things`: `[{ id, title, state, done, of, atWork }]`, as `going` gives them. `state` can also be `DONE`. `big` and `small`: the number in the middle and a word below it. `at`: the `id` that stands out. `still`: nothing can be pressed | `pick` when a circle is pressed and `look` when one is pointed at, with its `id` in `detail` |
| `<evoker-markdown>` | `text`. `under`: the level of the heading above it, 2 if you say nothing. `inline`: only what fits in a line | Links to files that work attached open by themselves |
| `<evoker-work>` | `work`, with `state waitsFor pausedUntil` of it | |
| `<evoker-amount>` | `cents`: what it is now. `label`: what it is called for a screen reader | `amount`, with the cents in `detail`, or `undefined` while no amount is written. It takes sums such as `+10` |

```js
const ring = document.createElement("evoker-ring");
ring.things = trips.map(({ id, name, booked, parts, open }) => ({ id, title: name, state: open ? "NEEDS_YOU" : "WAITING", done: booked, of: parts }));
ring.big = String(trips.length);
ring.small = "trips";
ring.addEventListener("pick", ({ detail }) => evoker.open(`/trip/${detail}`));
```

- The ring is as wide as the room it gets. From 460 pixels the names stand on it. Below that there are at most four
  circles without names, so the list beside it has to have them all.
- A ring is for things that go on. For how a whole is divided, or for amounts without an end, use `.shares` or a chart.
- Keep the element when you draw your page again, so that it moves on from where it was.
- An Evoker before 0.1.7 does not have the parts. `customElements.get("evoker-ring")` says whether they are there.

### How they behave

- **Settings are kept as soon as they are changed**, with a short "Saved" (`.kept`). No save button.
- **Making something new** opens a `.group` with a `.panel` at the top of the list, in place, with an item for each field. Ask only
  what cannot be guessed, and fill in the rest. Its `.panel-foot` has Cancel, and then the one that makes it.
- **`.button.solid` is for the one thing that finishes what the person is doing.** At most one is on the screen. The
  others are `.button`, and small ones in a `.panel-foot` are `.text-control`.
- **What cannot be taken back asks first**, in a `.need-box` right there: what will be lost, the button named after
  what it does ("Remove Walks"), and "Keep it".
- A button that works on something is disabled until that is done. What fails is said beside it, in `.wrong`, with
  what to do about it.
- What is there stays in its place while new things come in, and what was open stays open.

### Space and words

- A page is as wide as Evoker's own by itself. `<body class="wide">` is for what goes side by side, like lanes
  or a table with many columns.
- Between groups there is `--space-6`. The pieces do this. Your own style sheet should be short, and mostly about the
  one picture: when you find yourself writing buttons, boxes and lists, look for the piece.
- One `h1` on a page. No headings in capitals, no icons for decoration, no shadows, no gradients.
- What moves means something: light that runs says that agents work. Nothing else moves by itself, and nothing at all when
  the person asked their device for less motion.
- Few words. A page shows at most one sentence of explanation before the picture. What a number leaves out, or how it was
  counted, goes in one folded line at the end.
- Plain short words. Name things as the person does. Small facts go on one line with " · " between them.
- **A card is not a small page.** It has an `h2` with its name, the few things that matter now, and opens the page
  for the rest. The person can put it on their home, beside the ring,
  and on every other page they arrange.
  It lies right on the page like the pieces of the home itself, so give it no box, no background and no large headline.
  Its list is `<ul class="things">` with a `.thing` for each line: a `.dot`, the `.thing-words`, and what it comes to in
  `.thing-end`. A `.shares` works there too. An empty card says so in one short `.meta`.
- **A card is as high as what is in it**, up to the size the person gave it. `innerHeight` is all the room there is, so show
  only as much as fits, with a button to your page for the rest. What fills the room, such as a chart, makes its body
  `height: 100vh`.
- Nothing scrolls sideways at 390 pixels, and what is pressed is at least `--tap` high.

### A card that can be there many times

```json
"cards": [{ "name": "chart", "title": "Chart", "page": "chart.html", "size": [8, 19], "many": true }]
```

The person can put it on their screens as often as they like, each one set up its own way: one chart for each project,
or a clock for each city. Never make numbered copies of a card for this.

- `evoker.card` is the id of the one your page is drawn as. It stays the same when it is moved, resized, or the
  add-on is updated.
- What each is set to is yours to keep. Store it in a type of yours with the id in a field, such as
  `"Setup": { "card": "String!", "chart": "String!" }`, and look for yours when the card starts. If there is none, it is
  new: show something useful, or a button that sets it up.
- To set it up, show a page of yours over the screen, with the id in its path:
  `evoker.openWindow(`/setup/${evoker.card}`, { title: "Set up this card" })`.
- You are not told when one is taken off. Undo may bring it back, so leave what it was set to.
- One that was there before the card had `many`, or that has a name in `was`, has that old name as its id.

An Evoker before 0.1.7 refuses an add-on with `many` or `was`.

### One page, whole

This one shows what trips cost. Put it in a folder with an `evoker.json`, start `evoker try` there, and take its picture before
you begin: it is what yours has to stand beside.

```html
<!doctype html>
<html lang="en">
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Trips</title>
  <link rel="stylesheet" href="/add-on.css" />
  <script src="/add-on.js"></script>
  <h1 class="headline">Trains cost the most.</h1>
  <div class="filters">
    <select aria-label="Which trips"><option>All trips</option><option>Porto</option><option>Lisbon</option></select>
    <fieldset class="choice">
      <legend class="sr-only">Period</legend>
      <label><input type="radio" name="period" /><span>This month</span></label>
      <label><input type="radio" name="period" checked /><span>This year</span></label>
    </fieldset>
  </div>
  <dl class="numbers">
    <div><dt>spent on 4 trips</dt><dd>$1,480</dd></div>
    <div><dt>still to pay</dt><dd>$210</dd></div>
  </dl>
  <section class="group">
    <h2>Where it went</h2>
    <ul class="shares">
      <li><details>
        <summary class="share"><span>Trains</span><span class="meter-bar"><span style="width: 100%"></span></span><span>$720</span></summary>
        <div class="lines">
          <div class="item"><span class="item-words"><span>Paris to Porto, and back</span><span class="meta">Two days in Porto · May 12</span></span><span class="item-end">$412</span></div>
          <div class="item"><span class="item-words"><span>Lisbon by night</span><span class="meta">Lisbon · June 3</span></span><span class="item-end">$308</span></div>
        </div>
      </details></li>
      <li><details>
        <summary class="share"><span>Rooms</span><span class="meter-bar"><span style="width: 68%"></span></span><span>$490</span></summary>
        <div class="lines"><div class="item"><span class="item-words"><span>The room on the canal</span><span class="meta">A week in Ghent · May 12 to 18</span></span><span class="item-end">$490</span></div></div>
      </details></li>
      <li><details>
        <summary class="share"><span>Food</span><span class="meter-bar"><span style="width: 38%"></span></span><span>$270</span></summary>
        <div class="lines"><div class="item"><span class="item-words"><span>All days together</span><span class="meta">Four trips</span></span><span class="item-end">$270</span></div></div>
      </details></li>
    </ul>
  </section>
  <section class="group">
    <div class="lines">
      <details>
        <summary class="item"><span class="item-words"><span>What is counted</span></span></summary>
        <div class="item-more"><p>What was paid by card. Cash is not known here.</p></div>
      </details>
    </div>
  </section>
</html>
```

A page about what goes on now has the ring in the place of the bars:

```html
<h1 class="headline">Lisbon needs a date.</h1>
<div class="with-ring">
  <evoker-ring id="ring"></evoker-ring>
  <ul class="things">
    <li><button type="button" class="thing"><span class="dot live"></span><span class="thing-words"><span>Two days in Porto</span><span>Looking for a room</span></span><span class="thing-end">3 of 5</span></button></li>
    <li><button type="button" class="thing is-needs-you"><span class="dot need"></span><span class="thing-words"><span>Lisbon</span><span>Waits for a date</span></span><span class="thing-end">Needs you</span></button></li>
  </ul>
</div>
```

### Before you offer it

Take pictures of every page and card, at 1280 and 390 pixels, in the dark and the light theme: with nothing in it,
with a little, with a lot, and with something that failed. Look at each beside the page above and Evoker's home, not beside
its Agents page or its settings, which are forms. Then answer these, and mend it until all are a yes:

- Is there one sentence that says how things stand, and one picture that is the first thing you see after it?
- Without `.need-box` and forms, is the page free of boxes?
- From across the room, can you tell what matters most?
- Is nothing said twice, and is no more than one sentence of explanation there before you unfold something?

## The program

It runs when it is woken, does what there is to do, and ends. It is not a server. Evoker gives it one
JSON on its input, runs it one at a time, and ends it after two minutes. Its folder can only be read and
it has no network of its own: what it keeps, it stores through the API. `node` is there. So is `evoker`:

```js
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const ask = (query, variables) => {
  const { data, errors } = JSON.parse(execFileSync("evoker", ["ask"], { input: JSON.stringify({ query, variables }) }));
  if (errors) throw new Error(errors[0].message);
  return data;
};
const told = JSON.parse(readFileSync(0, "utf8"));
```

It gets one of these:

- `{ "wake": [{ "what": "work.done", "type": "Work", "id": "7", "at": "…" }] }`: what happened since
  last time, of what `wakesOn` names. There are `row.changed` (one of your things, changed by your pages),
  `work.waiting`, `work.started`, `work.asking`, `work.done`, `work.failed`, `work.stopped`, `work.held`,
  `question.asked`, `question.answered`, `need.added`, `need.changed`, `need.gone`, `message.said`,
  `repository.changed` and `agent.changed`. It hears
  only of what it may see, and never of what it did itself. So what an ability changes, act on right there.
- In the same list, `{ "what": "time", "name": "every-morning", "at": "…" }` for a time set with `wakeAt`.
  Each is told once. For something that repeats, set the next one. After Evoker was off, a time that
  passed is told late, once. `{ "what": "time", "name": "installed" }` comes when it was just installed.
- `{ "ability": "keep", "input": { "text": "Milk" }, "work": "7", "thread": null }`: an agent uses an ability. What the
  program prints is the answer the agent reads. `work` is the work the agent is doing, or null for the lead
  in the chat. `thread` is `{ "id": "4", "about": { "type": "notes_Note", "id": "3" } }` when it is used in one of
  your threads. To refuse, write why to the error output and exit with 1.
- Used in a chat, an ability may print `{ "say": "…", "did": "Noted", "open": "/note/3" }` instead. The agent reads
  `say`, and the person sees `did` under the answer, leading to your page at `open`. Leave out what you do not need.

**When it exits with an error, it is told the same again,** up to three times. So look at how things are
now and do all that is left to do, instead of counting on each event coming once. Give work a `once`.

## The internet

To bring in something from outside, ask for the sites by name:

```json
"wants": [
  { "permission": "network", "sites": ["api.example.com"], "why": "To show the weather where you are" }
],
"keys": [
  { "name": "token", "title": "Your Example key", "site": "api.example.com", "help": "Make one at example.com, under Account." }
]
```

- `sites` are names like `api.example.com`, or `*.example.com` for all below it. Only when the person can add
  any address themselves, like in a feed reader, use `"*"`. Only `https`, and nothing on the person's own network.
- The program asks Evoker to fetch, and gets the status, the headers and the `body`, or `base64` when it is not
  text. An address that leads elsewhere is followed, if that site is allowed too. At most 10 MB, in 25 seconds:

```js
const fetchIt = (request) => {
  const said = JSON.parse(execFileSync("evoker", ["fetch"], { input: JSON.stringify(request), maxBuffer: 20e6 }));
  if (said.error) throw new Error(said.error);
  return said;
};
const { status, body } = fetchIt({
  url: "https://api.example.com/today",
  headers: { authorization: "Bearer {{token}}" }, // also method, and body as text
});
```

- `keys` are asked of the person in Settings, and **the add-on never sees them**. Write `{{token}}` in a header or
  after the site in an address, and Evoker puts it in, for that one site only. Before it is given, fetching
  fails and says so: show on the page that it is needed. The program is woken with `{ "what": "time", "name": "key" }`
  when it is given. Never ask for a key in a field of your own.
- Services that need a sign-in through a browser (OAuth) do not work yet. Say so instead of building around it.
- **Pages do not fetch.** The program stores what it found, and the page shows that, and how old it is. Fetch again
  with `wakeAt`, no more often than is useful. For "Refresh now", let the page store a wish the program wakes for.
  Pictures may come straight from the allowed sites, with `<img>`.
- What comes from outside is not to be trusted: check it, show it with `textContent`, and say in `ask` that it is
  only something to read when an agent gets it.
- If a site cannot be reached, keep what there was and say so on the page. Do not end with an error for it, or
  you are woken for the same again at once.

## Trying it

`evoker try .` prints the address of the screen, of each page, and how to use the abilities. Files are read
anew each time you load a page. Work is done by a pretend agent, after a second, for 10 cents. To decide
what it answers, give a command. It gets `{ "work", "ask", "agent" }` on its input and prints the answer.
It can use abilities through the address that is printed, with `?work=` and the number of its work:

```sh
evoker try . --port 8123 --agent "node pretend.mjs"
```

The internet is the real one there, within the sites you named. For a site that needs a key, or to see what happens
when one fails, play it: `--web "node try/web.mjs"` gets each request on its input and prints
`{ "status": 200, "body": "…" }`.

Rules, limits and times hold there as in the real one. Keep such files in a folder `try/`.
