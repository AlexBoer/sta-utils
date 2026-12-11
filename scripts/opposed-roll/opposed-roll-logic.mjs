export const OPPOSED_ROLL_ROLE = Object.freeze({
  ACTIVE: "active",
  REACTIVE: "reactive",
});

function toNonNegativeInteger(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : 0;
}

function toPotency(value) {
  return Math.max(1, Math.min(5, toNonNegativeInteger(value) || 1));
}

export function normalizeExternalFactors(factors) {
  if (Array.isArray(factors)) {
    return factors
      .map((factor) => {
        if (typeof factor === "string") {
          const label = factor.trim();
          return label ? { label, potency: 1, traitUuid: null } : null;
        }
        const label = factor?.label?.trim();
        return label
          ? {
              label,
              potency: toPotency(factor.potency),
              traitUuid: factor.traitUuid || null,
            }
          : null;
      })
      .filter(Boolean);
  }
  const count = toNonNegativeInteger(factors);
  return Array.from({ length: count }, (_, index) => ({
    label: `External factor ${index + 1}`,
    potency: 1,
    traitUuid: null,
  }));
}

export function getExternalFactorPotency(participant) {
  return normalizeExternalFactors(participant?.externalFactors).reduce(
    (total, factor) => total + factor.potency,
    0,
  );
}

export function getOpposedRollSideFactors(state, role) {
  const explicit = state?.sideFactors?.[role];
  const explicitFactors = normalizeExternalFactors(explicit);
  if (explicit !== undefined) return explicitFactors;

  return state.participants
    .filter((participant) => participant.role === role)
    .flatMap((participant) =>
      normalizeExternalFactors(participant.externalFactors),
    );
}

export function getOpposedRollFactorPotency(state, role) {
  return getOpposedRollSideFactors(state, role).reduce(
    (total, factor) => total + factor.potency,
    0,
  );
}

export function canRollForOpposedRoll({ userId, actorId, participants }) {
  return !participants.some(
    (participant) =>
      participant.userId === userId &&
      participant.actorId === actorId &&
      participant.result,
  );
}

export function addOpposedRollParticipant(state, participant) {
  if (state.status === "resolved") {
    throw new Error("Cannot join a resolved opposed roll.");
  }
  if (
    ![OPPOSED_ROLL_ROLE.ACTIVE, OPPOSED_ROLL_ROLE.REACTIVE].includes(
      participant.role,
    )
  ) {
    throw new Error("An opposed roll participant must have a valid role.");
  }

  const existing = state.participants.find(
    (entry) =>
      entry.userId === participant.userId &&
      entry.actorId === participant.actorId &&
      (entry.sourceId ?? null) === (participant.sourceId ?? null),
  );
  if (existing) {
    if (existing.result) {
      return {
        state,
        participantId: existing.id,
        participant: existing,
      };
    }
    const updated = {
      ...existing,
      role: participant.role,
      externalFactors: [],
    };
    return {
      state: {
        ...state,
        participants: state.participants.map((entry) =>
          entry.id === existing.id ? updated : entry,
        ),
      },
      participantId: existing.id,
      participant: updated,
    };
  }

  const next = {
    ...participant,
    externalFactors: [],
    result: null,
  };
  return {
    state: {
      ...state,
      participants: [...state.participants, next],
    },
    participantId: next.id,
    participant: next,
  };
}

export function submitOpposedRollResult(state, participantId, result) {
  const participant = state.participants.find(
    (entry) => entry.id === participantId,
  );
  if (!participant) throw new Error("Opposed roll participant was not found.");
  if (state.status === "resolved") {
    throw new Error("Cannot submit a result to a resolved opposed roll.");
  }
  if (participant.result && !result.overwrite) {
    throw new Error("This actor has already submitted an opposed roll result.");
  }

  return {
    ...state,
    participants: state.participants.map((entry) =>
      entry.id === participantId
        ? {
            ...entry,
            result: {
              successes: toNonNegativeInteger(result.successes),
              complications: toNonNegativeInteger(result.complications),
              rollMessageId: result.rollMessageId ?? null,
              source: result.source ?? participant.result?.source ?? "roll",
              diceCount:
                toNonNegativeInteger(result.diceCount) ||
                toNonNegativeInteger(participant.result?.diceCount),
              submittedAt: Date.now(),
            },
          }
        : entry,
    ),
  };
}

export function setOpposedRollExternalFactors(
  state,
  roleOrParticipantId,
  externalFactors,
) {
  const role = [OPPOSED_ROLL_ROLE.ACTIVE, OPPOSED_ROLL_ROLE.REACTIVE].includes(
    roleOrParticipantId,
  )
    ? roleOrParticipantId
    : state.participants.find((entry) => entry.id === roleOrParticipantId)?.role;
  if (!role) throw new Error("Opposed roll side was not found.");
  if (state.status === "resolved") {
    throw new Error("Cannot edit factors on a resolved opposed roll.");
  }
  return {
    ...state,
    sideFactors: {
      reactive: getOpposedRollSideFactors(state, OPPOSED_ROLL_ROLE.REACTIVE),
      active: getOpposedRollSideFactors(state, OPPOSED_ROLL_ROLE.ACTIVE),
      [role]: normalizeExternalFactors(externalFactors),
    },
  };
}

export function getOpposedRollDifficulty(state) {
  return getOpposedRollSideTotals(state).reactive.successes;
}

export function getOpposedRollSideTotals(state) {
  const summarize = (role) => {
    const participants = state.participants.filter(
      (participant) => participant.role === role,
    );
    const completed = participants.filter((participant) => participant.result);
    const rolledSuccesses = completed.reduce(
      (total, participant) =>
        total + toNonNegativeInteger(participant.result.successes),
      0,
    );
    const factorPotency = getOpposedRollFactorPotency(state, role);
    return {
      participants: participants.length,
      completed: completed.length,
      rolledSuccesses,
      factorPotency: Math.max(0, factorPotency),
      successes:
        completed.length === 0
          ? null
          : Math.max(0, rolledSuccesses - factorPotency),
    };
  };
  return {
    reactive: summarize(OPPOSED_ROLL_ROLE.REACTIVE),
    active: summarize(OPPOSED_ROLL_ROLE.ACTIVE),
  };
}

export function getOpposedRollReadiness(state) {
  const pending = state.participants.filter((participant) => !participant.result);
  const hasReactive = state.participants.some(
    (participant) => participant.role === OPPOSED_ROLL_ROLE.REACTIVE,
  );
  const hasActive = state.participants.some(
    (participant) => participant.role === OPPOSED_ROLL_ROLE.ACTIVE,
  );
  return {
    ready: pending.length === 0 && hasReactive && hasActive,
    pendingCount: pending.length,
    hasReactive,
    hasActive,
  };
}

export function resolveOpposedRoll(state) {
  const readiness = getOpposedRollReadiness(state);
  if (!readiness.ready) {
    throw new Error("Every participant must roll on both opposing sides first.");
  }

  const totals = getOpposedRollSideTotals(state);
  const activeWins = totals.active.successes >= totals.reactive.successes;
  const margin = Math.abs(totals.active.successes - totals.reactive.successes);

  return {
    ...state,
    status: "resolved",
    resolvedAt: Date.now(),
    resolution: {
      reactive: totals.reactive,
      active: totals.active,
      winner: activeWins
        ? OPPOSED_ROLL_ROLE.ACTIVE
        : OPPOSED_ROLL_ROLE.REACTIVE,
      margin,
    },
  };
}

