import { MODULE_ID } from "../core/constants.mjs";
import { getModuleSocket } from "../core/socket.mjs";
import {
  appendTalentAutomationCard,
  cardUsedDetermination,
  getRollCard,
} from "./roll-card.mjs";

const TALENT_NAME = "faith of the heart";
const NOTICE_CLASS = "sta-utils-faith-of-heart-notice";
const NOTICE_TEXT = "Faith of the Heart";
const VALUE_STATES = new Set(["positive", "negative", "challenged"]);
const CLAIM_FLAG = "faithOfTheHeartMomentum";
const BUTTON_CLASS = "sta-utils-faith-of-the-heart-btn";
const _claimQueues = new Map();
const _recentDeterminationRolls = new Map();
const RECENT_ROLL_WINDOW_MS = 15_000;

function _findTalent(actor) {
  return [...(actor?.items ?? [])].find(
    (item) =>
      item.type === "talent" &&
      item.name.trim().toLowerCase() === TALENT_NAME,
  );
}

function _noticeHtml() {
  return `
    <div class="sta-utils-chat-card sta-utils-chat-card--green ${NOTICE_CLASS}">
      <p><strong>${NOTICE_TEXT}</strong></p>
      <button type="button" class="sta-utils-momentum-spend-btn-small ${BUTTON_CLASS}">
        <i class="fas fa-coins"></i> Add +1 Momentum
      </button>
    </div>`;
}

function _resolveActor(message) {
  return (
    message.actor ??
    game.actors.get(message.data?.speaker?.actor ?? message.speaker?.actor) ??
    null
  );
}

function _appendRollNotice(card) {
  if (card.querySelector(`.${NOTICE_CLASS}`)) return false;

  const template = document.createElement("template");
  template.innerHTML = _noticeHtml();
  appendTalentAutomationCard(card, template.content.firstElementChild);
  return true;
}

export function rememberFaithDeterminationRoll(actor, now = Date.now()) {
  const key = actor?.uuid ?? actor?.id;
  if (!key) return;
  const recordedAt = _recentDeterminationRolls.get(key);
  if (!Number.isFinite(recordedAt) || now - recordedAt > RECENT_ROLL_WINDOW_MS) {
    _recentDeterminationRolls.set(key, now);
  }
}

export function consumeFaithDeterminationRoll(actor, now = Date.now()) {
  const key = actor?.uuid ?? actor?.id;
  if (!key) return false;

  const recordedAt = _recentDeterminationRolls.get(key);
  _recentDeterminationRolls.delete(key);
  return Number.isFinite(recordedAt) && now - recordedAt <= RECENT_ROLL_WINDOW_MS;
}

function _getClaim(message) {
  return message?.getFlag?.(MODULE_ID, CLAIM_FLAG);
}

function _wireNoticeButtons(root, message) {
  const notices = [
    ...(root?.matches?.(`.${NOTICE_CLASS}`) ? [root] : []),
    ...(root?.querySelectorAll?.(`.${NOTICE_CLASS}`) ?? []),
  ];

  for (const notice of notices) {
    const button = notice.querySelector(`.${BUTTON_CLASS}`);
    if (!button || button.dataset.staUtilsWired === "1") continue;

    button.dataset.staUtilsWired = "1";
    const claimed = _getClaim(message);
    if (claimed) {
      button.disabled = true;
      button.innerHTML = `<i class="fas fa-check"></i> Momentum Added`;
    }

    button.addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      button.disabled = true;

      try {
        const socket = getModuleSocket();
        const result = game.user?.isGM
          ? await claimFaithOfTheHeartMomentum(message.id, game.user.id)
          : await socket?.executeAsGM("faithOfTheHeartClaim", {
              messageId: message.id,
              userId: game.user.id,
            });

        if (!result?.claimed) {
          const alreadyClaimed =
            result?.reason === "already-claimed" || Boolean(_getClaim(message));
          button.disabled = alreadyClaimed;
          if (alreadyClaimed) {
            button.innerHTML = `<i class="fas fa-check"></i> Momentum Added`;
            return;
          }
          const reason =
            result?.reason === "momentum-max"
              ? "The group Momentum pool is already at its maximum."
              : "The Momentum was already added, or the request could not be completed.";
          ui.notifications?.warn(reason);
          return;
        }

        button.innerHTML = `<i class="fas fa-check"></i> Momentum Added`;
      } catch (err) {
        button.disabled = false;
        console.warn(
          `${MODULE_ID} | Faith of the Heart claim failed`,
          err,
        );
        ui.notifications?.error("Failed to add Faith of the Heart Momentum.");
      }
    });
  }
}

/**
 * Serialize claims on the GM client, then atomically check and persist the
 * message claim before changing the group Momentum setting.
 */
