// Veteran Talent Automation (STA 2e)
// Appends a button to task roll chat cards where Determination was spent.
// When clicked, rolls 1d20 against the actor's Control attribute:
//   - If rolled <= Control: regain the spent Determination point
//   - If rolled  > Control: no effect (Determination remains spent)
//
// Qualifies when ALL of:
//  1. Actor owns a talent named "Veteran"
//  2. The task roll chat card shows that Determination was used
//     (detected via the ".focusrow" text containing the localized
//      "Determination" string)

import { MODULE_ID } from "../core/constants.mjs";
import { getModuleSocket } from "../core/socket.mjs";
import { t } from "../core/i18n.mjs";
import {
  appendTalentAutomationCard,
  cardUsedDetermination,
  getRollCard,
} from "./roll-card.mjs";

const CLAIM_FLAG = "veteranDeterminationRoll";
const _claimQueues = new Map();

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

/**
 * Check whether an actor possesses the "Veteran" talent.
 * @param {Actor} actor
 * @returns {Item|undefined}
 */
function _findVeteranTalent(actor) {
  if (!actor?.items) return undefined;
  return [...actor.items].find(
    (i) => i.type === "talent" && i.name.trim().toLowerCase() === "veteran",
  );
}

function _getClaim(message) {
  return message?.getFlag?.(MODULE_ID, CLAIM_FLAG);
}

/* ------------------------------------------------------------------ */
/*  Qualification check                                                */
/* ------------------------------------------------------------------ */

/**
 * Determine whether a rendered chat message qualifies for the
 * Veteran button.
 *
 * @param {Actor}       actor
 * @param {HTMLElement}  card  - The `.chatcard` root element
 * @returns {boolean}
 */
function _qualifiesForVeteran(actor, card) {
  if (!actor) return false;

  // 1. Actor must have the Veteran talent
  if (!_findVeteranTalent(actor)) return false;

  // 2. Determination must have been used on this roll
  if (!cardUsedDetermination(card)) return false;

  return true;
}

/* ------------------------------------------------------------------ */
/*  Button injection                                                   */
/* ------------------------------------------------------------------ */

/**
 * Append the "Veteran" button to a qualifying chat card.
 */
function _appendVeteranButton(message, card) {
  // Avoid double-injection
  if (card.querySelector(".sta-utils-veteran-btn")) return;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "sta-utils-momentum-spend-btn-small sta-utils-veteran-btn";
  btn.innerHTML = `<i class="fas fa-medal"></i> Roll for +1 Determination`;
  if (_getClaim(message)) {
    btn.disabled = true;
    btn.innerHTML = `<i class="fas fa-check"></i> Veteran — Done`;
  }

  btn.addEventListener("click", async (ev) => {
    ev.preventDefault();

    // Disable immediately to prevent double-clicks
    btn.disabled = true;

    try {
      const socket = getModuleSocket();
      const result = game.user?.isGM
        ? await claimVeteranDetermination(message.id, game.user.id)
        : await socket?.executeAsGM("veteranDeterminationClaim", {
            messageId: message.id,
            userId: game.user.id,
          });

      if (!result?.claimed) {
        if (
          result?.reason === "already-claimed" ||
          Boolean(_getClaim(message))
        ) {
          btn.innerHTML = `<i class="fas fa-check"></i> Veteran — Done`;
          return;
        }
        throw new Error(result?.reason ?? "claim-failed");
      }

      btn.innerHTML = `<i class="fas fa-check"></i> Veteran — Done`;
    } catch (err) {
      btn.disabled = false;
      console.warn(`${MODULE_ID} | Veteran: failed`, err);
      ui.notifications.error(t("sta-utils.talentAutomations.errVeteranFailed"));
    }
  });

  const container = document.createElement("div");
  container.className =
    "sta-utils-chat-card sta-utils-chat-card--orange sta-utils-veteran-notice";
  container.innerHTML = `<p><strong>Veteran</strong></p>`;
  container.appendChild(btn);
  appendTalentAutomationCard(card, container);
}

/**
 * Serialize Veteran rolls on the GM client and persist their one-time claim.
 */
export async function claimVeteranDetermination(messageId, userId) {
  const previous = _claimQueues.get(messageId) ?? Promise.resolve();
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  _claimQueues.set(messageId, pending);

  await previous.catch(() => {});
  try {
    const message = game.messages?.get?.(messageId);
    if (!message) return { claimed: false, reason: "message-not-found" };
    if (_getClaim(message)) return { claimed: false, reason: "already-claimed" };

    const actor =
      message.actor ??
      game.actors.get(message.data?.speaker?.actor ?? message.speaker?.actor);
    if (!actor) return { claimed: false, reason: "actor-not-found" };

    const claim = {
      userId: String(userId ?? ""),
      claimedAt: Date.now(),
    };
    await message.setFlag(MODULE_ID, CLAIM_FLAG, claim);

    try {
      const controlValue = actor.system?.attributes?.control?.value ?? 0;
      const d20 = new Roll("1d20");
      await d20.roll();
      const rolled = d20.total;

      let outcome;
      if (rolled <= controlValue) {
        const current = actor.system?.determination?.value ?? 0;
        const maximum = actor.system?.determination?.max ?? 3;
        const determination = Math.min(current + 1, maximum);
        await actor.update({
          "system.determination.value": determination,
        });
        outcome = `<span class="greentext">Rolled ${rolled} vs Control ${controlValue} — Determination regained! (${determination}/${maximum})</span>`;
      } else {
        outcome = `<span class="redtext">Rolled ${rolled} vs Control ${controlValue} — Determination remains spent.</span>`;
      }

      await ChatMessage.create({
        content: `
          <div class="sta-utils-chat-card sta-utils-chat-card--orange">
            <h3><i class="fas fa-medal"></i> Veteran</h3>
            <p>${outcome}</p>
          </div>`,
        speaker: ChatMessage.getSpeaker({ actor }),
      });
    } catch (err) {
      await message.unsetFlag(MODULE_ID, CLAIM_FLAG);
      throw err;
    }

    return { claimed: true };
  } finally {
    release();
    if (_claimQueues.get(messageId) === pending) {
      _claimQueues.delete(messageId);
    }
  }
}

/* ------------------------------------------------------------------ */
/*  Hook                                                               */
/* ------------------------------------------------------------------ */

Hooks.on("renderChatMessageHTML", (message, html) => {
  try {
    const root = html instanceof HTMLElement ? html : (html[0] ?? html);
    if (!root?.querySelector) return;

    const card = getRollCard(root);
    if (!card) return;

    // Only task rolls (not item/weapon stat cards)
    if (!card.querySelector(".flavor.task")) return;

    const actor =
      message.actor ??
      game.actors.get(message.data?.speaker?.actor ?? message.speaker?.actor);
    if (!_qualifiesForVeteran(actor, card)) return;

    _appendVeteranButton(message, card);
  } catch (err) {
    console.warn(`${MODULE_ID} | Veteran render error`, err);
  }
});
