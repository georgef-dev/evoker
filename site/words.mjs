// What the API page says about each thing in the schema. build.mjs stops when something in the schema is
// not described here, or something here is no longer in the schema.

export const types = {
  Work: ["Something being done: what was asked, how it stands, what it may cost and did cost. Work can have parts.", "work.read"],
  Repository: ["Something lasting that agents build or change: an app, a script, an add-on.", "repositories.read"],
  Owner: ["Under whom a repository can be made on GitHub: the person’s own account, or an organisation.", "repositories.make"],
  Thread: ["A chat about one of your things. Evoker shows it beside the page of that thing, and a lead answers the person there.", "threads or chat.read"],
  Message: ["Something said in the chat, by a person, the lead, an add-on or Evoker itself.", "chat.read, or threads for those in your own threads"],
  File: ["A file or picture somebody gave with a message.", "chat.read, or threads for those in your own threads"],
  Agent: ["Somebody with a name who uses a model.", "agents.read"],
  Question: ["Something that waits for a person.", "work.read"],
  Limit: ["What all work on one of your things may cost together, and what is spent of it.", "rules.set"],
  Need: ["Something on Evoker’s list of what waits for the person: a question, a change that waits for a yes, a repository that cannot be reached, a disk that is almost full, or what an add-on put there.", "work.read"],
  Approval: ["What there is to know about a change that waits for the person’s yes, in words to show beside the button.", "work.read"],
  Going: ["Something that goes on, as Evoker’s home shows it: a thing an add-on put there, or work that belongs to none.", "work.read"],
  GoingInput: ["One thing that goes on in your add-on, as setGoing takes it.", null],
  NeedInput: ["One thing that waits in your add-on, as setNeeds takes it.", null],
  Proof: ["What is claimed about work, how it was checked, and whether it held. “Not checked” is a result too.", "work.read"],
  FormalModel: ["A small description of a rule, which Evoker checked in every order in which things can happen. See the guide for agents, docs/models.md.", "repositories.read"],
  Artifact: ["A file that a piece of work hands back, such as a report or a screenshot.", "work.read"],
  Event: ["Something that happened.", null],
  StartWork: ["What startWork takes.", null],
  OpenThread: ["What openThread takes.", null],
  SaidBefore: ["Something that was said before there was a thread.", null],
  ThingInput: ["Points to one thing of any type, such as { type: \"notes_Note\", id: 3 }.", null],
  WorkState: ["How work stands.", null],
  Standing: ["How something on the home stands.", null],
  May: ["What work may do.", null],
  Check: ["How a claim was checked.", null],
  ModelState: ["How a formal model stands.", null],
};

