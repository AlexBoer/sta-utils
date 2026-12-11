import { MODULE_ID } from "../core/constants.mjs";
import { t } from "../core/i18n.mjs";
import { getModuleSocket } from "../core/socket.mjs";
import {
  addOpposedRollParticipant,
  getOpposedRollDifficulty,
  getOpposedRollReadiness,
  OPPOSED_ROLL_ROLE,
  resolveOpposedRoll,
  getOpposedRollSideFactors,
  normalizeExternalFactors,
  setOpposedRollExternalFactors,
  submitOpposedRollResult,
} from "./opposed-roll-logic.mjs";

const FLAG_KEY = "opposedRoll";
const TEMPLATE = `modules/${MODULE_ID}/templates/opposed-roll-card.hbs`;
const RESOLUTION_TEMPLATE =
  `modules/${MODULE_ID}/templates/opposed-roll-resolution-card.hbs`;
let mutationQueue = Promise.resolve();
let _chatClickHandlerInstalled = false;

export function getOpenOpposedRolls() {
  return game.messages.contents
    .map((message) => ({
      message,
      state: message.getFlag(MODULE_ID, FLAG_KEY),
    }))
    .filter(
      ({ state }) =>
        state?.schemaVersion === 1 && state.status !== "resolved",
    )
    .sort(
      (left, right) =>
        Number(right.message.timestamp) - Number(left.message.timestamp),
    );
}

export function getOpposedRollState(messageId) {
  const message = game.messages.get(messageId);
  return message?.getFlag(MODULE_ID, FLAG_KEY) ?? null;
}

export function canResolveOpposedRoll(state) {
  return canDeleteOpposedRoll(state);
}

export function canDeleteOpposedRoll(state) {
  return Boolean(
    state &&
      (state.createdByUserId === game.user.id || game.user.isGM),
  );
}

export async function createOpposedRoll(payload) {
  if (game.user.isGM) return createOpposedRollAsGM(payload);
  const socket = getModuleSocket();
  if (!socket?.executeAsGM) throw new Error(t("sta-utils.opposedRoll.socketMissing"));
  return socket.executeAsGM("opposedRollCreate", payload);
}

export async function joinOpposedRoll(payload) {
  if (game.user.isGM) return joinOpposedRollAsGM(payload);
  const socket = getModuleSocket();
  if (!socket?.executeAsGM) throw new Error(t("sta-utils.opposedRoll.socketMissing"));
  return socket.executeAsGM("opposedRollJoin", payload);
}

export async function submitOpposedRoll(payload) {
  if (game.user.isGM) return submitOpposedRollAsGM(payload);
  const socket = getModuleSocket();
  if (!socket?.executeAsGM) throw new Error(t("sta-utils.opposedRoll.socketMissing"));
  return socket.executeAsGM("opposedRollSubmit", payload);
}

export async function resolveOpposedRollChallenge(messageId) {
  if (game.user.isGM) return resolveOpposedRollAsGM(messageId, true);
  const socket = getModuleSocket();
  if (!socket?.executeAsGM) throw new Error(t("sta-utils.opposedRoll.socketMissing"));
  return socket.executeAsGM("opposedRollResolve", {
    messageId,
    userId: game.user.id,
  });
}

export async function updateOpposedRollExternalFactors(payload) {
  if (game.user.isGM) return updateOpposedRollExternalFactorsAsGM(payload);
  const socket = getModuleSocket();
  if (!socket?.executeAsGM) throw new Error(t("sta-utils.opposedRoll.socketMissing"));
  return socket.executeAsGM("opposedRollSetFactors", payload);
}

export async function updateOpposedRollResult(payload) {
  if (game.user.isGM) return updateOpposedRollResultAsGM(payload);
  const socket = getModuleSocket();
  if (!socket?.executeAsGM) {
    throw new Error(t("sta-utils.opposedRoll.socketMissing"));
  }
  return socket.executeAsGM("opposedRollUpdateResult", payload);
}

