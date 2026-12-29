import { MODULE_ID } from "./constants.mjs";

let moduleSocket = null;

export function getModuleSocket() {
  return moduleSocket;
}

/**
 * Initialize the sta-utils socketlib module and register RPCs.
 * Called during the `ready` hook (socketlib must be available by then).
 */
export function initSocket() {
  // SocketLib exposes `socketlib` (lowercase) globally in v13
  const socketlib = globalThis.socketlib;
  if (!socketlib) {
    console.error(
      `${MODULE_ID} | socketlib not found; dice pool monitor RPCs unavailable`,
    );
    return null;
  }

  moduleSocket = socketlib.registerModule(MODULE_ID);

  // --- RPC: Player -> GM (dice pool dialog state updates) ---
  moduleSocket.register("dicePoolUpdate", async (msg) => {
    if (!game.user.isGM) return;
    const { updateDicePoolMonitor } =
      await import("../dice-pool-monitor/dice-pool-monitor.mjs");
    await updateDicePoolMonitor(msg);
  });

  // --- RPC: GM -> Player (dice pool dialog value overrides) ---
  moduleSocket.register("dicePoolGMUpdate", async (msg) => {
    // This runs on the target player's client
    const { applyGMUpdate } =
      await import("../dice-pool-monitor/dice-pool-broadcast.mjs");
    applyGMUpdate(msg);
  });

  // --- RPC: Player -> GM (create trait drawing on canvas) ---
  moduleSocket.register("createTraitDrawing", async (msg) => {
    if (!game.user.isGM) return;
    const { handleCreateTraitDrawingRPC } =
      await import("../trait-tokens/trait-drawing.mjs");
    await handleCreateTraitDrawingRPC(msg);
  });

  moduleSocket.register("ensureSceneTraitsActor", async ({ sceneId }) => {
    if (!game.user.isGM) return null;
    const { ensureSceneTraitsActorAsGm } =
      await import("../trait-tokens/proxy-actor.mjs");
    const actor = await ensureSceneTraitsActorAsGm(sceneId);
    return actor?.id ?? null;
  });

  // --- RPC: Author -> All (momentum spend selection updates) ---
  moduleSocket.register("momentumSpendUpdate", async (msg) => {
    const { handleMomentumSpendUpdate } =
      await import("../momentum-spend/momentum-spend-socket.mjs");
    handleMomentumSpendUpdate(msg);
  });

  // --- RPC: Author -> All (momentum spend dialog closed) ---
  moduleSocket.register("momentumSpendClose", async (msg) => {
    const { handleMomentumSpendClose } =
      await import("../momentum-spend/momentum-spend-socket.mjs");
    handleMomentumSpendClose(msg);
  });

  // --- RPC: Any user -> GM (idempotent talent Momentum claim) ---
  moduleSocket.register("faithOfTheHeartClaim", async (msg) => {
    if (!game.user.isGM) return null;
    const { claimFaithOfTheHeartMomentum } =
      await import("../talent-automations/faith-of-the-heart.mjs");
    return claimFaithOfTheHeartMomentum(msg.messageId, msg.userId);
  });

  moduleSocket.register("veteranDeterminationClaim", async (msg) => {
    if (!game.user.isGM) return null;
    const { claimVeteranDetermination } =
      await import("../talent-automations/veteran.mjs");
    return claimVeteranDetermination(msg.messageId, msg.userId);
  });

  moduleSocket.register("untappedPotentialClaim", async (msg) => {
    if (!game.user.isGM) return null;
    const { claimUntappedPotential } =
      await import("../talent-automations/untapped-potential.mjs");
    return claimUntappedPotential(msg.messageId, msg.userId);
  });

  // --- RPC: Player -> GM (shaken choice resolution) ---
  moduleSocket.register("shakenResolve", async (msg) => {
    if (!game.user.isGM) return;
    const { performShakenResolve } = await import("../shaken/shaken.mjs");
    await performShakenResolve(msg.messageId, msg.choice);
  });

  // --- RPC: Player -> GM (roll request prompt) ---
  moduleSocket.register("rollRequestReceive", async (msg) => {
    // Only process if this message is intended for us
    if (msg.targetUserId && msg.targetUserId !== game.user.id) return;
    const { showRollPrompt } = await import("../roll-request/roll-prompt.mjs");
    showRollPrompt(msg);
  });

  if (_isOpposedRollEnabled()) {
    moduleSocket.register("opposedRollCreate", async (msg) => {
      if (!game.user.isGM) return;
      const { createOpposedRollAsGM } =
        await import("../opposed-roll/opposed-roll-state.mjs");
      return createOpposedRollAsGM(msg);
    });

    moduleSocket.register("opposedRollJoin", async (msg) => {
      if (!game.user.isGM) return;
      const { joinOpposedRollAsGM } =
        await import("../opposed-roll/opposed-roll-state.mjs");
      return joinOpposedRollAsGM(msg);
    });

    moduleSocket.register("opposedRollSubmit", async (msg) => {
      if (!game.user.isGM) return;
      const { submitOpposedRollAsGM } =
        await import("../opposed-roll/opposed-roll-state.mjs");
      return submitOpposedRollAsGM(msg);
    });

    moduleSocket.register("opposedRollResolve", async (msg) => {
      if (!game.user.isGM) return;
      const { resolveOpposedRollAsGM } =
        await import("../opposed-roll/opposed-roll-state.mjs");
      return resolveOpposedRollAsGM(msg.messageId, false, msg.userId);
    });

    moduleSocket.register("opposedRollSetFactors", async (msg) => {
      if (!game.user.isGM) return;
      const { updateOpposedRollExternalFactorsAsGM } =
        await import("../opposed-roll/opposed-roll-state.mjs");
      return updateOpposedRollExternalFactorsAsGM(msg);
    });

    moduleSocket.register("opposedRollDelete", async (msg) => {
      if (!game.user.isGM) return;
      const { deleteOpposedRollAsGM } =
        await import("../opposed-roll/opposed-roll-state.mjs");
      return deleteOpposedRollAsGM(msg.messageId, false, msg.userId);
    });

    moduleSocket.register("opposedRollUpdateResult", async (msg) => {
      if (!game.user.isGM) return;
      const { updateOpposedRollResultAsGM } =
        await import("../opposed-roll/opposed-roll-state.mjs");
      return updateOpposedRollResultAsGM(msg);
    });
  }

  // --- RPC: Player -> GM (alert status change) ---
  moduleSocket.register("setAlertStatus", async (msg) => {
    if (!game.user.isGM) return;
    const { setAlertStatus } = await import("../core/settings.mjs");
    await setAlertStatus(msg.status);
  });

  // --- RPC: Player -> GM (list item image files from folders) ---
  moduleSocket.register("listItemImageFiles", async (msg) => {
    if (!game.user.isGM) return { files: [] };
    const { listItemImagesAsGM } =
      await import("../item-image-picker/source-loader.mjs");
    return listItemImagesAsGM(msg);
  });

  return moduleSocket;
}

function _isOpposedRollEnabled() {
  try {
    return Boolean(game.settings.get(MODULE_ID, "enableOpposedRoll"));
  } catch (_) {
    return false;
  }
}
