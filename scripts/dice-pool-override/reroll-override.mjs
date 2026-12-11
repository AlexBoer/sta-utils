import { MODULE_ID } from "../core/constants.mjs";
import { combineAssistSuccesses } from "./assist-successes.mjs";

let _installed = false;

export function installRerollOverride() {
  if (_installed) return;
  _installed = true;

  if (!window.STARoll?.prototype?.handleReroll) {
    console.warn(
      `${MODULE_ID} | Reroll Override: STARoll.handleReroll not found — cannot patch.`,
    );
    return;
  }

  // Use libWrapper so other modules can co-exist on STARoll.prototype.handleReroll.
  libWrapper.register(
    MODULE_ID,
    "STARoll.prototype.handleReroll",
    async function (wrapped, messageId) {
      const message = game.messages.get(messageId);
      const rollData = message?.flags?.sta ?? {};
      const splitData = message?.flags?.[MODULE_ID]?.splitNpcAssistReroll;
      const opposedSubmission =
        message?.flags?.[MODULE_ID]?.opposedRollSubmission ?? null;
      const originalSendToChat = this.sendToChat;

      if (opposedSubmission) {
        this.sendToChat = async (rerollData) => {
          const chatMessage = await originalSendToChat.call(this, rerollData);
          if (chatMessage) {
            const successes = _getRerollSuccesses(rerollData);
            const complications = _parseResultTextCount(
              rerollData.complicationText,
            );
            await chatMessage.setFlag(MODULE_ID, "opposedRollSubmission", {
              ...opposedSubmission,
              isReroll: true,
            });
            try {
              const { updateOpposedRollResult } =
                  await import("../opposed-roll/opposed-roll-state.mjs");
                const submissions =
                  opposedSubmission.submissions ??
                  [
                    {
                      participantId: opposedSubmission.participantId,
                      resultKey: null,
                    },
                  ];
                for (const submission of submissions) {
                  const crewLeg = _parseTaskDiceLeg(
                    `${rerollData.retainedRoll ?? ""}${rerollData.rerolledRoll ?? ""}`,
                  );
                  const shipLeg = _parseTaskDiceLeg(
                    `${rerollData.shipretainedRoll ?? ""}${rerollData.shiprerolledRoll ?? ""}`,
                  );
                  const resultSuccesses =
                    submission.resultKey === "crew"
                      ? Number(rerollData.crewSuccess ?? crewLeg.successes)
                      : submission.resultKey === "ship"
                        ? Number(rerollData.shipSuccess ?? shipLeg.successes)
                        : successes;
                  const resultComplications =
                    submission.resultKey === "crew"
                      ? Number(
                          rerollData.crewComplication ?? crewLeg.complications,
                        )
                      : submission.resultKey === "ship"
                        ? Number(
                            rerollData.shipComplication ?? shipLeg.complications,
                          )
                        : complications;
                  await updateOpposedRollResult({
                    messageId: opposedSubmission.messageId,
                    participantId: submission.participantId,
                    userId: game.user.id,
                    result: {
                      successes: resultSuccesses,
                      complications: resultComplications,
                      rollMessageId: chatMessage.id,
                      source: "reroll",
                    },
                  });
                }
            } catch (error) {
              console.error(
                `${MODULE_ID} | Reroll: failed to update opposed roll`,
                error,
              );
              ui.notifications?.error?.(error.message);
            }
          }
          return chatMessage;
        };
      }

      try {
        if (!message || rollData.rollType !== "npc" || !splitData) {
          return await wrapped(messageId);
        }

        return await _handleSplitNpcReroll.call(this, rollData, splitData);
      } catch (err) {
        if (!splitData) throw err;
        console.warn(
          `${MODULE_ID} | Reroll Override: split NPC reroll failed, falling back to system handler.`,
          err,
        );
        return await wrapped(messageId);
      } finally {
        this.sendToChat = originalSendToChat;
      }
    },
    "MIXED",
  );
}

function _getRerollSuccesses(rerollData) {
  return _parseResultTextCount(rerollData.successText);
}

function _parseResultTextCount(text) {
  const match = String(text ?? "").match(/^\s*(\d+)/);
  return match ? Number(match[1]) : 0;
}

function _parseTaskDiceLeg(html) {
  const max = Array.from(
    String(html).matchAll(/class="roll die d20 max"/g),
  ).length;
  const normal = Array.from(
    String(html).matchAll(/class="roll die d20"/g),
  ).length;
  const complications = Array.from(
    String(html).matchAll(/class="roll die d20 min"/g),
  ).length;
  return {
    successes: max * 2 + normal,
    complications,
  };
}

