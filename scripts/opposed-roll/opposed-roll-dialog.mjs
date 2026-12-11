import { MODULE_ID } from "../core/constants.mjs";
import { t } from "../core/i18n.mjs";
import {
  canRollForOpposedRoll,
  getOpposedRollDifficulty,
  getOpposedRollReadiness,
  getOpposedRollSideFactors,
  getOpposedRollSideTotals,
  normalizeExternalFactors,
  OPPOSED_ROLL_ROLE,
} from "./opposed-roll-logic.mjs";
import {
  canResolveOpposedRoll,
  canDeleteOpposedRoll,
  confirmOpposedRollDeletion,
  createOpposedRoll,
  deleteOpposedRollChallenge,
  getOpenOpposedRolls,
  getOpposedRollState,
  joinOpposedRoll,
  resolveOpposedRollChallenge,
  updateOpposedRollResult,
  updateOpposedRollExternalFactors,
} from "./opposed-roll-state.mjs";
import { openOpposedRollTraitPicker } from "./trait-picker-dialog.mjs";

const Base = foundry.applications.api.HandlebarsApplicationMixin(
  foundry.applications.api.ApplicationV2,
);

let currentDialog = null;

export class OpposedRollDialog extends Base {
  constructor(options = {}) {
    const { initialMessageId = null, initialMode = "new", ...appOptions } =
      options;
    super(appOptions);
    this.mode = initialMode;
    this.messageId = initialMessageId;
    this.taskTitle = "";
    this.actorId = null;
    this.role = OPPOSED_ROLL_ROLE.REACTIVE;
    this.externalFactors = [];
    this.externalFactorDraft = "";
    this.externalFactorPotency = 1;
    this.externalTraitUuid = "";
    this.participantFactorDrafts = new Map();
    this.participantFactorPotencies = new Map();
    this.participantTraitUuids = new Map();
    this.manualSuccesses = 0;
    this.manualComplications = 0;
    this.participantSuccessDrafts = new Map();
    this.participantComplicationDrafts = new Map();
    this.cachedChallengeState = null;
    this.busy = false;
  }

  static DEFAULT_OPTIONS = {
    id: `${MODULE_ID}-opposed-roll-dialog`,
    window: {
      title: "sta-utils.opposedRoll.dialogTitle",
      resizable: false,
    },
    classes: ["sta-utils", "sta-roll-request-dialog", "sta-opposed-roll-dialog"],
    position: { width: 920, height: "auto" },
  };

  static PARTS = {
    main: {
      template: `modules/${MODULE_ID}/templates/opposed-roll-dialog.hbs`,
    },
  };