export const fields = {
  Work: {
    id: "", title: "A few plain words.", ask: "All that was asked, as the agent reads it.", state: "How it stands.",
    may: "Whether it may change its repository.", by: "Who started it, such as person:1, lead or add-on:notes.",
    agent: "Who does it.", repository: "What it is done in.", about: "The thing it was started for, of any type.",
    partOf: "The work it is a part of.", parts: "Its own parts.", limitCents: "The most it may cost, with its parts. Null when the person set no limit.",
    spentCents: "What it cost so far.", answer: "What the agent said at the end, in Markdown.",
    proof: "What was checked about it.", artifacts: "The files it handed back.", questions: "What it asked a person.",
    createdAt: "", startedAt: "", endedAt: "", link: "Its pull request, if it has one.",
    reviews: "The work this one reviews, if it is a review.", continues: "Earlier work this carries on, done by the same agent.",
    thread: "The thread it belongs to.", says: "Whether its answer is said in that thread.",
    approval: "What there is to know before the person says yes. Empty when it does not wait for that.",
    waitsFor: "While HELD: REVIEW, or RELEASE by the add-on whose rule holds it.",
    pausedUntil: "Set while it, or what it waits for, such as its review, waits only because the account of an agent is over a limit, in seconds since 1970. It goes on by itself then.",
  },
  Repository: {
    id: "", owner: "Whose it is on GitHub. For one that is only in Evoker, the place Evoker keeps it: core, or addons.", name: "Its name. Another owner can have one with the same name.", about: "One line.", createdAt: "",
    url: "Where else it is, such as GitHub.", sends: "How changes go there: as a pull request (PULL_REQUEST), right away (PUSH), or not at all (HERE).",
    problem: "Why it could not be reached, last time.", work: "All work in it.",
  },
  Owner: { name: "Its name on GitHub. Give this as “owner” to newRepository.", own: "Whether it is the person’s own account." },
  Message: { id: "", by: "Who said it.", text: "In Markdown.", files: "What was given with it.", createdAt: "", thread: "The thread it is in. Empty for the main chat.", fromChat: "Whether it was said in the main chat, and passed on.", did: "What came of it, as a list of { text, open }, where open is a page." },
  Thread: {
    id: "", title: "What it is called.", about: "The thing it is about.", page: "Where the person sees it.", agent: "Who answers. Empty for whoever leads the main chat.",
    knows: "What whoever answers is told, by you.", answering: "Whether the person said something that has no answer yet.", messages: "What was said in it.", work: "The work that belongs to it.",
    questions: "What the person is asked in it.", createdAt: "",
  },
  File: { id: "", message: "The message it came with.", name: "", bytes: "", createdAt: "" },
  Agent: {
    id: "", name: "", runtime: "The program that runs it: claude, codex or pi.", connector: "What offers its model.",
    model: "", effort: "How hard it thinks, if that was chosen.", atOnce: "How many things it may do at a time.",
    leads: "Whether it answers in the chat.", retired: "Whether it was removed. Old work still names it.",
    pausedUntil: "Set while its account is over a limit, in seconds since 1970.", spentWeekCents: "What it cost in the last seven days.",
  },
  Question: {
    id: "", work: "The work that asks.", by: "Who asks.", text: "", choices: "Answers to pick from.",
    needsYes: "Whether something happens on a yes, such as installing. Only a person can give it, on Evoker’s own screens.",
    limitCents: "The limit that was reached, while it asks whether more may be spent: that of its work, of what that is a part of, or of what pays for it. Null for every other question.", spentCents: "What is spent of that limit.",
    answer: "Empty while it waits.", createdAt: "", answeredAt: "When the person did.", thread: "The thread it is asked in.",
  },
  Limit: { type: "The type of the thing.", id: "The thing.", limitCents: "What all work on it may cost. Null is no limit.", spentCents: "What it cost so far, with what is being worked on." },
  Need: {
    id: "For evoker.openNeeds. It holds as long as the thing waits.", title: "What it is about.", text: "What the person should know. In Markdown, when it is a question or what an agent said.", since: "Since when it waits.",
    question: "Set when it is a question.", work: "Set when it is a change that waits for a yes.", repository: "Set when it is a repository.",
    addOn: "The add-on that put it there.", page: "Where it can be settled.", does: "The words on the button that leads there.",
  },
  Approval: {
    changes: "How much is different.", checked: "What was checked, and by whom.", unchecked: "Whether no check passed, or one did not hold.", goes: "Where it goes on a yes.",
  },
  Going: {
    id: "It holds as long as the thing goes on.", title: "What it is called.", text: "What is done now, or comes next.", state: "Found from the work itself.",
    done: "So many things are done. Empty when nobody can tell.", of: "Of so many.", atWork: "How many agents work on it now.", spentCents: "What all work for it cost.",
    pausedUntil: "When agents go on whose account is at its limit, in seconds since 1970, if that is all it waits for.", since: "Since when it goes on.",
    page: "Where it is, as Evoker’s address after the #.", addOn: "The add-on that put it there.", work: "Set when it is work that belongs to nothing else here.",
  },
  GoingInput: {
    key: "Your name for it. The same key stays the same circle.", title: "What it is called, in at most 80 letters.", text: "What is done now, or comes next, in at most 120.",
    page: "The path of the page of yours about it.", done: "So many things are done.", of: "Of so many. Leave both out when nobody can tell.",
    about: "Your things that the work for it is about. Evoker finds in that work who works on it, what it cost and whether it asks something.", needs: "Whether it waits for the person for another reason.",
  },
  NeedInput: {
    key: "Your name for it. The same key stays the same line.", title: "What it is about, in at most 80 letters.", text: "What the person should know, in at most 600.",
    page: "The path of the page of yours where they can settle it.", does: "The words on the button that leads there.", tell: "Whether a new one is told to their devices.",
  },
  Proof: { id: "", work: "", claim: "What is said to be so.", how: "How it was checked.", held: "Whether it held. Empty when it was not checked.", evidence: "What was run or read, and what came out.", createdAt: "" },
  FormalModel: {
    id: "", name: "The file it is in, without its ending: Door is tla/Door.tla.", rule: "What must never break, in words.", repository: "Where it is. Empty for Evoker’s own.",
    work: "The work that made it.", inPlace: "Whether it is on the main line, or still being made.", state: "How it stands.", states: "How many different situations were looked at.",
    seconds: "How long that took.", found: "How the rule breaks, step by step, or why it could not be checked.", checkedAt: "When that came out.",
  },
  Artifact: { id: "", work: "", name: "", bytes: "", createdAt: "" },
  Event: { id: "Goes up with each event.", at: "", by: "Who did it.", what: "What happened, such as work.done.", type: "The type of the thing it happened to.", thing: "The id of that thing." },
  StartWork: {
    title: "A few plain words for the person’s list.", once: "A name for it. The same name again starts nothing, and gives the same work.",
    agent: "Who does it. Leave it out for whoever is free.", ask: "All the agent needs to know. It sees nothing else.",
    continues: "Earlier work of yours that this carries on. The same agent does it, and remembers, unless so much time went by that beginning anew is better.", may: "READ, or CHANGE, which needs a repository.", limitCents: "The most it may cost. The person’s own limit always holds.",
    repository: "What it is done in.", about: "One of your things, so that you find the work again and rules apply to it.", paidBy: "One of your things that has a limit, from setLimit. This work draws from it, with all else that names it.",
    thread: "The thread of yours it belongs to. The person sees it there, and can have it told something or stopped.", says: "Whether what it answers is said in that thread, as its lead.",
  },
  OpenThread: {
    about: "The thing of yours it is about. A thing has one thread, so doing this again changes that one.", title: "What it is called.", page: "The path of your page about it.", agent: "Who answers. Leave it out for whoever leads the main chat.",
    knows: "All that whoever answers must know: how it stands, and which of your abilities to use for what. Give it again when it changes.", fromChat: "Whether it begins with what the person just said in the main chat. For an ability the lead uses there.",
    before: "What was said about it before. Only a new thread takes it.",
  },
  SaidBefore: { mine: "Whether the person said it. Otherwise it is the lead’s.", text: "", at: "When." },
  ThingInput: { type: "The name of its type.", id: "" },
};

