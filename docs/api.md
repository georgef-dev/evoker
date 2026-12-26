# The API

Status: agreed as a draft on 2026-12-24. It may change freely until version 1.

The one door to Evoker's core ([what the core is](core.md)). The core's own screens, add-ons and
outside programs all use it. It is GraphQL, at `/graphql`, and there is no second API. Only the
contents of files go beside it: the API gives a private address to upload to or download from.

## The things in it

| Thing | What it is |
| --- | --- |
| **Message** | Something said in the chat, by a person, the lead or a program |
| **Thread** | A chat about one thing of an add-on, beside the page of that thing |
| **Work** | Something being done: what was asked, its state, its limit, its cost. Work can have parts |
| **Repository** | Something lasting that agents build or change: an app, a script, an add-on |
| **Artifact** | Something a piece of work hands back: a report, a screenshot, a file |
| **Proof** | What is claimed about work, how it was checked, and the result. "Not checked" is a result |
| **Question** | Something that waits for a person |
| **Agent** | One you set up: its connector and model, effort, how many at once, and whether it is free |
| **Rule** | How work must be managed |

What add-ons store joins these as types of their own.

## The core's types

```graphql
scalar Time
scalar JSON

enum WorkState { WAITING WORKING ASKING HELD DONE FAILED STOPPED }
enum May { READ CHANGE }
enum Check { TESTS REVIEW MODEL NONE }
enum Step { START MERGE DONE }

type Work {
  id: ID!
  ask: String!
  state: WorkState!
  may: May!
  by: Caller!
  agent: Agent
  repository: Repository
  about: Thing
  partOf: Work
  parts(first: Int, after: String): WorkPage!
  limitCents: Int!
  spentCents: Int!
  proof: [Proof!]!
  artifacts: [Artifact!]!
  answer: String
  startedAt: Time
  endedAt: Time
}

type Proof {
  claim: String!
  how: Check!
  held: Boolean
  evidence: String
}

type Mutation {
  say(text: String!): ID!
  startWork(input: StartWork!): Work!
  stopWork(id: ID!): Work!
  tellWork(id: ID!, text: String!): Work!
  openThread(input: OpenThread!): Thread!
  closeThread(id: ID!): Boolean!
  newRepository(name: String!, about: String!): ID!
  setRule(about: ThingInput!, limitCents: Int, atOnce: Int): Boolean!
  wakeAt(name: String!, at: Time): Boolean!
}

type Subscription {
  events(after: ID): Event!
}
```

- Every list comes in pages.
- `startWork` can carry a name in `once`. The same name again starts nothing twice.
- An error says in plain words what went wrong, and names the permission that was missing.
- The full schema is made from the code. A check fails when the kept copy differs from it.

One query can ask for exactly what a card shows:

```graphql
{
  repositories(first: 5) {
    nodes {
      name
      work(first: 3) { nodes { ask state spentCents about { ... on ideas_Idea { title } } } }
    }
  }
}
```

## What add-ons bring to it

How one is made, with all it can use, is in [Making an add-on](add-ons.md), which agents read too. Where
the two differ, that page is right.

An add-on describes what it stores in its `evoker.json`:

```json
{
  "name": "ideas",
  "title": "Ideas",
  "version": "0.1.0",
  "api": 0,
  "stores": {
    "Idea": {
      "title": "String!",
      "text": "String!",
      "putAway": "Boolean!",
      "like": "[Idea!]!",
      "repository": "Repository"
    }
  },
  "cards": [
    { "name": "latest", "title": "Latest ideas", "page": "cards/latest.html", "size": [4, 3] }
  ],
  "pages": [{ "path": "/", "title": "Ideas", "page": "pages/ideas.html" }],
  "abilities": [
    { "name": "keep", "does": "Keeps an idea the person described", "input": { "text": "String!" } }
  ],
  "program": { "run": ["./ideas"], "wakesOn": ["ABILITY_CALLED", "WORK_DONE"] },
  "wants": [
    { "permission": "work.start", "may": "READ", "why": "To think an idea through" }
  ]
}
```

- The type becomes `ideas_Idea`, with reads and changes made for it: `ideas_idea`, `ideas_ideas`,
  `ideas_putIdea` and `ideas_removeIdea`. The add-on's name in front keeps two from colliding.
- A field may point to one of the core's types or to its own. That is how work, a repository and
  the idea behind them come back in one query.
- Another add-on can read these only with a permission you accepted, and can never change them.
- Installing, updating or switching off an add-on makes the schema again while Evoker runs.
- An update that changes what is stored in a way that could lose something asks first, and makes a
  backup.

**Cards and pages** are web pages in a frame of their own. They cannot see the rest of the screen or
your sign-in. A small helper gives them their key and the theme.

**The program** is for what happens when no screen is open, in any language. The core runs it in the
sandbox, wakes it for the events it names, and lets it sleep otherwise.

**Abilities** are offered to the lead as MCP tools. A call arrives as an event, and the program
answers it. The lead also has one tool that reads anything it may, with a query.

## Listening

`events` is one stream. Each event has a number, and a caller that was away asks for everything
after the last one it saw. It receives only events about what it may read.

## Permissions

An add-on may always use its own storage, its own cards and the theme. The rest it asks for, with a
reason you read when installing:

| Permission | Lets it |
| --- | --- |
| `chat.read` | Read your chat |
| `chat.speak` | Say things in the chat for you. What it says never counts as your yes |
| `threads` | Have chats beside its pages, about its own things, where a lead answers you |
| `work.read` | See all work, not only what it started |
| `work.start` | Start work, reading or changing, up to a limit you accept |
| `work.steer` | Stop work it did not start, or tell it something |
| `repositories.read` | See your repositories and their code |
| `agents.read` | See your agents and what they cost |
| `rules.set` | Set rules for how work is managed |
| `notify` | Send notifications to your devices, those that you chose for it |
| `network` | Reach the sites it names, through Evoker. Keys stay with Evoker and go only to their site |
| `replace` | Take the place of the screen it names, such as the chat |
| `<add-on>.read` | Read what another add-on stores |

- **Closed unless said otherwise.** Every type and every change names the permission it needs. One
  that names none cannot be reached, and a check fails.
- The permission is checked where a thing is loaded, so no path through a query goes around it. A
  field that leads to something not allowed is empty, and the answer says why.
- One query may ask for only so much: how deep, how many things, and for how long.
- An outside program gets a key with permissions from the same list. A new version that wants more
  asks again. Everything is recorded under the name of the add-on or program that did it.

## Rules

```graphql
setRule(
  about: ThingInput!     # all work about this thing, with its parts
  limitCents: Int        # what it may cost in all
  atOnce: Int            # how many agents may do it at a time
  reviewers: [ID!]       # agents that must let every change pass
  needs: [Check!]        # proof a change needs: TESTS or MODEL
  hold: Boolean          # a change waits until the add-on says `release`, or `sendBack`
): Boolean!
```

- The core enforces all of it, without relying on an agent to behave.
- No rule loosens what always holds, or what the person set.
- Work that has a rule for its changes, or whose repository is elsewhere too, is done on a line of its
  own. It goes into the newest version only when everything is so.
- Still to come: who builds, asking before a step, and a time after which the person is asked instead
  of the add-on.

## What is not in it

Only the core's own screens can do these, with you signed in. No key can:

- answer a question that needs your yes
- install, or accept permissions
- make or take back a key
- sign in, or change who may
- raise your spending limits
- delete something for good
- switch an add-on on or off

A program can ask for one of them. That makes a question, and it waits for you.
