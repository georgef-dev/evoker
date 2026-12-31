// The made-up things behind the examples in the reference. The answers there are worked out from these.
const day = (d, time) => `2027-01-${d}T${time}:00Z`;

export const world = {
  Work: {
    14: { title: "Add walking times", ask: "Show how long each walk takes.", state: "WORKING", may: "CHANGE", by: "person:1", agent: 3, repository: 2, limitCents: 2500, spentCents: 41, createdAt: day(12, "09:20"), startedAt: day(12, "09:20") },
    12: { title: "Which ferns grow in the shade?", ask: "Which ferns grow in the shade? Two sentences.", state: "ASKING", may: "READ", by: "add-on:notes", agent: 3, limitCents: 2500, spentCents: 6, createdAt: day(11, "17:02"), startedAt: day(11, "17:02"), questions: [5] },
    7: { title: "Show rain on the trail map", ask: "Colour each path by how wet it is.", state: "DONE", may: "CHANGE", by: "person:1", agent: 3, repository: 2, limitCents: 2500, spentCents: 133, answer: "Wet paths are now blue.", createdAt: day(10, "08:00"), startedAt: day(10, "08:01"), endedAt: day(10, "08:19"), proof: [9], artifacts: [4] },
  },
  Repository: { 2: { owner: "core", name: "trail-map", about: "Walks near home", createdAt: day("09", "19:30"), sends: "HERE", work: [14, 7] }, 1: { owner: "core", name: "recipe-box", about: "Recipes that fit on one page", createdAt: day("04", "11:15"), sends: "HERE", work: [] } },
  Message: { 31: { by: "person:1", text: "Can the map show where it is wet?", files: [6], createdAt: day(10, "07:58") }, 30: { by: "lead", text: "The trail map is ready.", files: [], createdAt: day("09", "20:10") } },
  File: { 6: { message: 31, name: "path.jpg", bytes: 184320, createdAt: day(10, "07:58") }, 5: { message: 31, name: "walks.csv", bytes: 2210, createdAt: day("09", "19:28") } },
  Agent: { 3: { name: "Ada", runtime: "claude", model: "a-model", atOnce: 2, leads: false, retired: false, spentWeekCents: 180 }, 1: { name: "Lead", runtime: "claude", model: "a-larger-model", atOnce: 1, leads: true, retired: false, spentWeekCents: 95 } },
  Question: { 5: { work: 12, by: "Ada", text: "Is the bed dry or damp?", choices: ["Dry", "Damp"], needsYes: false, createdAt: day(11, "17:04") } },
  Proof: { 9: { work: 7, claim: "Wet paths are blue", how: "TESTS", held: true, evidence: "12 tests ran, and all passed.", createdAt: day(10, "08:18") } },
  FormalModel: { 2: { name: "Booking", rule: "One place is never given to two walkers", repository: 2, work: 7, inPlace: true, state: "HOLDS", states: 48210, seconds: 6, checkedAt: day(10, "08:17") } },
  Thread: { 4: { title: "Ferns", page: "/add-on/notes/note/3", knows: "The note is about ferns for the shade.", answering: false, messages: [], work: [12], questions: [], createdAt: day(11, "17:00") } },
  Artifact: { 4: { work: 7, name: "map.png", bytes: 96110, createdAt: day(10, "08:18") } },
};

/** What the examples of reading ask for: about one, and about each of many. */
export const asks = {
  Work: ["title state spentCents\n    answer\n    repository { name }\n    proof(first: 5) {\n      nodes { claim how held }\n    }", "id title state"],
  Repository: ["name about sends\n    work(first: 5) {\n      nodes { title state }\n    }", "id name about"],
  Message: ["by text createdAt\n    files { nodes { id name } }", "id by text"],
  File: ["name bytes\n    message { text }", "id name bytes"],
  Agent: ["name runtime model atOnce", "id name leads"],
  Question: ["text choices needsYes answer\n    work { title }", "id text answer"],
  Proof: ["claim how held evidence\n    work { title }", "id claim held"],
  FormalModel: ["name rule state states\n    repository { name }", "id rule state"],
  Thread: ["title page answering\n    messages(first: 20) {\n      nodes { by text }\n    }", "id title answering"],
  Artifact: ["name bytes createdAt\n    work { title }", "id name"],
};

/** What the reads give that are not of things. */
export const others = { checksLater: false, limits: [{ type: "notes_Note", id: "3", limitCents: 5000, spentCents: 1240 }], going: [{ id: "going-1", title: "Bird calls", state: "WORKING" }, { id: "work-15", title: "Which ferns grow in the shade?", state: "WAITING" }], needs: [{ id: "question-5", title: "Which ferns grow in the shade?" }, { id: "need-2", title: "The bill of May" }], owners: [{ name: "ann", own: true }, { name: "a-company", own: false }], threadAbout: { id: "4", title: "Ferns" } };

/** What the examples of changing give: the work as it then is, or a plain value. */
export const results = {
  startWork: { id: "15", state: "WAITING", limitCents: 2500 }, stopWork: { state: "STOPPED" }, release: { state: "DONE" }, sendBack: { state: "WAITING" }, openThread: { id: "4" }, closeThread: true, tellWork: { state: "WORKING" },
  newRepository: "3", putOnGithub: true, say: "32", setRule: true, setChecksLater: true, wakeAt: true, notify: true, setNeeds: true, setGoing: true,
};
