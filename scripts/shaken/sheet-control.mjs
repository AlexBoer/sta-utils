import { MODULE_ID } from "../core/constants.mjs";
import { t } from "../core/i18n.mjs";
import {
  isShakenHouseRuleEnabled,
  showShakenStructureRollButton,
} from "../core/settings.mjs";
import { postShaken, rollShakenHouseRule } from "./shaken.mjs";

export function installShakenHouseRuleControl(root, actor) {
  const enabled = isShakenHouseRuleEnabled();
  const showRollButton = enabled && showShakenStructureRollButton();
  const shakenInput = root.querySelector('input[name="system.shaken"]');
  const shakenField =
    shakenInput?.closest(".big-row-column") ?? shakenInput?.parentElement;
  const shakenLabel = shakenField?.querySelector(".tracktitle");
  const shakenRow = shakenField?.closest(".big-row");
  if (shakenInput) {
    shakenInput.hidden = enabled;
    shakenInput.disabled = enabled;
  }
  if (shakenLabel) shakenLabel.hidden = enabled;

  const existingButton = root.querySelector(".sta-utils-shaken-house-rule-button");
  const existingRollButton = root.querySelector(".sta-utils-shaken-house-rule-roll");
  if (!actor.isOwner || !shakenField) {
    existingButton?.remove();
    existingRollButton?.remove();
    shakenField?.classList.remove("sta-utils-shaken-field");
    shakenRow?.classList.remove("sta-utils-shaken-row");
    return;
  }

  shakenField.classList.add("sta-utils-shaken-field");
  shakenRow?.classList.add("sta-utils-shaken-row");

  function addButton(className, title, action, errorKey, icon = false) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `check-button btn attribute ${className}`;
    if (icon) {
      const die = document.createElement("i");
      die.className = "fas fa-dice-d20";
      die.setAttribute("aria-hidden", "true");
      button.appendChild(die);
    } else {
      button.textContent = t("sta-utils.shaken.checkButton");
    }
    button.title = t(title);
    button.setAttribute("aria-label", button.title);
    button.addEventListener("click", async (event) => {
      event.preventDefault();
      button.disabled = true;
      try {
        await action(actor);
      } catch (error) {
        console.error(`${MODULE_ID} | Shaken action failed`, error);
        ui.notifications?.error(t(errorKey));
      } finally {
        if (button.isConnected) button.disabled = false;
      }
    });
    shakenField.appendChild(button);
  }

  if (!existingButton) {
    addButton("sta-utils-shaken-house-rule-button", "sta-utils.shaken.postTooltip",
      postShaken, "sta-utils.shaken.checkFailed");
  }
  if (showRollButton && !existingRollButton) {
    addButton("sta-utils-shaken-house-rule-roll", "sta-utils.shaken.structureTooltip",
      rollShakenHouseRule, "sta-utils.shaken.structureCheckFailed", true);
  } else if (!showRollButton) {
    existingRollButton?.remove();
  }
}
