import { launchers } from "./flow.ts";
import { readFile, writeFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { systemView } from "./system";
import { advance, effects, extras, flowRequest, routines } from "./flow";
const active = new Set();
export function extraRequest(step) {
  if (launchers.includes(step.action))
    return { type: "run_tool", tool: step.action };
  const web = {
    openPage: "open",
    readPage: "read",
    pageLinks: "links",
    formReview: "scan",
    meetingReview: "meeting",
    pageTable: "table",
  };
  if (web[step.action])
    return { type: "browser", action: web[step.action], text: step.prompt };
  if (step.action === "localOCR") return { type: "ocr" };
  const settings = {
    bluetooth: "bluetooth",
    displaySettings: "display",
    soundSettings: "sound",
    networkSettings: "network",
    keyboardSettings: "keyboard",
  };
  if (settings[step.action])
    return { type: "system", action: "settings", panel: settings[step.action] };
  const system = {
    windowList: "windows",
    audioList: "audio",
    printerList: "printers",
    appList: "apps",
    startupList: "startup",
    resources: "resources",
    disks: "disks",
    devices: "devices",
    readiness: "readiness",
  };
  if (!system[step.action]) throw Error("invalid");
  return { type: "system", action: system[step.action] };
}
export function describe(req, output) {
  if (req.type !== "system") return output.slice(0, 32000);
  const view = systemView.parse(JSON.parse(output));
  return [view.message, ...view.items.map((item) => item.name)]
    .join("\n")
    .slice(0, 32000);
}
export async function flow(home, raw, run, signal, dispatch) {
  const req = flowRequest.parse(raw);
  const file = join(home, "flows.json");
  if (active.has(file)) throw Error("busy");
  active.add(file);
  try {
    let items = [],
      message = "";
    try {
      items = routines.parse(JSON.parse(await readFile(file, "utf8")));
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    const save = async () => {
      const tmp = file + "." + randomUUID();
      try {
        await writeFile(tmp, JSON.stringify(routines.parse(items)), {
          mode: 0o600,
          flag: "wx",
        });
        await rename(tmp, file);
      } finally {
        await rm(tmp, { force: true }).catch(() => {});
      }
    };
    signal.throwIfAborted();
    if (req.action === "save") {
      if (items.length >= 20) throw Error("full");
      const previous = items.find((i) => i.id === req.previous);
      if (req.previous && (!previous || previous.pending)) throw Error("stale");
      items.unshift({
        previous: req.previous,
        revision: (previous?.revision ?? 0) + 1,
        id: randomUUID(),
        definition: req.definition,
        index: 0,
        pending: false,
        answer: null,
      });
      await save();
    } else if (req.action !== "list") {
      const item = items.find((r) => r.id === req.id);
      if (!item || item.index !== req.index) throw Error("stale");
      if (req.action === "remove") {
        items = items.filter((r) => r !== item);
        await save();
      } else {
        const current = item.definition.steps[item.index];
        if (!current) throw Error("stale");
        if (item.pending) {
          if (req.action !== "verify") throw Error("uncertain");
          advance(item);
          await save();
        } else if (current.action === "question") {
          if (req.action !== "answer") throw Error("question");
          item.answer = req.answer;
          advance(item);
          await save();
        } else {
          if (req.action !== "step") throw Error("invalid");
          if (extras.includes(current.action)) {
            if (!dispatch) throw Error("invalid");
            const request = extraRequest(current);
            if (effects.includes(current.action)) {
              item.pending = true;
              await save();
            }
            signal.throwIfAborted();
            const output = await dispatch(request, signal);
            signal.throwIfAborted();
            message = describe(request, output);
            advance(item);
            await save();
          } else
            message = await run(current.action, async (at, pending) => {
              if (item.index !== req.index) throw Error("stale");
              if (pending && at === 0) {
                item.pending = true;
                await save();
              } else if (!pending && at === 1) {
                advance(item);
                await save();
              } else throw Error("invalid");
            });
        }
      }
    }
    return JSON.stringify({ items, message });
  } finally {
    active.delete(file);
  }
}