export const values = {
  Standing: { NEEDS_YOU: "It waits for the person, also when other work for it goes on.", WORKING: "Agents work on it.", WAITING: "Nobody works on it now." },
  WorkState: {
    WAITING: "Waits for an agent.", WORKING: "An agent is on it.", ASKING: "Waits for a person’s answer.",
    HELD: "Done, but its change is not in yet: it is reviewed, or waits to be released.",
    DONE: "Done, and its change is in.", FAILED: "Could not be done. The answer says why.", STOPPED: "Somebody stopped it.",
  },
  May: { READ: "Look, and answer.", CHANGE: "Change a repository." },
  ModelState: { WAITING: "It is checked soon.", CHECKING: "It is being checked.", HOLDS: "No order breaks the rule. With its protection left out it does break.", FAILS: "The rule breaks, or the model cannot show that it holds.", UNABLE: "It could not be checked here. found says why." },
  Check: { TESTS: "Tests or a try, by the agent.", REVIEW: "Another agent read the change.", MODEL: "A formal model, which Evoker checked itself.", NONE: "Not checked." },
};

export const reads = {
  work: "allWork", repository: "repositories", message: "messages", thread: "threads", file: "files",
  agent: "agents", question: "questions", proof: "allProof", artifact: "artifacts", formalModel: "formalModels",
};

/** Reads that are not of a thing by its id, nor of a page. */
export const others = {
  going: ["Going", "Gives all that goes on, what began first at the beginning.", "It is the ring on Evoker’s home."],
  needs: ["Need", "Gives everything that waits for the person, the newest first, at most 200.", "It is the list behind the mark at the top of every page."],
  usualLimitCents: ["Int", "Gives what the person lets one piece of work cost, as they set it in Settings.", "Nothing is no limit. Begin what you limit yourself without one then."],
  limits: ["Limit", "Gives what your things may cost, and what is spent of each.", "They are those you gave a limit with setLimit."],
  checksLater: ["Boolean", "Says whether the person has put formal checks off.", "Then agents build without them, and what is in place is checked when they are on again."],
  threadAbout: ["Thread", "Finds the thread about one of your things.", "Empty when it has none, or it was closed."],
  owners: ["Owner", "Lists under whom a repository can be made on GitHub: the person’s own account first, then their organisations.", "Empty when the person did not sign in to GitHub, which they do in Evoker’s Settings. An organisation can be missing when their sign-in may not list it."],
};