  async _prepareContext() {
    const actors = getAvailableActors();
    const challenges = getOpenOpposedRolls();
    const [sceneTraits, worldTraits] = await Promise.all([
      Promise.resolve(game.staUtils?.getSceneTraitItems?.() ?? []),
      Promise.resolve(game.staUtils?.getWorldTraitItems?.() ?? []),
    ]);
    const traitOptions = [
      ...sceneTraits.map((item) =>
        prepareTraitOption(item, t("sta-utils.opposedRoll.sceneTrait")),
      ),
      ...worldTraits.map((item) =>
        prepareTraitOption(item, t("sta-utils.opposedRoll.campaignTrait")),
      ),
    ].filter(
      (option, index, options) =>
        options.findIndex(
          (candidate) =>
            candidate.name.toLocaleLowerCase() ===
            option.name.toLocaleLowerCase(),
        ) === index,
    );
    if (!this.actorId || !actors.some((actor) => actor.id === this.actorId)) {
      this.actorId = actors[0]?.id ?? null;
    }
    const liveSelectedState = this.messageId
      ? getOpposedRollState(this.messageId)
      : null;
    const cachedSelectedState =
      this.cachedChallengeState?.messageId === this.messageId
        ? this.cachedChallengeState.state
        : null;
    if (this.messageId && !liveSelectedState && !cachedSelectedState) {
      this.messageId = challenges[0]?.message.id ?? null;
    }
    if (!this.messageId) this.messageId = challenges[0]?.message.id ?? null;
    const selectedState =
      (this.messageId ? getOpposedRollState(this.messageId) : null) ??
      (this.cachedChallengeState?.messageId === this.messageId
        ? this.cachedChallengeState.state
        : null);
    const sideTotals = selectedState
      ? getOpposedRollSideTotals(selectedState)
      : null;
    const labels = localizedLabels();
    const prepareParticipant = (participant) => {
      const rawSuccesses = participant.result?.successes ?? null;
      return {
        ...participant,
        labels,
        roleLabel:
          participant.role === OPPOSED_ROLL_ROLE.REACTIVE
            ? t("sta-utils.opposedRoll.reactiveShort")
            : t("sta-utils.opposedRoll.activeShort"),
        resultLabel: participant.result
          ? `${rawSuccesses} ${t("sta-utils.opposedRoll.successes")}`
          : t("sta-utils.opposedRoll.notRolled"),
        rawSuccesses,
        canEditResult:
          selectedState.status !== "resolved" &&
          (game.user.isGM || participant.userId === game.user.id),
        successDraft:
          this.participantSuccessDrafts.get(participant.id) ??
          participant.result?.successes ??
          0,
        complicationDraft:
          this.participantComplicationDrafts.get(participant.id) ??
          participant.result?.complications ??
          0,
      };
    };
    const prepareSide = (role, label) => {
      const participants = selectedState.participants.filter(
        (participant) => participant.role === role,
      );
      return {
        role,
        label,
        labels,
        total: sideTotals[role],
        participants: participants.map(prepareParticipant),
        factors: getOpposedRollSideFactors(selectedState, role).map(
          (factor, index) => ({ ...factor, index }),
        ),
        canEditFactors:
          selectedState.status !== "resolved" &&
          (game.user.isGM ||
            participants.some(
              (participant) => participant.userId === game.user.id,
            )),
        traitOptions,
      };
    };

    return {
      modeNew: this.mode === "new",
      modeJoin: this.mode === "join",
      showRollForm:
        this.mode === "new" || selectedState?.status !== "resolved",
      busy: this.busy,
      actors,
      selectedActorId: this.actorId ?? "",
      title: this.taskTitle,
      roleReactive: this.role === OPPOSED_ROLL_ROLE.REACTIVE,
      roleActive: this.role === OPPOSED_ROLL_ROLE.ACTIVE,
      externalFactors: this.externalFactors.map((factor) => ({
        ...factor,
        potencyLabel: factor.potency,
      })),
      externalFactorDraft: this.externalFactorDraft,
      externalFactorPotency: this.externalFactorPotency,
      traitOptions,
      selectedTraitUuid: this.externalTraitUuid,
      potencyOptions: [1, 2, 3, 4, 5],
      challenges: challenges.map(({ message, state }) => ({
        id: message.id,
        label: `${state.title} — ${state.participants.length} ${t("sta-utils.opposedRoll.participantsShort")}`,
        selected: message.id === this.messageId,
      })),
      noChallenges: challenges.length === 0 && !selectedState,
      showChallengePicker: challenges.length > 0,
      selectedChallenge: selectedState
        ? {
            title: selectedState.title,
            statusResolved: selectedState.status === "resolved",
            createdBy: selectedState.createdByUserName,
            difficulty: getOpposedRollDifficulty(selectedState),
            hasDifficulty: getOpposedRollDifficulty(selectedState) !== null,
            sideGroups: [
              prepareSide(
                OPPOSED_ROLL_ROLE.REACTIVE,
                t("sta-utils.opposedRoll.reactiveSide"),
              ),
              prepareSide(
                OPPOSED_ROLL_ROLE.ACTIVE,
                t("sta-utils.opposedRoll.activeSide"),
              ),
            ],
            canResolve:
              canResolveOpposedRoll(selectedState) &&
              getOpposedRollReadiness(selectedState).ready,
            canDelete: canDeleteOpposedRoll(selectedState),
          }
        : null,
      canCreateRoll: true,
      manualSuccesses: this.manualSuccesses,
      manualComplications: this.manualComplications,
      canRollSelected:
        Boolean(
          selectedState &&
            selectedState.status !== "resolved" &&
            this.actorId,
        ) &&
        canRollForOpposedRoll({
          userId: game.user.id,
          actorId: this.actorId,
          participants: selectedState.participants,
        }) &&
        (this.role === OPPOSED_ROLL_ROLE.REACTIVE ||
          selectedState.participants.some(
            (participant) =>
              participant.role === OPPOSED_ROLL_ROLE.REACTIVE &&
              participant.result,
          )),
      labels,
    };
  }

