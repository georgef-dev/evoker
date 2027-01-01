// The switch for formal checks on a project's page: it is Evoker's own, for everything. Usage: node try/switch.mjs
import { maker, throwaway, wait } from "./scenes.mjs";
const evoker = await throwaway(8341, 9541);
const { base, b, send } = evoker;
let failed = 0;
const check = (what, is) => { console.log(`${is ? "ok" : "FAIL"} ${what}`); if (!is) failed++; };
const later = async () => (await send("{ checksLater }")).checksLater;
try {
  const id = await maker(evoker).project("Theatre");
  const p = await b.open(`${base}/#/add-on/projects/project/${id}`, { width: 390, height: 900, apart: true });
  await p.says("Check rules");
  check("it is there before a rule is written down", await p.ask("!document.querySelector('.check-item')"));
  check("the line under the name says so", await p.ask("document.querySelector('.checks-line').textContent === 'Formal checks run while building'"));
  await p.ask("document.querySelector('[data-key=checks-switch] input[value=later]').click()");
  await wait(700);
  check("a press puts them off for all of Evoker", await later());
  check("the line under the name follows", await p.ask("document.querySelector('.checks-line').textContent === 'Formal checks are off for now'"));
  await fetch(`${base}/own`, { method: "POST", headers: { "content-type": "application/json", "x-evoker": "1" }, body: JSON.stringify({ do: "checkModelsLater", later: false }) });
  await wait(1500);
  check("Evoker's own switch is seen on the page", await p.ask("document.querySelector('[data-key=checks-switch] input:checked').value === 'now'"));
  check("nothing went wrong", !b.wrong.length && !(await p.ask("!!document.querySelector('[data-key=checks-switch] .wrong')")));
} catch (error) { console.log("FAIL", error.message); failed++; } finally { evoker.stop(); }
process.exit(failed ? 1 : 0);
