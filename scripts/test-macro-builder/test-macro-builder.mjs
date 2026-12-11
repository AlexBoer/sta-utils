import { MODULE_ID } from "../core/constants.mjs";
import { ATTRIBUTE_KEYS } from "../core/gameConstants.mjs";
import { getGroupShipActorId } from "../core/settings.mjs";
import {
  createTestMacroData,
  normalizeTestMacroPreset,
} from "./test-macro-preset.mjs";

const DISCIPLINES = [
  "command",
  "conn",
  "engineering",
  "security",
  "medicine",
  "science",
];
const SYSTEMS = [
  "communications",
  "computers",
  "engines",
  "sensors",
  "structure",
  "weapons",
];

function optionList(keys, localizationPrefix, selected) {
  return keys.map((key) => ({
    key,
    label: game.i18n.localize(`${localizationPrefix}${key}`),
    selected: key === selected,
  }));
}

function getCharacters() {
  return game.actors
    .filter(
      (actor) =>
        actor.type === "character" &&
        actor.testUserPermission(
          game.user,
          CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER,
        ),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
}

function getStarships() {
  return game.actors
    .filter(
      (actor) =>
        ["starship", "smallcraft"].includes(actor.type) &&
        actor.testUserPermission(
          game.user,
          CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER,
        ),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
}

function readPreset(formData) {
  return normalizeTestMacroPreset({
    dialogTitle: formData.get("dialogTitle"),
    actorSource: formData.get("actorSource"),
    actorId: formData.get("actorId"),
    attribute: formData.get("attribute"),
    discipline: formData.get("discipline"),
    edition: formData.get("edition"),
    dicePool: formData.get("dicePool"),
    complicationRange: formData.get("complicationRange") || null,
    usingFocus: formData.get("usingFocus") === "on",
    usingDedicatedFocus: formData.get("usingDedicatedFocus") === "on",
    usingDetermination: formData.get("usingDetermination") === "on",
    usingReservePower: formData.get("usingReservePower") === "on",
    execution: formData.get("execution"),
    shipAssist: formData.get("shipAssist") === "on",
    shipSource: formData.get("shipSource"),
    shipId: formData.get("shipId"),
    system: formData.get("system"),
    department: formData.get("department"),
  });
}

export async function openTestMacroBuilder() {
  if (!game.user.isGM) {
    ui.notifications.warn(
      game.i18n.localize("sta-utils.testMacroBuilder.gmOnly"),
    );
    return null;
  }

  const defaults = normalizeTestMacroPreset({});
  const template = `modules/${MODULE_ID}/templates/test-macro-builder.hbs`;
  const html = await foundry.applications.handlebars.renderTemplate(template, {
    assignedCharacterName:
      game.user.character?.name ??
      game.i18n.localize("sta-utils.testMacroBuilder.noAssigned"),
    characters: getCharacters(),
    starships: getStarships(),
    groupShipName:
      game.actors.get(getGroupShipActorId())?.name ??
      game.i18n.localize("sta-utils.testMacroBuilder.groupShipUnset"),
    attributes: optionList(
      ATTRIBUTE_KEYS,
      "sta.actor.character.attribute.",
      defaults.attribute,
    ),
    disciplines: optionList(
      DISCIPLINES,
      "sta.actor.character.discipline.",
      defaults.discipline,
    ),
    systems: optionList(
      SYSTEMS,
      "sta.actor.starship.system.",
      defaults.system,
    ),
    departments: optionList(
      DISCIPLINES,
      "sta.actor.starship.department.",
      defaults.department,
    ),
  });

  const result = await foundry.applications.api.DialogV2.wait({
    window: {
      title: game.i18n.localize("sta-utils.testMacroBuilder.title"),
    },
    position: { width: 480, height: "auto" },
    content: html,
    classes: ["dialogue", "sta-utils-test-macro-builder"],
    render: (_event, dialog) => {
      const root = dialog.element;
      const toggleGroup = () => {
        const actorSource = root.querySelector(
          '[name="actorSource"]',
        )?.value;
        const shipSource = root.querySelector(
          '[name="shipSource"]',
        )?.value;
        const shipAssist = root.querySelector(
          '[name="shipAssist"]',
        )?.checked;
        root
          .querySelector('[data-field="specificActor"]')
          ?.classList.toggle("hidden", actorSource !== "specific");
        root
          .querySelector('[data-field="shipOptions"]')
          ?.classList.toggle("hidden", !shipAssist);
        root
          .querySelector('[data-field="specificShip"]')
          ?.classList.toggle(
            "hidden",
            !shipAssist || shipSource !== "specific",
          );
        dialog.setPosition({ height: "auto" });
      };
      root
        .querySelectorAll(
          '[name="actorSource"], [name="shipAssist"], [name="shipSource"]',
        )
        .forEach((element) => element.addEventListener("change", toggleGroup));
      toggleGroup();
    },
    buttons: [
      {
        action: "create",
        default: true,
        label: game.i18n.localize("sta-utils.testMacroBuilder.create"),
        callback: (_event, _button, dialog) => {
          const form = dialog.element.querySelector("form");
          if (!form?.reportValidity()) return null;
          return new FormData(form);
        },
      },
    ],
    close: () => null,
  });

  if (!result) return null;
  const preset = readPreset(result);
  const name = String(result.get("macroName") ?? "").trim();
  let macro;
  try {
    macro = await Macro.create(createTestMacroData(preset, name));
  } catch (error) {
    console.error(`${MODULE_ID} | Failed to create test macro`, error);
    ui.notifications.error(
      game.i18n.localize("sta-utils.testMacroBuilder.createFailed"),
    );
    return null;
  }
  if (macro) {
    ui.notifications.info(
      game.i18n.format("sta-utils.testMacroBuilder.created", {
        name: macro.name,
      }),
    );
    macro.sheet?.render(true);
  }
  return macro;
}
