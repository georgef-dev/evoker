// Work as the screens show it.
export interface Work {
  id: string; title: string; ask: string; state: string; spentCents: number; /** Null is no limit. */ limitCents: number | null; createdAt: string;
  answer: string | null; agent: { name: string } | null; repository: { id: string; name: string } | null; partOf: { id: string } | null;
  waitsFor: string | null; link: string | null;
}
export const WORK = "id title ask state spentCents limitCents createdAt answer agent { name } repository { id name } partOf { id } waitsFor link";
/** How it stands, in words. */
export const state = (work: Work) => (work.waitsFor === "REVIEW" ? "Being reviewed" : work.waitsFor === "RELEASE" ? "Waits for your yes" : states[work.state]);
export const OPEN = ["WAITING", "WORKING", "ASKING", "HELD"];
const states: Record<string, string> = {
  WAITING: "Waiting", WORKING: "Working", ASKING: "Asks you", HELD: "Going in", DONE: "Done", FAILED: "Failed", STOPPED: "Stopped",
};
