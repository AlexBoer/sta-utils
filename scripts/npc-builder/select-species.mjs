import { MODULE_ID } from "../core/constants.mjs";
import { t, tf } from "../core/i18n.mjs";
import { ATTRIBUTE_KEYS, findSpeciesAbilityTalentUuid } from "./npc-builder-data.mjs";
import { getAllSpecies } from "../homebrew-species/homebrew-species-manager.mjs";

const PLACEHOLDER = /select species|federation species/gi;
const pendingActors = new WeakSet();

function hasPlaceholder(name) {
  return /select species|federation species/i.test(name ?? "");
}

async function chooseSpecies(catalog) {
  const escape = foundry.utils.escapeHTML;
  const options = catalog.map((species, index) =>
    `<option value="${index}">${escape(species.name)}</option>`,
  ).join("");
  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: t("sta-utils.traits.selectSpecies") },
    position: { width: 420, height: "auto" },
    content: `<div class="form-group"><label>${t("sta-utils.traits.speciesLabel")}</label><div class="form-fields"><select name="species">${options}</select><button type="button" class="sta-random-species">${t("sta-utils.traits.randomSpecies")}</button></div></div>`,
    buttons: [
      {
        action: "select",
        label: t("sta-utils.traits.selectSpecies"),
        default: true,
        callback: (_event, button) => Number(button.form.elements.species.value),
      },
      { action: "cancel", label: game.i18n.localize("Cancel") },
    ],
    render: (_event, dialog) => {
      const select = dialog.element.querySelector('select[name="species"]');
      dialog.element.querySelector(".sta-random-species").addEventListener("click", () => {
        select.value = String(Math.floor(Math.random() * catalog.length));
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
    },
    rejectClose: false,
    modal: true,
  });
  return Number.isInteger(result) ? catalog[result] : null;
}

async function chooseBonuses() {
  const choices = ATTRIBUTE_KEYS.map((key) =>
    `<label><input type="checkbox" name="attribute" value="${key}"> ${t(`sta.actor.character.attribute.${key}`)}</label>`,
  ).join("<br>");
  while (true) {
    const result = await foundry.applications.api.DialogV2.wait({
      window: { title: t("sta-utils.traits.chooseSpeciesBonuses") },
      position: { width: 420, height: "auto" },
      content: `<p>${t("sta-utils.traits.chooseThreeBonuses")}</p>${choices}`,
      buttons: [
        {
          action: "select",
          label: t("sta-utils.traits.selectSpecies"),
          default: true,
          callback: (_event, button) =>
            Array.from(button.form.querySelectorAll('input[name="attribute"]:checked'), (input) => input.value),
        },
        { action: "cancel", label: game.i18n.localize("Cancel") },
      ],
      rejectClose: false,
      modal: true,
    });
    if (!Array.isArray(result)) return null;
    if (result.length === 3 && new Set(result).size === 3 && result.every((key) => ATTRIBUTE_KEYS.includes(key))) {
      return Object.fromEntries(result.map((key) => [key, 1]));
    }
    ui.notifications.warn(t("sta-utils.traits.chooseThreeBonuses"));
  }
}