export async function claimFaithOfTheHeartMomentum(messageId, userId) {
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

    const current = Number(game.settings.get("sta", "momentum")) || 0;
    const configuredMaximum = Number(
      game.settings.get("sta", "maxNumberOfMomentum"),
    );
    const maximum = Number.isFinite(configuredMaximum)
      ? configuredMaximum
      : 6;
    if (current >= maximum) {
      return { claimed: false, reason: "momentum-max" };
    }

    const claimedBy = {
      userId: String(userId ?? ""),
      claimedAt: Date.now(),
    };
    await message.setFlag(MODULE_ID, CLAIM_FLAG, claimedBy);
    try {
      await game.settings.set("sta", "momentum", Math.min(current + 1, maximum));
      game.STATracker?.render?.(true);
    } catch (err) {
      await message.unsetFlag(MODULE_ID, CLAIM_FLAG);
      throw err;
    }

    return { claimed: true, claimedBy };
  } finally {
    release();
    if (_claimQueues.get(messageId) === pending) {
      _claimQueues.delete(messageId);
    }
  }
}

/**
 * Return value IDs whose states were explicitly written by an item update.
 *
 * Officers Log updates mission-log items with either dotted or nested
 * `system.valueStates` data, depending on the caller and Foundry version.
 */
export function updatedUsedValueIds(changes) {
  const updated = new Map();
  const nestedStates =
    changes?.system?.valueStates ?? changes?.["system.valueStates"];

  if (nestedStates && typeof nestedStates === "object") {
    for (const [valueId, state] of Object.entries(nestedStates)) {
      if (_hasValueUseState(state)) updated.set(valueId, true);
    }
  }

  for (const [key, state] of Object.entries(changes ?? {})) {
    const prefix = "system.valueStates.";
    if (key.startsWith(prefix) && _hasValueUseState(state)) {
      updated.set(key.slice(prefix.length), true);
    }
  }

  return [...updated.keys()];
}

function _hasValueUseState(state) {
  const values = Array.isArray(state) ? state : [state];
  return values.some((value) => VALUE_STATES.has(String(value).toLowerCase()));
}

Hooks.on("createChatMessage", (message) => {
  try {
    const actor = _resolveActor(message);
    if (!_findTalent(actor) || !message.content || !document?.createElement) {
      return;
    }

    const root = document.createElement("div");
    root.innerHTML = message.content;
    const card = getRollCard(root);
    if (card?.querySelector(".flavor.task") && cardUsedDetermination(card)) {
      rememberFaithDeterminationRoll(actor);
    }
  } catch (err) {
    console.warn(
      `${MODULE_ID} | Faith of the Heart roll correlation failed`,
      err,
    );
  }
});

Hooks.on("renderChatMessageHTML", (message, html) => {
  try {
    const root = html instanceof HTMLElement ? html : (html[0] ?? html);
    const card = getRollCard(root);
    if (card?.querySelector(".flavor.task")) {
      const actor = _resolveActor(message);
      if (_findTalent(actor) && cardUsedDetermination(card)) {
        if (_appendRollNotice(card)) rememberFaithDeterminationRoll(actor);
      }
    }

    _wireNoticeButtons(root, message);
  } catch (err) {
    console.warn(`${MODULE_ID} | Faith of the Heart render error`, err);
  }
});

Hooks.on("updateItem", async (item, changes, options, userId) => {
  try {
    if (item?.type !== "log" || !item.parent) return;
    if (userId && userId !== game.user?.id) return;
    if (!userId && !game.user?.isGM) return;

    const actor = item.parent;
    if (!_findTalent(actor)) return;

    const valueIds = updatedUsedValueIds(changes);
    const usedCharacterValue = valueIds.some(
      (valueId) => actor.items?.get?.(valueId)?.type === "value",
    );
    if (!usedCharacterValue) return;
    if (
      _changesContainOnlyPositiveUse(changes) &&
      consumeFaithDeterminationRoll(actor)
    ) {
      return;
    }

    await ChatMessage.create({
      content: _noticeHtml(),
      speaker: ChatMessage.getSpeaker({ actor }),
    });
  } catch (err) {
    console.warn(
      `${MODULE_ID} | Faith of the Heart value-use notice failed`,
      err,
      options,
    );
  }
});

function _changesContainOnlyPositiveUse(changes) {
  const nestedStates =
    changes?.system?.valueStates ?? changes?.["system.valueStates"];
  const states = nestedStates
    ? Object.values(nestedStates).flatMap((state) =>
        Array.isArray(state) ? state : [state],
      )
    : Object.entries(changes ?? {})
        .filter(([key]) => key.startsWith("system.valueStates."))
        .flatMap(([, state]) => (Array.isArray(state) ? state : [state]));

  return (
    states.includes("positive") &&
    !states.includes("negative") &&
    !states.includes("challenged")
  );
}