export async function deleteOpposedRollChallenge(messageId) {
  if (game.user.isGM) {
    return deleteOpposedRollAsGM(messageId, true, game.user.id);
  }
  const socket = getModuleSocket();
  if (!socket?.executeAsGM) {
    throw new Error(t("sta-utils.opposedRoll.socketMissing"));
  }
  return socket.executeAsGM("opposedRollDelete", {
    messageId,
    userId: game.user.id,
  });
}

export async function createOpposedRollAsGM(payload) {
  const actor = game.actors.get(payload.actorId);
  if (!actor) throw new Error(t("sta-utils.opposedRoll.actorMissing"));
  if (!canRollActor(actor, payload.userId)) {
    throw new Error(t("sta-utils.opposedRoll.actorPermission"));
  }
  if (payload.role !== OPPOSED_ROLL_ROLE.REACTIVE) {
    throw new Error(t("sta-utils.opposedRoll.reactiveRequired"));
  }

  const participantDraft = {
    id: foundry.utils.randomID(),
    actorId: actor.id,
    actorName: actor.name,
    actorImg: actor.img,
    userId: payload.userId,
    userName: payload.userName,
    sourceId: payload.sourceId ?? null,
    role: payload.role,
    externalFactors: [],
  };
  const baseState = {
    schemaVersion: 1,
    id: foundry.utils.randomID(),
    title: payload.title?.trim() || t("sta-utils.opposedRoll.defaultTitle"),
    status: "open",
    createdAt: Date.now(),
    createdByUserId: payload.userId,
    createdByUserName: payload.userName,
    participants: [],
    sideFactors: {
      reactive: normalizeExternalFactors(payload.externalFactors),
      active: [],
    },
  };
  const added = addOpposedRollParticipant(baseState, participantDraft);
  const state = payload.result
    ? submitOpposedRollResult(added.state, added.participantId, payload.result)
    : added.state;
  const participant = state.participants.find(
    (entry) => entry.id === added.participantId,
  );
  const message = await ChatMessage.create({
    content: await renderOpposedRollCard(state),
    speaker: ChatMessage.getSpeaker({ actor }),
    flags: {
      [MODULE_ID]: {
        [FLAG_KEY]: state,
      },
    },
  });
  return {
    messageId: message.id,
    participantId: participant.id,
    state,
  };
}

export async function joinOpposedRollAsGM(payload) {
  return enqueueMutation(async () => {
    const message = game.messages.get(payload.messageId);
    const current = message?.getFlag(MODULE_ID, FLAG_KEY);
    if (!current) throw new Error(t("sta-utils.opposedRoll.rollMissing"));
    const actor = game.actors.get(payload.actorId);
    if (!actor) throw new Error(t("sta-utils.opposedRoll.actorMissing"));
    if (!canRollActor(actor, payload.userId)) {
      throw new Error(t("sta-utils.opposedRoll.actorPermission"));
    }

    const added = addOpposedRollParticipant(current, {
      id: foundry.utils.randomID(),
      actorId: actor.id,
      actorName: actor.name,
      actorImg: actor.img,
      userId: payload.userId,
      userName: payload.userName,
      sourceId: payload.sourceId ?? null,
      role: payload.role,
      externalFactors: [],
    });
    if (
      added.participant.role === OPPOSED_ROLL_ROLE.ACTIVE &&
      !current.participants.some(
        (participant) =>
          participant.role === OPPOSED_ROLL_ROLE.REACTIVE &&
          participant.result,
      )
    ) {
      throw new Error(t("sta-utils.opposedRoll.waitForDifficulty"));
    }
    const withSideFactors = setOpposedRollExternalFactors(
      current,
      payload.role,
      [
        ...getOpposedRollSideFactors(current, payload.role),
        ...normalizeExternalFactors(payload.externalFactors),
      ],
    );
    const next = payload.result
      ? submitOpposedRollResult(
          {
            ...added.state,
            sideFactors: withSideFactors.sideFactors,
          },
          added.participantId,
          payload.result,
        )
      : {
          ...added.state,
          sideFactors: withSideFactors.sideFactors,
        };
    await updateChallengeMessage(message, next);
    return {
      messageId: message.id,
      participantId: added.participantId,
      state: next,
    };
  });
}