/** What each change does, what it needs, and an example that is right for the schema. */
export const changes = {
  startWork: ["Starts work. An agent takes it as soon as one is free.", "work.start",
    `mutation {
  startWork(input: {
    title: "Find an answer"
    ask: "Which ferns grow in the shade? Two sentences."
    may: READ
    once: "note-3"
  }) { id state limitCents }
}`],
  stopWork: ["Stops work.", "work.steer, or nothing for work you started", `mutation { stopWork(id: 7) { state } }`],
  newRepository: ["Makes an empty repository for agents to build in: only in Evoker or, with an owner, on GitHub too. There it is private, and what agents finish goes to it by itself.", "work.start with CHANGE, and repositories.make to give an owner", `mutation {
  newRepository(
    name: "trail-map"
    about: "Walks near home"
    owner: "a-company"   # leave it out to keep it in Evoker
  )
}`],
  putOnGithub: ["Asks the person to put a repository that is only in Evoker on their GitHub too: private, and what agents finish goes to it by itself. Asking again replaces the question.", "repositories.make and repositories.read", `mutation {
  putOnGithub(
    repository: 2
    owner: "a-company"   # one of owners
    name: "trail-map"
  )
}`],
  setRule: ["Sets how all work about one of your things is managed. Say the whole rule each time.", "rules.set",
    `mutation {
  setRule(
    about: { type: "notes_Note", id: 3 }
    limitCents: 5000   # what all of it may cost
    atOnce: 2          # how many agents at a time
    needs: [TESTS]     # proof a change needs before it goes in
    reviewers: [3]     # agents that must let it pass
    lookAt: "Compare each screen with artifact 12"
    hold: true         # it then waits for release or sendBack
  )
}`],
  setLimit: ["Says what all work on one of your things may cost together. When that is reached, the person is asked once for all of it. From a page or a card it is what the person chose, and a program cannot change that.", "rules.set", `mutation {
  setLimit(of: { type: "notes_Note", id: 3 }, limitCents: 5000)
}`],
  setChecksLater: ["Puts formal checks off for everything, or back on. It is the same switch as in Evoker’s Settings, so call it only when the person presses yours. A program cannot.", "checks.set", `mutation { setChecksLater(later: true) }`],
  release: ["Lets a change in that your rule held.", "work.steer, or nothing for work you started", `mutation { release(id: 7) { state } }`],
  sendBack: ["Sends held work back to its agent, with what to do.", "work.steer, or nothing for work you started", `mutation { sendBack(id: 7, why: "The title is gone") { state } }`],
  wakeAt: ["Wakes your program at a time. Set the next one for something that repeats, or leave the time out to forget it.", "nothing", `mutation { wakeAt(name: "every-morning", at: "2027-01-31T08:00:00Z") }`],
  say: ["Says something in the chat, in your add-on’s name.", "chat.speak", `mutation { say(text: "The fern wants water.") }`],
  openThread: ["Opens a chat about one of your things, or changes what whoever answers there knows.", "threads", `mutation {
  openThread(input: {
    about: { type: "notes_Note", id: 3 }
    title: "Ferns"
    page: "/note/3"
    knows: "The note is about ferns for the shade."
  }) { id }
}`],
  closeThread: ["Closes a thread. What was said in it is kept, and opening it again brings it back.", "threads", `mutation { closeThread(id: 4) }`],
  tellWork: ["Tells the agent of work something more. It hears it between two steps, or when it goes on, and keeps what it has done.", "work.steer, or nothing for work you started", `mutation { tellWork(id: 14, text: "In minutes, not in hours") { state } }`],
  setNeeds: ["Says all that waits for the person in your add-on, in place of what you said before. An empty list clears it. Gives whether that changed anything.", "notify", `mutation {
  setNeeds(needs: [{ key: "bill-3", title: "The bill of May", text: "It is due on Friday.", page: "/bill/3", does: "Pay it" }])
}`],
  setGoing: ["Says all that goes on in your add-on, in place of what you said before, for the ring on Evoker’s home. An empty list clears it. Gives whether that changed anything.", "notify", `mutation {
  setGoing(going: [{ key: "3", title: "Bird calls", text: "Recordings by day", page: "/note/3", done: 2, of: 5, about: [{ type: "notes_Note", id: 3 }] }])
}`],
  notify: ["Tells the devices the person chose, while Evoker is not open in front of them. Gives false when none takes it.", "notify", `mutation { notify(title: "Rain at five", text: "Take a coat", open: "/today") }`],
};

