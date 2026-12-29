// Work as the screens show it.
import { time } from "./parts";

export interface Work {
  id: string; title: string; ask: string; state: string; spentCents: number; /** Null is no limit. */ limitCents: number | null; createdAt: string;
  answer: string | null; agent: { name: string } | null; repository: { id: string; name: string } | null; partOf: { id: string } | null;
  waitsFor: string | null; /** Its account is at its limit until then, in seconds since 1970. */ pausedUntil: number | null; link: string | null;
}
export const WORK = "id title ask state spentCents limitCents createdAt answer agent { name } repository { id name } partOf { id } waitsFor pausedUntil link";
/** How it stands, in words. */
export const state = (work: Work) => (work.pausedUntil ? `Paused until ${time(work.pausedUntil)}` : work.waitsFor === "REVIEW" ? "Being reviewed" : work.waitsFor === "RELEASE" ? "Waits for your yes" : states[work.state]);
export const OPEN = ["WAITING", "WORKING", "ASKING", "HELD"];
const states: Record<string, string> = {
  WAITING: "Waiting", WORKING: "Working", ASKING: "Asks you", HELD: "Going in", DONE: "Done", FAILED: "Failed", STOPPED: "Stopped",
};

/** The mark before how it stands: a pulse, a tick, an open ring for what has yet to go on, or a dot. */
export const mark = ({ state, waitsFor }: Work) =>
  waitsFor === "RELEASE" ? "dot need" : `dot ${({ WORKING: "live", ASKING: "need", FAILED: "need", DONE: "done", WAITING: "wait", HELD: "wait" } as Record<string, string>)[state] ?? ""}`.trim();