  _attachPartListeners(partId, root) {
    super._attachPartListeners?.(partId, root);
    if (partId !== "main") return;

    root.querySelectorAll("[data-opposed-mode]").forEach((button) => {
      button.addEventListener("click", async (event) => {
        event.preventDefault();
        this.mode = button.dataset.opposedMode;
        await this.render({ force: true });
      });
    });
    root    .querySelectorAll("[data-factor-potency]").forEach((input) => {
      input.addEventListener("change", () => {
        this.participantFactorPotencies.set(
          input.dataset.sideRole,
          normalizePotency(input.value),
        );
      });
    });
    root.querySelector('[name="actorId"]')?.addEventListener(
      "change",
      async (event) => {
        this.actorId = event.target.value || null;
        await this.render({ force: true });
      },
    );
    root.querySelector('[name="messageId"]')?.addEventListener(
      "change",
      async (event) => {
        this.messageId = event.target.value || null;
        await this.render({ force: true });
      },
    );
    root.querySelector('[name="title"]')?.addEventListener("input", (event) => {
      this.taskTitle = event.target.value;
    });
    root.querySelectorAll('[name="role"]').forEach((input) => {
      input.addEventListener("change", (event) => {
        this.role = event.target.value;
        this.render({ force: true });
      });
    });
    root
      .querySelector('[name="externalFactorDraft"]')
      ?.addEventListener("input", (event) => {
        this.externalFactorDraft = event.target.value;
      });
    root
      .querySelector('[name="externalFactorPotency"]')
      ?.addEventListener("change", (event) => {
        this.externalFactorPotency = normalizePotency(event.target.value);
      });
    root
      .querySelector('[name="externalTraitUuid"]')
      ?.addEventListener("change", (event) => {
        this.externalTraitUuid = event.target.value;
      });
    root
      .querySelector("[data-action='add-external-factor']")
      ?.addEventListener("click", (event) => {
        event.preventDefault();
        this.addExternalFactor();
      });
    root
      .querySelector("[data-action='add-external-trait']")
      ?.addEventListener("click", (event) => {
        event.preventDefault();
        this.addExternalTrait();
      });
    root.querySelectorAll("[data-action='remove-external-factor']").forEach(
      (button) => {
        button.addEventListener("click", (event) => {
          event.preventDefault();
          this.externalFactors.splice(Number(button.dataset.index), 1);
          this.render({ force: true });
        });
      },
    );
    root
      .querySelectorAll("[data-action='add-participant-trait']")
      .forEach((button) => {
        button.addEventListener("click", (event) => {
          event.preventDefault();
          this.openTraitPicker(button.dataset.sideRole);
        });
      });
    root
      .querySelectorAll("[data-action='remove-participant-factor']")
      .forEach((button) => {
        button.addEventListener("click", (event) => {
          event.preventDefault();
          this.removeParticipantFactor(
            button.dataset.sideRole,
            Number(button.dataset.index),
          );
        });
      });
    root
      .querySelector("[data-action='create-and-roll']")
      ?.addEventListener("click", (event) => {
        event.preventDefault();
        this.createAndRoll();
      });
    root
      .querySelector("[data-action='join-and-roll']")
      ?.addEventListener("click", (event) => {
        event.preventDefault();
        this.joinAndRoll();
      });
    root
      .querySelector("[data-action='resolve']")
      ?.addEventListener("click", (event) => {
        event.preventDefault();
        this.resolve();
      });
    root
      .querySelector('[name="manualSuccesses"]')
      ?.addEventListener("change", (event) => {
        this.manualSuccesses = nonNegativeInteger(event.target.value);
      });
    root
      .querySelector('[name="manualComplications"]')
      ?.addEventListener("change", (event) => {
        this.manualComplications = nonNegativeInteger(event.target.value);
      });
    root
      .querySelector("[data-action='manual-submit']")
      ?.addEventListener("click", (event) => {
        event.preventDefault();
        this.manualSubmit();
      });
    root
      .querySelectorAll("[data-participant-success]")
      .forEach((input) => {
        input.addEventListener("input", () => {
          this.participantSuccessDrafts.set(
            input.dataset.participantId,
            nonNegativeInteger(input.value),
          );
        });
      });
    root
      .querySelectorAll("[data-participant-complications]")
      .forEach((input) => {
        input.addEventListener("input", () => {
          this.participantComplicationDrafts.set(
            input.dataset.participantId,
            nonNegativeInteger(input.value),
          );
        });
      });
    root
      .querySelectorAll("[data-action='update-result']")
      .forEach((button) => {
        button.addEventListener("click", (event) => {
          event.preventDefault();
          this.updateParticipantResult(button.dataset.participantId);
        });
      });
    root
      .querySelector("[data-action='delete']")
      ?.addEventListener("click", (event) => {
        event.preventDefault();
        this.deleteSelected();
      });
    root.querySelector("[data-action='cancel']")?.addEventListener(
      "click",
      async (event) => {
        event.preventDefault();
        await this.close();
      },
    );
  }