export async function submitOpposedRollAsGM(payload) {
  return enqueueMutation(async () => {
    const message = game.messages.get(payload.messageId);
    const current = message?.getFlag(MODULE_ID, FLAG_KEY);
    if (!current) throw new Error(t("sta-utils.opposedRoll.rollMissing"));
    const participant = current.participants.find(
      (entry) => entry.id === payload.participantId,
    );
    if (!participant || participant.userId !== payload.userId) {
      throw new Error(t("sta-utils.opposedRoll.participantPermission"));
    }
    const next = submitOpposedRollResult(
      current,
      payload.participantId,
      payload.result,
    );
    await updateChallengeMessage(message, next);
    return next;
  });
}

export async function updateOpposedRollResultAsGM(payload) {
  return enqueueMutation(async () => {
    const message = game.messages.get(payload.messageId);
    const current = message?.getFlag(MODULE_ID, FLAG_KEY);
    if (!current) throw new Error(t("sta-utils.opposedRoll.rollMissing"));
    const participant = current.participants.find(
      (entry) => entry.id === payload.participantId,
    );
    const user = game.users.get(payload.userId);
    if (
      !participant ||
      (!user?.isGM && participant.userId !== payload.userId)
    ) {
      throw new Error(t("sta-utils.opposedRoll.participantPermission"));
    }
    const next = submitOpposedRollResult(current, payload.participantId, {
      ...payload.result,
      overwrite: true,
    });
    await updateChallengeMessage(message, next);
    return next;
  });
}

export async function updateOpposedRollExternalFactorsAsGM(payload) {
  return enqueueMutation(async () => {
    const message = game.messages.get(payload.messageId);
    const current = message?.getFlag(MODULE_ID, FLAG_KEY);
    if (!current) throw new Error(t("sta-utils.opposedRoll.rollMissing"));
    const participant = current.participants.find(
      (entry) => entry.role === payload.role && entry.userId === payload.userId,
    );
    const user = game.users.get(payload.userId);
    if (!user?.isGM && !participant) {
      throw new Error(t("sta-utils.opposedRoll.factorPermission"));
    }
    const next = setOpposedRollExternalFactors(
      current,
      payload.role,
      payload.externalFactors,
    );
    await updateChallengeMessage(message, next);
    return next;
  });
}

export async function resolveOpposedRollAsGM(
  messageId,
  requesterIsAllowed,
  requesterUserId = game.user.id,
) {
  return enqueueMutation(async () => {
    const message = game.messages.get(messageId);
    const current = message?.getFlag(MODULE_ID, FLAG_KEY);
    if (!current) throw new Error(t("sta-utils.opposedRoll.rollMissing"));
    if (current.status === "resolved") return current;
    if (!requesterIsAllowed && current.createdByUserId !== requesterUserId) {
      throw new Error(t("sta-utils.opposedRoll.cannotResolve"));
    }
    const next = resolveOpposedRoll(current);
    await updateChallengeMessage(message, next);
    await postOpposedRollResolution(next);
    return next;
  });
}

export async function deleteOpposedRollAsGM(
  messageId,
  requesterIsAllowed,
  requesterUserId,
) {
  return enqueueMutation(async () => {
    const message = game.messages.get(messageId);
    const state = message?.getFlag(MODULE_ID, FLAG_KEY);
    if (!state) throw new Error(t("sta-utils.opposedRoll.rollMissing"));
    if (!requesterIsAllowed && state.createdByUserId !== requesterUserId) {
      throw new Error(t("sta-utils.opposedRoll.cannotDelete"));
    }

    const related = game.messages.contents.filter(
      (candidate) =>
        candidate.getFlag(MODULE_ID, "opposedRollResolution")?.opposedRollId ===
        state.id,
    );
    for (const resolutionMessage of related) {
      await resolutionMessage.delete();
    }
    await message.delete();
    return messageId;
  });
}

