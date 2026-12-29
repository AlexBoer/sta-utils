// Untapped Potential Talent Automation
// Appends a small button to qualifying task rolls. When clicked roll 1d20:
//  - If <= chosen attribute value: add 1 Momentum
//  - If  > chosen attribute value: add 1 Threat
//
// Qualifies when the actor has a correctly named talent with an attribute
// in its name and the task roll used at least 3 dice.

import { MODULE_ID } from "../core/constants.mjs";
import { getModuleSocket } from "../core/socket.mjs";
import { t } from "../core/i18n.mjs";
import {
  appendTalentAutomationCard,
  getRollCard,
} from "./roll-card.mjs";

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

const ATTRS = ["control", "daring", "fitness", "insight", "presence", "reason"];
const CLAIM_FLAG = "untappedPotentialRoll";
const _claimQueues = new Map();

/** Return the first STA attribute name found as a separate word, or null. */
function _extractAttribute(text) {
  if (!text) return null;
  const s = String(text).toLowerCase();
  for (const attribute of ATTRS) {
    if (new RegExp(`(^|[^a-z])${attribute}([^a-z]|$)`, "i").test(s)) {
      return attribute;
    }
  }
  return null;
}

/**
 * Find a correctly named Untapped Potential talent that includes an attribute.
 * @returns {Item|undefined}
 */
function _findUntappedTalent(actor) {
  if (!actor?.items) return undefined;
  return [...actor.items].find((item) => {
    if (item.type !== "talent") return false;
    const name = item.name.trim();
    return (
      /^untapped\s+potential\b/i.test(name) && _extractAttribute(name) !== null
    );
  });
}

function _getClaim(message) {
  return message?.getFlag?.(MODULE_ID, CLAIM_FLAG);
}

/* ------------------------------------------------------------------ */
/*  Qualification check                                                */
/* ------------------------------------------------------------------ */

/**
 * Determine whether a rendered chat message qualifies for the
 * Untapped Potential button.
 *
 * @param {Actor}       actor
 * @param {ChatMessage} message
 * @param {HTMLElement} card
 * @returns {boolean}
 */
function _qualifiesForUntapped(actor, message, card) {
  if (!actor) return false;

  // 1. Actor must have the talent
  const talentItem = _findUntappedTalent(actor);
  if (!talentItem) return false;

  // The number of results is the actual number of dice rolled.
  const diceOutcome = message.flags?.sta?.diceOutcome;
  if (!Array.isArray(diceOutcome) || diceOutcome.length < 3) return false;

  // Only task roll cards contain the task controls the talent applies to.
  if (!card.querySelector(".flavor.task")) return false;
  return true;
}

/* ------------------------------------------------------------------ */
/*  Button injection                                                   */
/* ------------------------------------------------------------------ */

/**
 * Append the "Untapped Potential" button to the rendered chat card.
 */
function _appendButtonToCard(message, root) {
  const card = getRollCard(root);
  if (!card) return;
  // Avoid double-injection
  if (card.querySelector(".sta-utils-untapped-btn")) return;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "sta-utils-momentum-spend-btn-small sta-utils-untapped-btn";
  btn.innerHTML = `<i class="fas fa-star"></i> Roll Untapped Potential`;
  if (_getClaim(message)) {
    btn.disabled = true;
    btn.innerHTML = `<i class="fas fa-check"></i> Untapped — Done`;
  }

  btn.addEventListener("click", async (ev) => {
    ev.preventDefault();

    btn.disabled = true;

    try {
      const socket = getModuleSocket();
      const result = game.user?.isGM
        ? await claimUntappedPotential(message.id, game.user.id)
        : await socket?.executeAsGM("untappedPotentialClaim", {
            messageId: message.id,
            userId: game.user.id,
          });

      if (!result?.claimed) {
        if (
          result?.reason === "already-claimed" ||
          Boolean(_getClaim(message))
        ) {
          btn.innerHTML = `<i class="fas fa-check"></i> Untapped — Done`;
          return;
        }
        throw new Error(result?.reason ?? "claim-failed");
      }

      btn.innerHTML = `<i class="fas fa-check"></i> Untapped — Done`;
    } catch (err) {
      btn.disabled = false;
      console.warn(`${MODULE_ID} | Untapped Potential: failed`, err);
      ui.notifications.error(
        t("sta-utils.talentAutomations.errUntappedPotentialFailed"),
      );
    }
  });

  const container = document.createElement("div");
  container.className =
    "sta-utils-chat-card sta-utils-chat-card--orange sta-utils-untapped-notice";
  container.innerHTML = `<p><strong>Untapped Potential</strong></p>`;
  container.appendChild(btn);
  appendTalentAutomationCard(card, container);
}

/**
 * Serialize Untapped Potential rolls on the GM client and persist their
 * one-time claim before producing the outcome message.
 */
export async function claimUntappedPotential(messageId, userId) {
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
    const talentItem = _findUntappedTalent(actor);
    const chosen = _extractAttribute(talentItem?.name);
    if (!actor || !chosen) {
      return { claimed: false, reason: "talent-not-found" };
    }

    const attrValue = actor.system?.attributes?.[chosen]?.value;
    if (!Number.isFinite(Number(attrValue))) {
      return { claimed: false, reason: "attribute-not-found" };
    }

    await message.setFlag(MODULE_ID, CLAIM_FLAG, {
      userId: String(userId ?? ""),
      claimedAt: Date.now(),
    });

    try {
      const attrLabel = chosen.charAt(0).toUpperCase() + chosen.slice(1);
      const d20 = new Roll("1d20");
      await d20.roll();
      const rolled = d20.total;
      const outcome =
        rolled <= attrValue
          ? `<span class="greentext">Rolled ${rolled} vs ${attrLabel} ${attrValue} — +1 Momentum.</span>`
          : `<span class="redtext">Rolled ${rolled} vs ${attrLabel} ${attrValue} — +1 Threat.</span>`;

      await ChatMessage.create({
        content: `
          <div class="sta-utils-chat-card sta-utils-chat-card--orange">
            <h3><i class="fas fa-star"></i> Untapped Potential</h3>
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

    const actor =
      message.actor ??
      game.actors.get(message.data?.speaker?.actor ?? message.speaker?.actor);
    if (!_qualifiesForUntapped(actor, message, card)) return;

    _appendButtonToCard(message, root);
  } catch (err) {
    console.warn(`${MODULE_ID} | UntappedPotential render error`, err);
  }
});
