// New repositories on GitHub. Evoker makes them, private and connected. One is made only under the owner the
// person chose, and never twice: before Evoker is asked, that is written down, and whoever finds it unfinished
// looks first whether it is there, and then asks again with the same name, which Evoker does not make twice.
import { all, ask, put } from "./store.mjs";

export const unfinished = (place) => ["wanted", "again", "making"].includes(place.state);

const plain = (url) => String(url ?? "").toLowerCase().replace(/^https?:\/\//, "").replace(/(\.git)?\/*$/, "");
const repositories = () => all("repositories", "id name url");
const at = (list, url) => list.find((r) => r.url && plain(r.url) === plain(url));

const failed = (place, problem) => put("Place", place, { state: "failed", problem });

// What Evoker says when it is sure that nothing was made, in words that help. Null when that is not sure.
const clear = (message, { owner, name }) => {
  if (/already has a repository called/.test(message)) return `${owner} already has a repository called ${name} on GitHub. Choose another name.`;
  if (/does not let you/.test(message)) return `GitHub does not let you make a repository under ${owner}. Choose another owner, or ask somebody who runs ${owner} to allow it.`;
  if (/is no name of/.test(message)) return `${owner} is no name of an account or organisation on GitHub. Choose another owner.`;
  if (/sign in to GitHub/.test(message)) return "GitHub is not connected to Evoker. Sign in to GitHub in Evoker's Settings, then try again.";
  return null;
};

// Gives the project its repository. The person may have changed the project meanwhile, so take it as it is now.
const attach = (project, repository) => {
  put("Place", project.place, { state: "made", url: repository.url, problem: null });
  const { it } = ask("query($id: ID!) { it: projects_project(id: $id) { id name about atOnce paused removed unreviewed showFirst reviewer { id } lead { id } repository { id name } place { id } } }", { id: project.id });
  if (!it || it.repository || it.place?.id !== project.place.id) return;
  put("Project", it, { repository });
  project.repository = { id: repository.id, name: repository.name };
};

export const makeRepository = (project) => {
  const { place } = project;
  const { owner, name } = place;
  const url = `https://github.com/${owner}/${name}`;
  // An earlier try may have made it, though we never heard so.
  const again = Boolean(place.state !== "wanted" && place.triedAt);
  const there = repositories();
  const found = again && at(there, url);
  if (found) return attach(project, found);
  if (at(there, url)) return void failed(place, clear("already has a repository called", place));
  put("Place", place, { state: "making", triedAt: place.triedAt ?? new Date().toISOString(), problem: null });
  try {
    const { id } = ask("mutation($name: String!, $about: String!, $owner: String!) { id: newRepository(name: $name, about: $about, owner: $owner) }", { name, about: place.about, owner });
    attach(project, ask("query($id: ID!) { it: repository(id: $id) { id name url } }", { id }).it);
  } catch (error) {
    // Evoker did not have it just before, so if it is there now, this try made it.
    const made = at(repositories(), url);
    if (made) return attach(project, made);
    const problem = clear(error.message, place);
    // Not being signed in now says nothing about what an earlier try did.
    if (again && /already has a repository called/.test(error.message)) return void failed(place, `${problem} The one there may be from the try before.`);
    if (problem && !(again && /sign in to GitHub/.test(error.message))) return void failed(place, problem);
    put("Place", place, { state: "unsure", problem: `${problem ?? `There was no clear answer: ${error.message}.`} The repository may have been made or not. Trying again uses the same name, so you do not get two.` });
  }
};

// What earlier versions said that helps nobody any more. Version 0.2.0 made them with a key of its own.
export const forgetKey = (place) => {
  if (place.state === "failed" && /under Projects|(your|the) key\b/.test(place.problem ?? "")) failed(place, "An earlier version of Projects could not make it. Try again: it is now made by Evoker.");
  // Before 0.5.1 one name could be there only once, whoever owned it.
  if (place.state === "failed" && /^Evoker already has a repository called/.test(place.problem ?? "")) failed(place, "Evoker has one with that name, which was in the way. It no longer is.");
};

// A repository that was made, but that the project does not have. That happens when the project was saved from
// a page that did not know of it yet. An earlier version of Projects also made some that Evoker never got.
export const connect = (project) => {
  const { place } = project;
  const found = at(repositories(), place.url);
  if (found) attach(project, found);
  else if (place.state === "made") failed(place, `${place.owner}/${place.name} is on GitHub, but Evoker is not connected to it. Choose another name to have a new one made that is connected. The one on GitHub stays as it is.`);
};