async function postOpposedRollResolution(state) {
  const resolution = state.resolution;
  const activeWins = resolution.winner === OPPOSED_ROLL_ROLE.ACTIVE;
  const reactivePrimary =
    state.participants.find(
      (participant) =>
        participant.role === OPPOSED_ROLL_ROLE.REACTIVE &&
        participant.userId === state.createdByUserId &&
        !participant.sourceId,
    ) ??
    state.participants.find(
      (participant) => participant.role === OPPOSED_ROLL_ROLE.REACTIVE,
    );
  const activePrimary =
    state.participants.find(
      (participant) =>
        participant.role === OPPOSED_ROLL_ROLE.ACTIVE &&
        !participant.sourceId &&
        Number(participant.result?.diceCount) > 1,
    ) ??
    state.participants.find(
      (participant) =>
        participant.role === OPPOSED_ROLL_ROLE.ACTIVE &&
        !participant.sourceId,
    );
  const content = await foundry.applications.handlebars.renderTemplate(
    RESOLUTION_TEMPLATE,
    {
      title: state.title,
      reactive: resolution.reactive,
      active: resolution.active,
      reactiveBreakdown: buildResolutionBreakdown(state, OPPOSED_ROLL_ROLE.REACTIVE),
      activeBreakdown: buildResolutionBreakdown(state, OPPOSED_ROLL_ROLE.ACTIVE),
      reactiveName:
        reactivePrimary?.actorName ?? t("sta-utils.opposedRoll.reactiveSide"),
      activeName:
        activePrimary?.actorName ?? t("sta-utils.opposedRoll.activeSide"),
      winnerLabel: activeWins
        ? t("sta-utils.opposedRoll.activeWins")
        : t("sta-utils.opposedRoll.reactiveWins"),
      labels: {
        resolved: t("sta-utils.opposedRoll.statusResolved"),
        breakdown: t("sta-utils.opposedRoll.resultBreakdown"),
        participants: t("sta-utils.opposedRoll.resultSources"),
        negativeTraits: t("sta-utils.opposedRoll.negativeTraits"),
        removed: t("sta-utils.opposedRoll.successesRemoved"),
        finalTotal: t("sta-utils.opposedRoll.finalSuccessTotal"),
        none: t("sta-utils.opposedRoll.noNegativeTraits"),
      },
    },
  );
  await ChatMessage.create({
    content,
    speaker: { alias: t("sta-utils.opposedRoll.dialogTitle") },
    flags: {
      [MODULE_ID]: {
        opposedRollResolution: {
          opposedRollId: state.id,
          winner: resolution.winner,
        },
      },
    },
  });
}

function buildResolutionBreakdown(state, role) {
  const factors = getOpposedRollSideFactors(state, role);
  const participants = state.participants
    .filter(
      (participant) => participant.role === role && participant.result,
    )
    .map((participant) => ({
      name: participant.actorName,
      successes: Math.max(
        0,
        Math.floor(Number(participant.result.successes) || 0),
      ),
    }));
  const rolledSuccesses = participants.reduce(
    (total, participant) => total + participant.successes,
    0,
  );
  const factorPotency = factors.reduce(
    (total, factor) => total + Math.max(0, Number(factor.potency) || 0),
    0,
  );
  return {
    participants,
    factors,
    rolledSuccesses,
    factorPotency,
    finalSuccesses: Math.max(0, rolledSuccesses - factorPotency),
  };
}

function enqueueMutation(action) {
  const operation = mutationQueue.then(action, action);
  mutationQueue = operation.catch(() => {});
  return operation;
}

function canRollActor(actor, userId) {
  const user = game.users.get(userId);
  if (!user) return false;
  const observersCanRoll = (() => {
    try {
      return Boolean(game.settings.get("sta", "observersCanRoll"));
    } catch {
      return false;
    }
  })();
  const level = observersCanRoll
    ? CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER
    : CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER;
  return actor.testUserPermission(user, level);
}

async function updateChallengeMessage(message, state) {
  await message.update({
    content: await renderOpposedRollCard(state),
    [`flags.${MODULE_ID}.${FLAG_KEY}`]: state,
  });
}