  async createAndRoll() {
    if (!(await this.validateActor())) return;
    await this.withBusy(async () => {
      const result = await this.rollSelectedActor();
      if (!result) return;
      const rollResult = toSerializableRollResult(result);
      const joined = await createOpposedRoll({
        title: this.taskTitle,
        actorId: this.actorId,
        userId: game.user.id,
        userName: game.user.name,
        role: OPPOSED_ROLL_ROLE.REACTIVE,
        externalFactors: [],
        result: rollResult,
      });
      const submissions = [
        { participantId: joined.participantId, resultKey: "crew" },
      ];
      let finalState = joined.state;
      if (result.assist?.starship) {
        const shipJoined = await joinOpposedRoll({
          messageId: joined.messageId,
          actorId: result.assist.starship.id,
          userId: game.user.id,
          userName: game.user.name,
          sourceId: joined.participantId,
          role: OPPOSED_ROLL_ROLE.REACTIVE,
          externalFactors: [],
          result: {
            successes: result.assist.shipSuccesses,
            complications: result.assist.shipComplications,
            rollMessageId: result.chatMessage.id,
          },
        });
        submissions.push({
          participantId: shipJoined.participantId,
          resultKey: "ship",
        });
        finalState = shipJoined.state;
      }
      await this.linkRollMessageSafely(
        joined,
        result.chatMessage,
        submissions,
      );
      ui.notifications.info(t("sta-utils.opposedRoll.resultSubmitted"));
      this.messageId = joined.messageId;
      this.cachedChallengeState = {
        messageId: joined.messageId,
        state: finalState,
      };
      this.externalFactors = [];
      this.externalFactorDraft = "";
      this.mode = "join";
      await this.render({ force: true });
    });
  }

  async joinAndRoll() {
    if (!(await this.validateActor()) || !this.messageId) return;
    await this.withBusy(async () => {
      const result = await this.rollSelectedActor();
      if (!result) return;
      const rollResult = toSerializableRollResult(result);
      const joined = await joinOpposedRoll({
        messageId: this.messageId,
        actorId: this.actorId,
        userId: game.user.id,
        userName: game.user.name,
        role: this.role,
        externalFactors: [],
        result: rollResult,
      });
      const submissions = [
        { participantId: joined.participantId, resultKey: "crew" },
      ];
      let finalState = joined.state;
      if (result.assist?.starship) {
        const shipJoined = await joinOpposedRoll({
          messageId: joined.messageId,
          actorId: result.assist.starship.id,
          userId: game.user.id,
          userName: game.user.name,
          sourceId: joined.participantId,
          role: this.role,
          externalFactors: [],
          result: {
            successes: result.assist.shipSuccesses,
            complications: result.assist.shipComplications,
            rollMessageId: result.chatMessage.id,
          },
        });
        submissions.push({
          participantId: shipJoined.participantId,
          resultKey: "ship",
        });
        finalState = shipJoined.state;
      }
      await this.linkRollMessageSafely(
        joined,
        result.chatMessage,
        submissions,
      );
      ui.notifications.info(t("sta-utils.opposedRoll.resultSubmitted"));
      this.cachedChallengeState = {
        messageId: joined.messageId,
        state: finalState,
      };
      this.externalFactors = [];
      this.externalFactorDraft = "";
      await this.render({ force: true });
    });
  }