export async function selectNpcSpecies(actor, trait) {
  if (pendingActors.has(actor) || !hasPlaceholder(trait.name)) return;
  pendingActors.add(actor);
  try {
    const catalog = (await getAllSpecies()).filter((species) => species?.name?.trim());
    if (!catalog.length) throw new Error(t("sta-utils.traits.speciesUnavailable"));
    const species = await chooseSpecies(catalog);
    if (!species) return;
    const bonuses = species.attributeBonuses ?? await chooseBonuses();
    if (!bonuses) return;
    const entries = Object.entries(bonuses);
    if (!entries.length || entries.some(([key, value]) =>
      !ATTRIBUTE_KEYS.includes(key) || !Number.isInteger(value) || value < 0 ||
      !Number.isFinite(actor.system.attributes?.[key]?.value),
    ) || entries.reduce((sum, [, value]) => sum + value, 0) !== 3) {
      throw new Error(t("sta-utils.traits.invalidSpeciesBonuses"));
    }

    const talentUuid = (await findSpeciesAbilityTalentUuid(species.name)) ?? species.talentUuid;
    let talent = null;
    let abilityMessage = t("sta-utils.traits.speciesAbilityUnavailable");
    if (talentUuid) {
      try {
        talent = await fromUuid(talentUuid);
        if (!talent || talent.type !== "talent") throw new Error(`Invalid species ability: ${talentUuid}`);
      } catch (error) {
        console.warn(`${MODULE_ID} | Could not load species ability ${talentUuid}`, error);
        ui.notifications.warn(t("sta-utils.traits.speciesAbilityError"));
        abilityMessage = t("sta-utils.traits.speciesAbilityFailed");
        talent = null;
      }
    }
    if (!hasPlaceholder(trait.name)) return;

    const oldName = trait.name;
    const updates = { "system.species": species.name };
    for (const [key, bonus] of entries) {
      updates[`system.attributes.${key}.value`] = actor.system.attributes[key].value + bonus;
    }
    await trait.update({ name: oldName.replace(PLACEHOLDER, () => species.name) });
    try {
      await actor.update(updates);
    } catch (error) {
      await trait.update({ name: oldName });
      throw error;
    }
    if (talent) {
      if (actor.items.some((item) =>
        item.type === "talent" && item.name.toLocaleLowerCase() === talent.name.toLocaleLowerCase(),
      )) {
        abilityMessage = tf("sta-utils.traits.speciesAbilityExisting", { talent: talent.name });
      } else {
        try {
          await actor.createEmbeddedDocuments("Item", [talent.toObject()]);
          abilityMessage = tf("sta-utils.traits.speciesAbilityAdded", { talent: talent.name });
        } catch (error) {
          console.error(`${MODULE_ID} | Could not add species ability`, error);
          ui.notifications.error(t("sta-utils.traits.speciesAbilityError"));
          abilityMessage = tf("sta-utils.traits.speciesAbilityAddFailed", { talent: talent.name });
        }
      }
    }
    const bonusMessage = tf("sta-utils.traits.speciesBonusesApplied", {
      bonuses: entries.filter(([, bonus]) => bonus > 0).map(([key, bonus]) =>
        `${t(`sta.actor.character.attribute.${key}`)} +${bonus}`,
      ).join(", "),
    });
    const description = String(trait.system?.description ?? "");
    try {
      await trait.update({
        "system.description": `${description}<p>${foundry.utils.escapeHTML(bonusMessage)}<br>${foundry.utils.escapeHTML(abilityMessage)}</p>`,
      });
    } catch (error) {
      console.error(`${MODULE_ID} | Could not update species trait description`, error);
      ui.notifications.error(t("sta-utils.traits.speciesDescriptionError"));
    }
    ui.notifications.info(tf("sta-utils.traits.speciesSelectionResult", {
      species: species.name,
      bonuses: bonusMessage,
      ability: abilityMessage,
    }));
  } finally {
    pendingActors.delete(actor);
  }
}

export function installSelectSpeciesButtons(root, actor, app) {
  if (!actor?.isOwner || app.isEditable === false) return;
  for (const entry of root.querySelectorAll('div.section.traits li.row.entry[data-item-type="trait"]')) {
    if (entry.querySelector(".sta-select-species-btn")) continue;
    const trait = actor.items.get(entry.dataset.itemId);
    if (!trait || !hasPlaceholder(trait.name)) continue;
    const input = entry.querySelector("input.item-name");
    if (!input) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "sta-select-species-btn sta-inline-sheet-btn";
    button.textContent = t("sta-utils.traits.selectSpecies");
    button.addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      button.disabled = true;
      try {
        await selectNpcSpecies(actor, trait);
      } catch (error) {
        console.error(`${MODULE_ID} | Select species failed`, error);
        ui.notifications.error(t("sta-utils.traits.selectSpeciesError"));
      } finally {
        button.disabled = false;
      }
    });
    input.insertAdjacentElement("afterend", button);
  }
}