export const permissions = {
  "chat.read": "Read the chat", "chat.speak": "Say things in the chat", threads: "Have chats beside its pages, where its lead answers", "work.read": "See all work. What you started you always see",
  "work.start": "Start work that may READ, or also CHANGE", "work.steer": "Stop work you did not start",
  "repositories.read": "See the repositories", "repositories.make": "Make new private repositories on the person’s GitHub, under the owner they chose",
  "agents.read": "See the agents, and choose who does your work",
  "rules.set": "Set rules for work about your things", "checks.set": "Show the switch that puts formal checks off for everything, on a page or card", notify: "Put what waits for the person on Evoker’s list, and send notifications", network: "Reach the sites you name, from your program",
  replace: "Stand in for one of Evoker’s own screens", "<add-on>.read": "Read what another add-on stores",
};

export const events = {
  "message.said": "Somebody said something in the chat, or in a thread.", "thread.changed": "A thread was opened, changed or closed.", "work.told": "Its agent is told something more.", "work.waiting": "Work was made, or waits again.", "work.started": "An agent began.",
  "work.asking": "It asks the person something.", "work.held": "Its change waits to go in.", "work.done": "It is done.", "work.failed": "It could not be done.",
  "work.stopped": "Somebody stopped it.", "question.asked": "Something waits for the person.", "question.answered": "The person answered.",
  "need.added": "An add-on put something on the list of what waits.", "need.changed": "What it says there is different.", "need.gone": "It waits no more.", "going.changed": "An add-on changed what goes on on the home.",
  "repository.changed": "Something new went in.", "model.checked": "A formal model was found, or its check began or ended.", "checks.changed": "The person put formal checks off, or back on. The thing is 0.", "agent.changed": "An agent was added or changed.", "row.changed": "One of your own things changed.", "limit.changed": "The person chose what work on one of your things may cost.",
};

/** What the changes take. */
export const args = {
  startWork: { input: "What to do, and how." },
  stopWork: { id: "The work." },
  newRepository: { name: "Its name. In Evoker it has small letters, digits and hyphens, and is not taken there yet. On GitHub only the owner must not have it yet.", about: "One line about it.", owner: "Under whom it is made on GitHub: one of owners, or a name the person typed. Ask them first." },
  putOnGithub: { repository: "One without a url.", owner: "Under whom, on GitHub: one of owners, or a name the person typed.", name: "Its name there." },
  setRule: {
    about: "The thing of yours that the work is about.", limitCents: "What all work about it may cost.",
    atOnce: "How many agents may do it at a time. The rest waits.", reviewers: "Agents that look at each change. All must let it pass.", lookAt: "What they are told to look at too.",
    needs: "Proof a change needs before it goes in: TESTS or MODEL.", hold: "Whether a change then waits for release or sendBack.",
  },
  setLimit: { of: "The thing. Work draws from its limit when it names it in paidBy.", limitCents: "What all of it may cost. Leave it out for no limit.", beforeCents: "What was spent earlier, that no work with paidBy tells of.", anew: "Whether to count from 0 again, for something that comes back." },
  setChecksLater: { later: "True puts them off, false has them made while agents build." },
  release: { id: "The held work." },
  sendBack: { id: "The held work.", why: "What to do. The agent reads it." },
  wakeAt: { name: "Your name for it. The program gets it back.", at: "When. Leave it out to forget it." },
  say: { text: "In Markdown.", files: "Only in place of the chat: files the person chose.", thread: "Only on Evoker’s own screens: the thread the person speaks in." },
  openThread: { input: "What it is about, and who answers." },
  closeThread: { id: "One of yours." },
  tellWork: { id: "Work that is not done.", text: "What to take in. It goes before what was asked, where the two differ." },
  setNeeds: { needs: "All of it, at most 50." },
  setGoing: { going: "All of it, at most 50." },
  notify: { title: "The first line.", text: "More, if there is more.", open: "The path of one of your pages." },
};

/** What comes back from the changes that do not give the work. */
export const gives = {
  newRepository: ["Repository", "The id of the new repository."], say: ["Message", "The id of the message."],
  putOnGithub: [null, "Always true: the person was asked. The repository has a url once they said yes."], setRule: [null, "Always true."], setLimit: [null, "Always true."], setChecksLater: [null, "Always true."], wakeAt: [null, "Always true."], closeThread: [null, "Always true."], notify: [null, "Whether a device takes it."],
};

export const scalars = {
  ID: "Text, such as \"12\". Numbers are taken too.", String: "Text.", Int: "A whole number. Money is a whole number of cents, in fields that end in Cents.",
  Float: "A number.", Boolean: "true or false.", JSON: "Any value, as JSON has it.", Time: "A moment, such as \"2027-01-31T08:00:00Z\".",
};