  async rollSelectedActor() {
    const actor = game.actors.get(this.actorId);
    const dialog = await game.staUtils?.dicePool?.showDialog?.({ actor });
    if (!dialog) {
      ui.notifications.info(t("sta-utils.opposedRoll.rollCancelled"));
      await this.render({ force: true });
      return;
    }

    const captured = await game.staUtils.dicePool.executeRoll(dialog.taskData, {
      isShipAssist: dialog.isShipAssist,
      actor,
      starship: dialog.starship,
      captureResult: true,
    });
    if (!captured?.rollData || !captured.chatMessage) {
      throw new Error(t("sta-utils.opposedRoll.rollCaptureFailed"));
    }

    return {
      successes: captured.assist?.crewSuccesses ?? captured.rollData.success,
      complications: captured.rollData.complication,
      rollMessageId: captured.chatMessage.id,
      chatMessage: captured.chatMessage,
      assist: captured.assist,
      diceCount:
        Number(captured.rollData.dicePool) ||
        2,
    };
  }

  async linkRollMessage(joined, chatMessage, submissions = null) {
    const actor = game.actors.get(this.actorId);
    await chatMessage.update({ speaker: ChatMessage.getSpeaker({ actor }) });
    await chatMessage.setFlag(MODULE_ID, "opposedRollSubmission", {
      messageId: joined.messageId,
      participantId: joined.participantId,
      submissions,
    });
  }

  async linkRollMessageSafely(joined, chatMessage, submissions = null) {
    try {
      await this.linkRollMessage(joined, chatMessage, submissions);
    } catch (error) {
      console.warn(`${MODULE_ID} | Opposed roll chat link failed`, error);
      ui.notifications.warn(t("sta-utils.opposedRoll.rollLinkFailed"));
    }
  }

  async resolve() {
    if (!this.messageId) return;
    await this.withBusy(async () => {
      const state = await resolveOpposedRollChallenge(this.messageId);
      this.cachedChallengeState = {
        messageId: this.messageId,
        state,
      };
      ui.notifications.info(t("sta-utils.opposedRoll.resolved"));
    });
  }

  async manualSubmit() {
    if (!(await this.validateActor())) return;
    await this.withBusy(async () => {
      const result = {
        successes: this.manualSuccesses,
        complications: this.manualComplications,
        rollMessageId: null,
        source: "manual",
      };
      const payload = {
        actorId: this.actorId,
        userId: game.user.id,
        userName: game.user.name,
        role:
          this.mode === "new"
            ? OPPOSED_ROLL_ROLE.REACTIVE
            : this.role,
        externalFactors: [],
        result,
      };
      const joined =
        this.mode === "new"
          ? await createOpposedRoll({
              ...payload,
              title: this.taskTitle,
            })
          : await joinOpposedRoll({
              ...payload,
              messageId: this.messageId,
            });
      this.messageId = joined.messageId;
      this.cachedChallengeState = {
        messageId: joined.messageId,
        state: joined.state,
      };
      this.mode = "join";
      ui.notifications.info(t("sta-utils.opposedRoll.manualSubmitted"));
      await this.render({ force: true });
    });
  }