async function _handleSplitNpcReroll(rollData, splitData) {
  const api = foundry.applications.api;
  const diceOutcome = rollData.diceOutcome ?? [];
  const shipdiceOutcome = rollData.shipdiceOutcome ?? [];

  let template = `
    <div class="dialogue">
      ${game.i18n.localize("sta.roll.rerollwhichresults")}
      <div class="dice-rolls">
  `;

  diceOutcome.forEach((crewnum, i) => {
    template += `
      <div>
        <div class="die-image">
          <li class="roll die d20">${crewnum}</li>
        </div>
        <div class="checkbox-container">
          <input type="checkbox" name="crewnum" value="${i}">
        </div>
      </div>
    `;
  });

  shipdiceOutcome.forEach((shipnum, i) => {
    template += `
        </div>
        <div class="dice-rolls">
          <div>
            <div class="die-image">
              <li class="roll die d20">${shipnum}</li>
            </div>
            <div class="checkbox-container">
              <input type="checkbox" name="shipnum" value="${i}">
            </div>
          </div>
    `;
  });

  template += `
      </div>
    </div>
  `;

  const formData = await api.DialogV2.wait({
    window: {
      title: game.i18n.localize("sta.roll.rerollresults"),
    },
    position: {
      height: "auto",
      width: 375,
    },
    content: template,
    classes: ["dialogue"],
    buttons: [
      {
        action: "roll",
        default: true,
        label: game.i18n.localize("sta.roll.rerollresults"),
        callback: (event, button, dialog) => {
          const form = dialog.element.querySelector("form");
          return form ? new FormData(form) : null;
        },
      },
    ],
    close: () => null,
  });

  if (!formData) return;

  const crewrerolled = formData.getAll("crewnum").map(Number);
  const crewkept = diceOutcome.filter((_, i) => !crewrerolled.includes(i));
  const shiprerolled = formData.getAll("shipnum").map(Number);
  const shipkept = shipdiceOutcome.filter((_, i) => !shiprerolled.includes(i));

  const crewComplicationMinimumValue =
    Number(splitData.crewComplicationMinimumValue) ||
    Number(rollData.complicationMinimumValue) ||
    20;
  const shipComplicationMinimumValue =
    Number(splitData.shipComplicationMinimumValue) ||
    Number(rollData.complicationMinimumValue) ||
    20;

  const crewRetainedTaskDice = {
    checkTarget: rollData.checkTarget,
    complicationMinimumValue: crewComplicationMinimumValue,
    disDepTarget: rollData.disDepTarget,
    customResults: crewkept,
    usingFocus: rollData.usingFocus,
    usingDedicatedFocus: rollData.usingDedicatedFocus,
    isReroll: true,
  };
  const crewRetainedResult = await this._taskResult(crewRetainedTaskDice);

  const crewTaskRolled = await this._performRollTask({
    dicePool: crewrerolled.length,
  });
  const crewRerolledTaskDice = {
    checkTarget: rollData.checkTarget,
    complicationMinimumValue: crewComplicationMinimumValue,
    disDepTarget: rollData.disDepTarget,
    usingFocus: rollData.usingFocus,
    usingDedicatedFocus: rollData.usingDedicatedFocus,
    isReroll: true,
    ...crewTaskRolled,
  };
  const crewRerolledResult = await this._taskResult(crewRerolledTaskDice);

  const shipRetainedTaskDice = {
    checkTarget: rollData.checkTargetship ?? rollData.checkTarget,
    complicationMinimumValue: shipComplicationMinimumValue,
    disDepTarget: rollData.shipdisDepTarget,
    customResults: shipkept,
    usingFocus: true,
    usingDedicatedFocus: false,
    isReroll: true,
  };
  const shipRetainedResult = await this._taskResult(shipRetainedTaskDice);

  const shipTaskRolled = await this._performRollTask({
    dicePool: shiprerolled.length,
  });
  const shipRerolledTaskDice = {
    checkTarget: rollData.checkTargetship ?? rollData.checkTarget,
    complicationMinimumValue: shipComplicationMinimumValue,
    disDepTarget: rollData.shipdisDepTarget,
    usingFocus: true,
    usingDedicatedFocus: false,
    isReroll: true,
    ...shipTaskRolled,
  };
  const shipRerolledResult = await this._taskResult(shipRerolledTaskDice);

  const crewSuccesses = crewRetainedResult.success + crewRerolledResult.success;
  const shipSuccesses = shipRetainedResult.success + shipRerolledResult.success;
  const shipcrewData = {
    success: combineAssistSuccesses(crewSuccesses, shipSuccesses),
    complication:
      shipRetainedResult.complication +
      shipRerolledResult.complication +
      crewRetainedResult.complication +
      crewRerolledResult.complication,
  };

  const resultText = await this._taskResultText(shipcrewData);

  const rerollData = {
    speakerName: rollData.speakerName,
    rollType: "reroll",
    originalRollType: rollData.rollType,
    flavor:
      rollData.flavor + " " + game.i18n.localize("sta.roll.rerollresults"),
    retainedRoll: crewRetainedResult.diceString,
    rerolledRoll: crewRerolledResult.diceString,
    shipretainedRoll: shipRetainedResult.diceString,
    shiprerolledRoll: shipRerolledResult.diceString,
    ...resultText,
    starshipName: rollData.starshipName,
    flavorship:
      rollData.flavorship + " " + game.i18n.localize("sta.roll.rerollresults"),
    isTaskReroll: false,
    isChallengeReroll: false,
    isNPCReroll: true,
    successText: resultText.successText,
    complicationText: resultText.complicationText,
    crewSuccess: crewSuccesses,
    shipSuccess: shipSuccesses,
    crewComplication:
      crewRetainedResult.complication + crewRerolledResult.complication,
    shipComplication:
      shipRetainedResult.complication + shipRerolledResult.complication,
    dice3dRoll: crewTaskRolled.taskRolled,
    dice3dshipRoll: shipTaskRolled.taskRolled,
  };

  await this.sendToChat(rerollData);
}
