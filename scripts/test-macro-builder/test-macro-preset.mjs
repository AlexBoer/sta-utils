import { MODULE_ID } from "../core/constants.mjs";

const ATTRIBUTES = new Set([
  "control",
  "daring",
  "fitness",
  "insight",
  "presence",
  "reason",
]);
const DISCIPLINES = new Set([
  "command",
  "conn",
  "engineering",
  "security",
  "medicine",
  "science",
]);
const SYSTEMS = new Set([
  "communications",
  "computers",
  "engines",
  "sensors",
  "structure",
  "weapons",
]);

function clampInteger(value, minimum, maximum, fallback) {
  const number = Number.parseInt(value, 10);
  return Number.isFinite(number)
    ? Math.min(maximum, Math.max(minimum, number))
    : fallback;
}

export function normalizeTestMacroPreset(raw = {}) {
  const complicationRange =
    raw.complicationRange === null ||
    raw.complicationRange === undefined ||
    raw.complicationRange === ""
      ? null
      : clampInteger(raw.complicationRange, 1, 20, 1);

  return {
    schemaVersion: 1,
    dialogTitle: String(raw.dialogTitle ?? "").trim(),
    actorSource: ["specific", "selected"].includes(raw.actorSource)
      ? raw.actorSource
      : "assigned",
    actorId:
      raw.actorSource === "specific" ? String(raw.actorId ?? "") : "",
    attribute: ATTRIBUTES.has(raw.attribute) ? raw.attribute : "control",
    discipline: DISCIPLINES.has(raw.discipline)
      ? raw.discipline
      : "command",
    edition: raw.edition === "1e" ? "1e" : "2e",
    dicePool: clampInteger(raw.dicePool, 1, 5, 2),
    complicationRange,
    usingFocus: Boolean(raw.usingFocus),
    usingDedicatedFocus: Boolean(raw.usingDedicatedFocus),
    usingDetermination: Boolean(raw.usingDetermination),
    usingReservePower: Boolean(raw.usingReservePower),
    execution: raw.execution === "immediate" ? "immediate" : "dialog",
    shipAssist: Boolean(raw.shipAssist),
    shipSource: raw.shipSource === "specific" ? "specific" : "group",
    shipId:
      raw.shipSource === "specific" ? String(raw.shipId ?? "") : "",
    system: SYSTEMS.has(raw.system) ? raw.system : "computers",
    department: DISCIPLINES.has(raw.department)
      ? raw.department
      : "security",
  };
}

export function buildTestMacroCommand(rawPreset = {}) {
  const preset = normalizeTestMacroPreset(rawPreset);
  const unavailableMessage = game.i18n.localize(
    "sta-utils.testMacroBuilder.moduleRequired",
  );
  return `const preset = ${JSON.stringify(preset, null, 2)};

if (!game.staUtils?.testMacros?.run) {
  ui.notifications.error(${JSON.stringify(unavailableMessage)});
  return;
}

return game.staUtils.testMacros.run(preset);`;
}

export function createTestMacroData(rawPreset = {}, name = "") {
  const preset = normalizeTestMacroPreset(rawPreset);
  return {
    name:
      String(name ?? "").trim() ||
      game.i18n.localize("sta-utils.testMacroBuilder.defaultName"),
    type: "script",
    img: "modules/sta-utils/assets/Macro%20Icons/actionchooser.svg",
    command: buildTestMacroCommand(preset),
    flags: {
      [MODULE_ID]: {
        testMacroPreset: preset,
      },
    },
    ownership: {
      default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER,
    },
  };
}