  async updateParticipantResult(participantId) {
    await this.withBusy(async () => {
      const participant = getOpposedRollState(this.messageId)?.participants.find(
        (entry) => entry.id === participantId,
      );
      if (!participant) throw new Error(t("sta-utils.opposedRoll.rollMissing"));
      const state = await updateOpposedRollResult({
        messageId: this.messageId,
        participantId,
        userId: game.user.id,
        result: {
          successes:
            this.participantSuccessDrafts.get(participantId) ??
            participant.result?.successes ??
            0,
          complications:
            this.participantComplicationDrafts.get(participantId) ??
            participant.result?.complications ??
            0,
          rollMessageId: participant.result?.rollMessageId ?? null,
          source: "manual-adjustment",
        },
      });
      this.cachedChallengeState = { messageId: this.messageId, state };
      ui.notifications.info(t("sta-utils.opposedRoll.resultUpdated"));
    });
  }

  async deleteSelected() {
    if (!this.messageId) return;
    const state = getOpposedRollState(this.messageId);
    if (!state || !(await confirmOpposedRollDeletion(state.title))) return;
    await this.withBusy(async () => {
      await deleteOpposedRollChallenge(this.messageId);
      this.messageId = null;
      this.cachedChallengeState = null;
      this.mode = "new";
      ui.notifications.info(t("sta-utils.opposedRoll.deleted"));
      await this.render({ force: true });
    });
  }

  async addExternalFactor() {
    const label = this.externalFactorDraft.trim();
    if (!label) return;
    this.externalFactors.push({
      label,
      potency: this.externalFactorPotency,
      traitUuid: null,
    });
    this.externalFactorDraft = "";
    this.externalFactorPotency = 1;
    await this.render({ force: true });
  }

  async addExternalTrait() {
    const trait = await getTraitByUuid(this.externalTraitUuid);
    if (!trait) return;
    this.externalFactors.push({
      label: trait.name,
      potency: normalizePotency(trait.system?.quantity),
      traitUuid: trait.uuid,
    });
    this.externalTraitUuid = "";
    await this.render({ force: true });
  }

  async openTraitPicker(role) {
    const traits = await getActiveTraitOptions();
    openOpposedRollTraitPicker({
      role,
      traits,
      onChoose: (trait) => this.addParticipantFactor(role, trait),
    });
  }

  async addParticipantFactor(role, chosenTrait) {
    const state =
      getOpposedRollState(this.messageId) ??
      (this.cachedChallengeState?.messageId === this.messageId
        ? this.cachedChallengeState.state
        : null);
    if (!state) return;
    const factors = [
      ...getOpposedRollSideFactors(state, role),
      chosenTrait,
    ];
    await this.saveParticipantFactors(role, factors);
  }

  async removeParticipantFactor(role, index) {
    const state =
      getOpposedRollState(this.messageId) ??
      (this.cachedChallengeState?.messageId === this.messageId
        ? this.cachedChallengeState.state
        : null);
    if (!state) return;
    const factors = getOpposedRollSideFactors(state, role);
    factors.splice(index, 1);
    await this.saveParticipantFactors(role, factors);
  }

  async saveParticipantFactors(role, externalFactors) {
    await this.withBusy(async () => {
      const state = await updateOpposedRollExternalFactors({
        messageId: this.messageId,
        role,
        userId: game.user.id,
        externalFactors,
      });
      this.cachedChallengeState = {
        messageId: this.messageId,
        state,
      };
    });
  }

  async validateActor() {
    if (this.actorId && game.actors.get(this.actorId)) return true;
    ui.notifications.warn(t("sta-utils.opposedRoll.selectActor"));
    return false;
  }

  async withBusy(action) {
    if (this.busy) return;
    this.busy = true;
    await this.render({ force: true });
    try {
      await action();
    } catch (error) {
      console.error(`${MODULE_ID} | Opposed roll failed`, error);
      ui.notifications.error(error.message);
    } finally {
      this.busy = false;
      if (this.rendered) await this.render({ force: true });
    }
  }

  async close(options = {}) {
    if (currentDialog === this) currentDialog = null;
    return super.close(options);
  }
}

const SUPPORTED_ACTOR_TYPES = new Set(["character", "starship", "smallcraft"]);

export function canUseOpposedRollActor(actor) {
  return SUPPORTED_ACTOR_TYPES.has(actor?.type);
}

