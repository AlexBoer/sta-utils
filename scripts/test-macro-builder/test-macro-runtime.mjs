import { getGroupShipActorId } from "../core/settings.mjs";
import {
  executeTaskRoll,
  runMiddleware,
} from "../dice-pool-override/execute-task-roll.mjs";
import { rollTask } from "../dice-pool-override/api.mjs";
import { normalizeTestMacroPreset } from "./test-macro-preset.mjs";

export { normalizeTestMacroPreset } from "./test-macro-preset.mjs";

function resolveActor(preset) {
  if (preset.actorSource === "specific") {
    return preset.actorId ? game.actors.get(preset.actorId) : null;
  }
  if (preset.actorSource === "selected") {
    const actor = canvas?.tokens?.controlled?.[0]?.actor;
    return actor?.type === "character" ? actor : null;
  }
  return game.user?.character ?? null;
}

function resolveStarship(preset) {
  if (!preset.shipAssist) return null;
  const actorId =
    preset.shipSource === "specific"
      ? preset.shipId
      : getGroupShipActorId();
  return actorId ? game.actors.get(actorId) : null;
}

async function getComplicationRange(preset) {
  if (preset.complicationRange != null) return preset.complicationRange;
  const STARoll = window.STARoll;
  if (!STARoll) return 1;
  return (await new STARoll()._sceneComplications?.()) ?? 1;
}

function notifyResolutionError(actor, starship, preset) {
  if (!actor) {
    ui.notifications?.warn(
      preset.actorSource === "assigned"
        ? game.i18n.localize("sta-utils.testMacroBuilder.noAssignedActor")
        : game.i18n.localize(
            preset.actorSource === "selected"
              ? "sta-utils.testMacroBuilder.noSelectedActor"
              : "sta-utils.testMacroBuilder.actorNotFound",
          ),
    );
    return true;
  }
  if (preset.shipAssist && !starship) {
    ui.notifications?.warn(
      preset.shipSource === "group"
        ? game.i18n.localize("sta-utils.testMacroBuilder.groupShipNotFound")
        : game.i18n.localize("sta-utils.testMacroBuilder.shipNotFound"),
    );
    return true;
  }
  return false;
}

export async function runTestMacro(rawPreset = {}) {
  const preset = normalizeTestMacroPreset(rawPreset);
  const actor = resolveActor(preset);
  const starship = resolveStarship(preset);
  if (notifyResolutionError(actor, starship, preset)) return null;

  const shipAssist = preset.shipAssist
    ? {
        starshipId: starship.id,
        system: preset.system,
        department: preset.department,
      }
    : undefined;

  const rollOptions = {
    actor,
    title: preset.dialogTitle,
    attribute: preset.attribute,
    discipline: preset.discipline,
    dicePool: preset.dicePool,
    complicationRange: preset.complicationRange ?? undefined,
    rolltype:
      preset.edition === "1e" ? "character1e" : "character2e",
    focus: preset.usingFocus,
    dedicatedFocus: preset.usingDedicatedFocus,
    determination: preset.usingDetermination,
    reservePower: preset.usingReservePower,
    shipAssist,
  };

  if (preset.execution === "dialog") {
    return rollTask(rollOptions);
  }

  const taskData = {
    speakerName: actor.name,
    starshipName: starship?.name ?? "",
    reputationValue: 0,
    useReputationInstead: false,
    selectedAttribute: preset.attribute,
    selectedAttributeValue:
      actor.system?.attributes?.[preset.attribute]?.value ?? 0,
    selectedDiscipline: preset.discipline,
    selectedDisciplineValue:
      actor.system?.disciplines?.[preset.discipline]?.value ?? 0,
    selectedSystem: starship ? preset.system : null,
    selectedSystemValue:
      starship?.system?.systems?.[preset.system]?.value ?? 0,
    selectedDepartment: starship ? preset.department : null,
    selectedDepartmentValue:
      starship?.system?.departments?.[preset.department]?.value ?? 0,
    rolltype: rollOptions.rolltype,
    dicePool: preset.dicePool,
    usingFocus: preset.usingFocus,
    usingDedicatedFocus: preset.usingDedicatedFocus,
    usingDetermination: preset.usingDetermination,
    usingReservePower: preset.usingReservePower,
    complicationRange: await getComplicationRange(preset),
  };

  const middlewareContext = {
    actor,
    starship,
    formData: null,
    isShipAssist: preset.shipAssist,
    baseComplicationRange: taskData.complicationRange,
  };
  await runMiddleware(taskData, middlewareContext, {});
  await executeTaskRoll(taskData, {
    isShipAssist: preset.shipAssist,
    actor,
    starship,
  });

  return { taskData, isShipAssist: preset.shipAssist, starship };
}