async function renderOpposedRollCard(state) {
  const difficulty = getOpposedRollDifficulty(state);
  const readiness = getOpposedRollReadiness(state);
  const initiator =
    state.participants.find(
      (participant) =>
        participant.userId === state.createdByUserId && !participant.sourceId,
    ) ?? state.participants[0];
  return foundry.applications.handlebars.renderTemplate(TEMPLATE, {
    title: state.title,
    initiatorName: initiator?.actorName ?? state.createdByUserName,
    statusLabel:
      state.status === "resolved"
        ? t("sta-utils.opposedRoll.statusResolved")
        : t("sta-utils.opposedRoll.statusOpen"),
    difficulty,
    hasDifficulty: difficulty !== null,
    ready: readiness.ready,
    resolved: state.status === "resolved",
    labels: {
      versus: t("sta-utils.opposedRoll.versus"),
      join: t("sta-utils.opposedRoll.join"),
      difficulty: t("sta-utils.opposedRoll.difficulty"),
      waiting: t("sta-utils.opposedRoll.waiting"),
      open: t("sta-utils.opposedRoll.open"),
      deleteRoll: t("sta-utils.opposedRoll.deleteRoll"),
    },
  });
}

export function installOpposedRollChatHook() {
  _installDelegatedChatHandler();
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const state = message.getFlag(MODULE_ID, FLAG_KEY);
    if (!state) return;
    const root = html instanceof HTMLElement ? html : html?.[0] ?? html;
    if (!root?.querySelector) return;

    const deleteButton = root.querySelector("[data-opposed-action='delete']");
    if (deleteButton && !canDeleteOpposedRoll(state)) {
      deleteButton.remove();
    }
    root.querySelectorAll("[data-opposed-action]").forEach((button) => {
      button.dataset.opposedMessageId = message.id;
    });
  });
}

function _installDelegatedChatHandler() {
  if (_chatClickHandlerInstalled) return;
  _chatClickHandlerInstalled = true;
  document.addEventListener("click", async (event) => {
    const button = event.target?.closest?.("[data-opposed-action]");
    if (!button) return;

    const messageId =
      button.dataset.opposedMessageId ??
      button.closest?.("[data-message-id]")?.dataset.messageId ??
      button.closest?.(".message")?.dataset.messageId;
    if (!messageId) {
      console.warn(`${MODULE_ID} | Opposed roll chat action missing message ID`);
      return;
    }

    const action = button.dataset.opposedAction;
    if (action !== "open" && action !== "join" && action !== "delete") return;
    event.preventDefault();
    event.stopPropagation();

    const message = game.messages.get(messageId);
    const state = message?.getFlag(MODULE_ID, FLAG_KEY);
    if (!state) return;

    button.disabled = true;
    try {
      if (action === "delete") {
        if (!canDeleteOpposedRoll(state)) return;
        if (!(await confirmOpposedRollDeletion(state.title))) return;
        await deleteOpposedRollChallenge(messageId);
        return;
      }

      const { openOpposedRollDialog } =
        await import("./opposed-roll-dialog.mjs");
      openOpposedRollDialog({ messageId, mode: "join" });
    } catch (error) {
      console.error(`${MODULE_ID} | Opposed roll chat action failed`, error);
      ui.notifications.error(error.message);
    } finally {
      button.disabled = false;
    }
  });
}

export async function confirmOpposedRollDeletion(title) {
  const content = `<p>${foundry.utils.escapeHTML(
    game.i18n.format("sta-utils.opposedRoll.deleteConfirmText", {
      title,
    }),
  )}</p>`;
  if (foundry.applications?.api?.DialogV2?.confirm) {
    return Boolean(
      await foundry.applications.api.DialogV2.confirm({
        window: { title: t("sta-utils.opposedRoll.deleteTitle") },
        content,
      }),
    );
  }
  return Boolean(
    await Dialog.confirm({
      title: t("sta-utils.opposedRoll.deleteTitle"),
      content,
    }),
  );
}