function getAvailableActors() {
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
  return game.actors
    .filter(
      (actor) =>
        canUseOpposedRollActor(actor) &&
        actor.testUserPermission(game.user, level),
    )
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((actor) => ({
      id: actor.id,
      name: actor.name,
      selected: actor.id === game.user.character?.id,
    }));
}

function localizedLabels() {
  const keys = [
    "newRoll",
    "joinRoll",
    "titleLabel",
    "titlePlaceholder",
    "character",
    "role",
    "reactive",
    "active",
    "roleHint",
    "externalFactors",
    "externalFactorsHint",
    "factorPlaceholder",
    "addFactor",
    "removeFactor",
    "rawSuccesses",
    "adjustment",
    "adjustedSuccesses",
    "results",
    "noFactors",
    "activeTraits",
    "addTrait",
    "potency",
    "sceneTrait",
    "campaignTrait",
    "selectChallenge",
    "noOpenRolls",
    "participants",
    "createAndRoll",
    "joinAndRoll",
    "resolve",
    "cancel",
    "difficulty",
    "successes",
    "noResults",
    "selectPotency",
    "selectActiveTrait",
    "sideSuccesses",
    "rolledTotal",
    "traitPotency",
    "deleteRoll",
    "customFactorLabel",
    "customFactorTooltip",
    "activeTraitLabel",
    "activeTraitTooltip",
    "potencyTooltip",
    "addFactorTooltip",
    "addTraitTooltip",
    "traitFactorLabel",
    "traitInputPlaceholder",
    "traitInputTooltip",
    "traits",
    "rollParticipants",
    "manualSuccesses",
    "manualComplications",
    "submitManual",
    "rollWithCharacter",
    "manualResultSection",
    "manualResultHint",
    "editSuccesses",
    "editComplications",
    "updateResult",
  ];
  return Object.fromEntries(
    keys.map((key) => [key, t(`sta-utils.opposedRoll.${key}`)]),
  );
}

function toSerializableRollResult(result) {
  return {
    successes: result.successes,
    complications: result.complications,
    rollMessageId: result.rollMessageId,
    diceCount: result.diceCount,
  };
}

function normalizePotency(value) {
  const number = Number(value);
  return Number.isFinite(number)
    ? Math.max(1, Math.min(5, Math.floor(number)))
    : 1;
}

function nonNegativeInteger(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : 0;
}

function prepareTraitOption(item, source) {
  return {
    uuid: item.uuid,
    name: item.name,
    img: item.img ?? "icons/svg/d20-grey.svg",
    potency: normalizePotency(item.system?.quantity),
    source,
    label: item.name,
  };
}

async function getTraitByUuid(uuid) {
  if (!uuid || typeof fromUuid !== "function") return null;
  try {
    return await fromUuid(uuid);
  } catch (error) {
    console.warn(`${MODULE_ID} | Could not load opposed-roll trait`, error);
    return null;
  }

}

async function getActiveTraitOptions() {
  const [sceneTraits, worldTraits] = await Promise.all([
    Promise.resolve(game.staUtils?.getSceneTraitItems?.() ?? []),
    Promise.resolve(game.staUtils?.getWorldTraitItems?.() ?? []),
  ]);
  return [...sceneTraits, ...worldTraits]
    .map((item) =>
      prepareTraitOption(
        item,
        sceneTraits.includes(item)
          ? t("sta-utils.opposedRoll.sceneTrait")
          : t("sta-utils.opposedRoll.campaignTrait"),
      ),
    )
    .filter(
      (option, index, options) =>
        options.findIndex(
          (candidate) =>
            candidate.name.toLocaleLowerCase() ===
            option.name.toLocaleLowerCase(),
        ) === index,
    )
    .sort((left, right) => left.name.localeCompare(right.name));
}

export function openOpposedRollDialog(options = {}) {
  if (currentDialog) {
    currentDialog.close({ animate: false }).catch(() => {});
  }
  currentDialog = new OpposedRollDialog({
    initialMessageId: options.messageId ?? null,
    initialMode: options.mode ?? "new",
  });
  currentDialog.render(true);
  return currentDialog;
}

