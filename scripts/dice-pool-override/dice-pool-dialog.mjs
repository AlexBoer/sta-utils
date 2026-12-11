/**
 * Shared Dice Pool Dialog
 *
 * Centralises the dice pool dialog UI: template rendering, automations
 * section, momentum/threat helper, reserve-power checkbox injection,
 * ship-assist toggle wiring, and form-data collection.
 *
 * Both `_overriddenAttributeTest` (actor-sheet path) and the Action
 * Chooser's `buildTaskData` delegate here instead of duplicating the
 * dialog logic.
 */

import { MODULE_ID } from "../core/constants.mjs";
import { getRegisteredMiddleware } from "./dice-pool-override.mjs";

/* ------------------------------------------------------------------ */
/*  Internal helpers                                                   */
/* ------------------------------------------------------------------ */

const _middleware = () => getRegisteredMiddleware();

function _getVisibleMiddleware(ctx) {
  return _middleware().filter((mw) => {
    if (!mw.showToggle && !mw.showInfo) return false;
    if (!mw.appliesTo) return true;
    try {
      return mw.appliesTo(ctx);
    } catch {
      return false;
    }
  });
}

function _buildAutomationsHtml(visible, preservedStates = {}) {
  const middleware = _middleware();
  if (visible.length === 0) return "";

  const items = visible
    .map((mw) => {
      const idx = middleware.indexOf(mw);
      const id = `sta-utils-automation-${idx}`;
      const desc = mw.description
        ? `<span class="sta-utils-automation-desc">${mw.description}</span>`
        : "";
      if (mw.showToggle) {
        const checked = idx in preservedStates ? preservedStates[idx] : true;
        return `<div class="row sta-utils-automation-row">
            <label class="sta-utils-automation-label" for="${id}" title="${mw.description || mw.name}">
              <span class="sta-utils-automation-name">${mw.name}</span>${desc}
            </label>
            <input type="checkbox" name="${id}" id="${id}" data-middleware-index="${idx}" ${checked ? "checked" : ""}>
          </div>`;
      }
      // Info-only row — no checkbox
      return `<div class="row sta-utils-automation-row sta-utils-automation-info">
          <div class="sta-utils-automation-label" title="${mw.description || mw.name}">
            <span class="sta-utils-automation-name">${mw.name}</span>${desc}
          </div>
        </div>`;
    })
    .join("\n");

  return `
      <div class="sta-utils-automations-section">
        <div class="sta-utils-automations-header">
          <i class="fa-solid fa-gears"></i>
          Talent Automations
        </div>
        ${items}
      </div>`;
}

/**
 * Re-evaluate applicable automations and rebuild the section in-place.
 *
 * @param {HTMLElement} dialogEl
 * @param {object}      baseCtx - Fallback context fields (actor, selectedSystem, selectedDepartment)
 */
function _refreshAutomationsSection(dialogEl, baseCtx) {
  const preserved = {};
  dialogEl.querySelectorAll("[data-middleware-index]").forEach((cb) => {
    preserved[cb.dataset.middlewareIndex] = cb.checked;
  });

  const isAssisting =
    dialogEl.querySelector("#starshipAssisting")?.checked ?? false;
  let ship = null;
  let selectedSystem = null;
  let selectedDepartment = null;

  if (isAssisting) {
    const shipId = dialogEl.querySelector("#starship")?.value;
    if (shipId) ship = game.actors.get(shipId);
    selectedSystem = dialogEl.querySelector("#system")?.value ?? null;
    selectedDepartment = dialogEl.querySelector("#department")?.value ?? null;
  }

  // For starship sheet (no ship-assist UI), read system/department
  // from the base context supplied by the caller.
  if (!isAssisting && baseCtx.selectedSystem) {
    selectedSystem = baseCtx.selectedSystem;
    selectedDepartment = baseCtx.selectedDepartment;
  }

  const ctx = {
    actor: baseCtx.actor,
    starship: ship,
    formData: null,
    isShipAssist: isAssisting,
    selectedSystem,
    selectedDepartment,
  };

  const visible = _getVisibleMiddleware(ctx);
  const newHtml = _buildAutomationsHtml(visible, preserved);

  const oldSection = dialogEl.querySelector(".sta-utils-automations-section");
  if (oldSection) oldSection.remove();

  if (newHtml) {
    const form = dialogEl.querySelector("#dice-pool-form");
    if (form) form.insertAdjacentHTML("afterend", newHtml);
  }
}

/**
 * Run all applicable middleware on `previewData` synchronously (fire-and-
 * forget for any async functions — these talent helpers are all sync in
 * practice) to compute what values the dialog should default to.
 *
 * @param {object} previewData - Mutable preview taskData object.
 * @param {object} ctx         - Middleware context.
 */
function _runPreviewMiddleware(previewData, ctx) {
  for (const mw of _middleware()) {
    if (mw.appliesTo && !mw.appliesTo(ctx)) continue;
    try {
      mw.fn(previewData, ctx);
    } catch {
      // ignore preview errors
    }
  }
}

/**
 * Update the dialog's complication range input to reflect any talent
 * automations that apply to the currently selected ship-assist context.
 * When ship assist is off, restores to the original scene base.
 *
 * Only relevant for the character-sheet path (hasShipAssistUI=true).
 * The starship-sheet path sets complication range via pre-dialog middleware.
 *
 * @param {HTMLElement} dialogEl           - The dialog element.
 * @param {object}      baseCtx            - Seed context (actor, etc.).
 * @param {number}      baseComplicationRange - Original (pre-talent) scene range.
 */
function _refreshComplicationRange(dialogEl, baseCtx, baseComplicationRange) {
  const compInput = dialogEl.querySelector("#complicationRange");
  if (!compInput) return;

  const isAssisting =
    dialogEl.querySelector("#starshipAssisting")?.checked ?? false;

  if (!isAssisting) {
    // Restore to the unmodified scene base.
    compInput.value = baseComplicationRange;
    return;
  }

  const shipId = dialogEl.querySelector("#starship")?.value;
  const ship = shipId ? game.actors.get(shipId) : null;
  const selectedSystem = dialogEl.querySelector("#system")?.value ?? null;
  const selectedDepartment =
    dialogEl.querySelector("#department")?.value ?? null;

  const ctx = {
    actor: baseCtx.actor,
    starship: ship,
    formData: null,
    isShipAssist: true,
    selectedSystem,
    selectedDepartment,
    baseComplicationRange,
  };

  const previewData = {
    complicationRange: baseComplicationRange,
    dicePool: 1,
    selectedSystem,
    selectedDepartment,
  };

  _runPreviewMiddleware(previewData, ctx);

  // Only update if a talent actually changed the complication range,
  // to avoid stomping a value the user manually typed.
  if (previewData.complicationRange !== baseComplicationRange) {
    compInput.value = previewData.complicationRange;
  } else {
    // No talent effect — restore base in case a previous ship had one.
    compInput.value = baseComplicationRange;
  }
}

/**
 * Read the currently checked system from a starship actor's open sheet.
 * Returns the system key (e.g. "sensors") or null.
 *
 * @param {Actor|null} actor
 * @returns {string|null}
 */
function _getSelectedSystemFromSheet(actor) {
  const sheetEl = actor?.sheet?.element;
  if (!sheetEl) return null;
  for (const cb of sheetEl.querySelectorAll(
    ".systems-block .selector.system",
  )) {
    if (cb.checked) return cb.id.replace(".selector", "");
  }
  return null;
}

/**
 * Compute the desired checked/disabled state of the Reserve Power checkbox
 * based on the ship's reserve power flag and the routed system.
 *
 * @param {Actor|null} ship           - The ship actor
 * @param {string|null} selectedSystem - Currently selected system in the dropdown
 * @returns {{ checked: boolean, disabled: boolean }}
 */
function _computeReservePowerState(ship, selectedSystem = null) {
  const hasReservePower = ship?.system?.reservepower ?? false;
  if (!hasReservePower) return { checked: false, disabled: true };

  const reservePowerSystem =
    ship?.system?.reservePowerSystem ??
    ship?.getFlag?.(MODULE_ID, "reservePowerSystem") ??
    null;

  if (reservePowerSystem) {
    // Power is routed to a specific system
    if (selectedSystem === reservePowerSystem) {
      // Matching system → forced on, user cannot uncheck
      return { checked: true, disabled: true };
    }
    // Different system → cannot use reserve power here
    return { checked: false, disabled: true };
  }

  // Power available but not routed → user's choice
  return { checked: false, disabled: false };
}

/**
 * Inject the "Use Reserve Power" checkbox.
 *
 * • hasShipAssistUI=true  → inside .starshipAssisting (visible when ship assist is on)
 * • hasShipAssistUI=false → after the determination checkbox
 *
 * @param {HTMLElement} dialogEl - The dialog element
 * @param {boolean} hasShipAssistUI - Whether the dialog has ship assist UI
 * @param {Actor|null} ship - The ship to check for reserve power availability
 * @param {string|null} selectedSystem - Currently selected system in the dropdown
 */
function _injectReservePowerCheckbox(
  dialogEl,
  hasShipAssistUI,
  ship = null,
  selectedSystem = null,
) {
  if (dialogEl.querySelector("#usingReservePower")) return;

  const { checked, disabled } = _computeReservePowerState(ship, selectedSystem);

  const label = game.i18n.localize("sta-utils.dicePool.useReservePower");
  const rowHtml = `
      <div class="row">
        <div class="tracktitle">${label}</div>
        <input type="checkbox" name="usingReservePower" id="usingReservePower" ${disabled ? "disabled" : ""} ${checked ? "checked" : ""}>
      </div>`;

  if (hasShipAssistUI) {
    const shipSection = dialogEl.querySelector(".starshipAssisting");
    if (shipSection) {
      shipSection.insertAdjacentHTML("beforeend", rowHtml);
    }
  } else {
    const deterCheckbox = dialogEl.querySelector("#usingDetermination");
    const anchorRow = deterCheckbox?.closest(".row");
    if (anchorRow) {
      anchorRow.insertAdjacentHTML("afterend", rowHtml);
    } else {
      const form =
        dialogEl.querySelector("#dice-pool-form") ??
        dialogEl.querySelector("form");
      if (form) form.insertAdjacentHTML("beforeend", rowHtml);
    }
  }
}

/**
 * Update the Reserve Power checkbox checked/disabled state based on the
 * current ship and the selected system.
 *
 * When reserve power is routed to a specific system (via the
 * reservePowerSystem flag), the checkbox is forced checked+disabled when
 * that system is selected and forced unchecked+disabled otherwise.
 *
 * @param {HTMLElement}  dialogEl       - The dialog element
 * @param {Actor|null}   ship           - The ship to check for reserve power
 * @param {string|null}  selectedSystem - Currently selected system in the dropdown
 */
function _updateReservePowerCheckbox(dialogEl, ship, selectedSystem = null) {
  const checkbox = dialogEl.querySelector("#usingReservePower");
  if (!checkbox) return;

  const { checked, disabled } = _computeReservePowerState(ship, selectedSystem);
  checkbox.checked = checked;
  checkbox.disabled = disabled;
}

function _getMomentumThreatText(dicePoolValue) {
  const pool = Number.parseInt(dicePoolValue, 10);
  if (Number.isNaN(pool) || pool <= 2) return "";
  const totalMomentumThreat = ((pool - 2) * (pool - 1)) / 2;
  return `Total Momentum/Threat: ${totalMomentumThreat}`;
}

/**
 * When sta-officers-log is active, replace the determination checkbox with
 * a dropdown listing the character's unchallenged values.  Selecting a value
 * counts as "using determination" for the roll, and after the roll sta-utils
 * calls `game.staofficerslog.useValue()` to record the positive use.
 */
function _replaceDeterminationWithValueDropdown(dialogEl, actor) {
  if (!game.modules.get("sta-officers-log")?.active) return;
  if (!actor || actor.type !== "character") return;

  const deterCheckbox = dialogEl.querySelector("#usingDetermination");
  if (!deterCheckbox) return;
  const row = deterCheckbox.closest(".row");
  if (!row) return;

  // Gather unchallenged values
  const values = (actor.items ?? [])
    .filter((i) => i.type === "value")
    .filter((i) => !i.system?.used && !i.system?.challenged);

  // NPCs don't need determination to use values — always keep the dropdown enabled.
  const sheetName = actor.sheet?.constructor?.name ?? "";
  const isNPC = sheetName.includes("NPC");
  const determination = Number(actor.system?.determination?.value ?? 0);
  const disabled = !isNPC && determination <= 0;

  const options = values
    .map((v) => `<option value="${v.id}">${v.name}</option>`)
    .join("");

  // Append mission directives from sta-officers-log, if any
  let directivesHtml = "";
  try {
    const api = game.staofficerslog;
    if (api) {
      const directives = api.getMissionDirectives?.() ?? [];
      if (directives.length > 0) {
        const directiveOptions = directives
          .map((d) => {
            const vid = api.makeDirectiveValueIdFromText?.(d) ?? "";
            if (!vid) return "";
            return `<option value="${vid}">${d}</option>`;
          })
          .filter(Boolean)
          .join("");
        if (directiveOptions) {
          directivesHtml = `<option value="" disabled>\u2015 DIRECTIVES \u2015</option>${directiveOptions}`;
        }
      }
    }
  } catch (_) {
    // directive lookup failed — omit gracefully
  }

  const label = game.i18n.localize("sta-utils.dicePool.useValue");
  const tooltip = game.i18n.localize("sta-utils.dicePool.useValueTooltip");
  const placeholder = game.i18n.localize(
    disabled
      ? "sta-utils.dicePool.noDetermination"
      : "sta-utils.dicePool.chooseValue",
  );
  const newRow = document.createElement("div");
  newRow.className = "row";
  newRow.innerHTML = `
    <label class="tracktitle" for="determinationValueId"
           data-tooltip="${tooltip}">${label}</label>
    <select name="determinationValueId" id="determinationValueId"
            class="sta-utils-determination-value-select"
            ${disabled ? "disabled" : ""}>
      <option value="" selected>${placeholder}</option>
      ${options}
      ${directivesHtml}
    </select>`;

  row.replaceWith(newRow);
}

/**
 * Wire bidirectional synchronization between the dialog's attribute/discipline
 * dropdowns and the corresponding checkboxes on the actor's character sheet.
 *
 * - Changing a dropdown in the dialog auto-checks the matching sheet checkbox.
 * - Checking a checkbox on the sheet auto-selects the matching dropdown option.
 * - Initial sync pushes the dropdown selections to the sheet on dialog open.
 *
 * @param {HTMLElement} dialogEl - The dialog element containing #attribute/#discipline dropdowns
 * @param {Actor}       actor    - The actor whose sheet checkboxes to sync
 */
function _wireAttributeDialogSync(dialogEl, actor) {
  const sheetEl = actor?.sheet?.element;
  if (!sheetEl) return;

  const attrDropdown = dialogEl.querySelector("#attribute");
  const discDropdown = dialogEl.querySelector("#discipline");
  if (!attrDropdown && !discDropdown) return;

  let syncing = false;

  // --- Helper: update sheet checkboxes to match a dropdown value ---
  function syncToSheet(dropdown, blockSelector, selectorClass) {
    if (!dropdown) return;
    const key = dropdown.value;
    if (!key) return;
    sheetEl
      .querySelectorAll(`${blockSelector} .selector.${selectorClass}`)
      .forEach((cb) => {
        cb.checked = cb.id === `${key}.selector`;
      });
  }

  // --- Helper: update dropdown to match a checked sheet checkbox ---
  function syncToDropdown(dropdown, checkboxEl) {
    if (!dropdown) return;
    const key = checkboxEl.id.replace(".selector", "");
    dropdown.value = key;
  }

  // --- Initial sync: push dialog dropdown selections to the sheet ---
  // This ensures that when the action chooser pre-selects an attribute/discipline,
  // the sheet checkboxes update to match (rather than overwriting the dialog).
  syncToSheet(attrDropdown, ".attribute-block", "attribute");
  syncToSheet(discDropdown, ".discipline-block", "discipline");

  // --- Dialog → Sheet ---
  if (attrDropdown) {
    attrDropdown.addEventListener("change", () => {
      if (syncing) return;
      syncing = true;
      syncToSheet(attrDropdown, ".attribute-block", "attribute");
      syncing = false;
    });
  }

  if (discDropdown) {
    discDropdown.addEventListener("change", () => {
      if (syncing) return;
      syncing = true;
      syncToSheet(discDropdown, ".discipline-block", "discipline");
      syncing = false;
    });
  }

  // --- Sheet → Dialog (event delegation, auto-disables when dialog closes) ---
  sheetEl.addEventListener("change", (ev) => {
    if (syncing) return;
    // If the dialog is no longer in the DOM, bail out
    if (!attrDropdown?.isConnected && !discDropdown?.isConnected) return;

    if (
      attrDropdown?.isConnected &&
      ev.target.matches(".selector.attribute") &&
      ev.target.closest(".attribute-block") &&
      ev.target.checked
    ) {
      syncing = true;
      syncToDropdown(attrDropdown, ev.target);
      syncing = false;
    }

    if (
      discDropdown?.isConnected &&
      ev.target.matches(".selector.discipline") &&
      ev.target.closest(".discipline-block") &&
      ev.target.checked
    ) {
      syncing = true;
      syncToDropdown(discDropdown, ev.target);
      syncing = false;
    }
  });
}

function _ensureMomentumThreatHelper(dialogEl) {
  const slider = dialogEl.querySelector("#dicePoolSlider");
  if (!slider) return;

  let helper = dialogEl.querySelector("#sta-utils-momentum-threat-helper");
  if (!helper) {
    helper = document.createElement("div");
    helper.id = "sta-utils-momentum-threat-helper";
    helper.className = "label align-left sta-utils-momentum-threat-helper";
    slider.insertAdjacentElement("afterend", helper);
  }

  helper.textContent = _getMomentumThreatText(slider.value);
}

/**
 * Keep dedicated focus consistent with focus in the dice pool dialog.
 *
 * Checking dedicated focus should auto-check focus. Unchecking dedicated
 * focus does not modify focus.
 *
 * @param {HTMLElement} dialogEl - The dialog element.
 */
function _wireDedicatedFocusAutoSelect(dialogEl) {
  const dedicatedFocusCheckbox = dialogEl.querySelector("#usingDedicatedFocus");
  const focusCheckbox = dialogEl.querySelector("#usingFocus");
  if (!dedicatedFocusCheckbox || !focusCheckbox) return;

  dedicatedFocusCheckbox.addEventListener("change", () => {
    if (!dedicatedFocusCheckbox.checked || focusCheckbox.checked) return;
    focusCheckbox.checked = true;
    focusCheckbox.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

/* ------------------------------------------------------------------ */
/*  Public API                                                         */
/* ------------------------------------------------------------------ */

/**
 * Show the standard STA-Utils dice pool dialog.
 *
 * Renders automations, momentum/threat helper, reserve-power checkbox,
 * and ship-assist wiring — all in one place.
 *
 * @param {object} opts
 * @param {string} opts.html              - Pre-rendered dialog content HTML.
 * @param {object} opts.applicabilityContext - Seed context for middleware
 *   applicability checks.  Must include `actor`.  May include
 *   `selectedSystem` / `selectedDepartment` for the starship-sheet path.
 * @param {boolean} [opts.hasShipAssistUI=true]  - Template contains a
 *   ship-assist toggle (#starshipAssisting).
 * @param {boolean} [opts.injectReservePower=true] - Whether to inject
 *   the "Use Reserve Power" checkbox dynamically (set false when the
 *   template already contains it).
 * @param {string|null} [opts.preSelectDeterminationValue=null] - When
 *   sta-officers-log is active and replaces the determination checkbox
 *   with a value dropdown, pre-select the value item with this ID.
 * @param {string|null} [opts.title=null] - Override the dialog window
 *   title. Defaults to the localized "sta.apps.dicepoolwindow" value.
 * @param {Function|null} [opts.onRender=null] - Optional callback invoked
 *   after the dialog's internal render wiring is complete.
 * @returns {Promise<{ formData: FormData, automationStates: Record<string, boolean> } | null>}
 *   Resolved with the collected form data and automation checkbox states,
 *   or `null` if the dialog was cancelled.
 */
export async function showDicePoolDialog(opts) {
  const {
    html,
    applicabilityContext,
    hasShipAssistUI = true,
    injectReservePower = true,
    preSelectDeterminationValue = null,
    defaultStarshipId = null,
    title = null,
    onRender = null,
    dialogWidth = 350,
    keepOpenCheckboxLabel = null,
    onRollWhileOpen = null,
  } = opts;

  const api = foundry.applications.api;
  let _automationStates = {};
  let _determinationValueId = "";
  let _keepOpenRollSession = false;

  const formData = await api.DialogV2.wait({
    window: {
      title: title ?? game.i18n.localize("sta.apps.dicepoolwindow"),
    },
    position: {
      height: "auto",
      width: dialogWidth,
    },
    content: html,
    classes: ["dialogue"],
    render: (event, dialog) => {
      const el = dialog.element;
      el.addEventListener(
        "submit",
        (submitEvent) => {
          submitEvent.preventDefault();
          submitEvent.stopImmediatePropagation();
        },
        true,
      );
      if (keepOpenCheckboxLabel) {
        const footer = el.querySelector("footer.form-footer");
        const rollButton = footer?.querySelector('button[data-action="roll"]');
        if (footer && rollButton) {
          const label = document.createElement("label");
          label.className = "sta-utils-keep-open-control";
          const checkbox = document.createElement("input");
          checkbox.type = "checkbox";
          checkbox.name = "keepDialogOpen";
          checkbox.id = "keep-dialog-open";
          label.append(checkbox, document.createTextNode(keepOpenCheckboxLabel));
          footer.insertBefore(label, rollButton);
        }
      }

      // --- Pre-select group ship in dropdown (before anything else reads it) ---
      // Only set the select value; leave the checkbox unchecked and section
      // hidden so the user still has to explicitly opt in to ship assist.
      if (hasShipAssistUI && defaultStarshipId) {
        const starshipSelect = el.querySelector("#starship");
        if (
          starshipSelect &&
          starshipSelect.querySelector(`option[value="${defaultStarshipId}"]`)
        ) {
          starshipSelect.value = defaultStarshipId;
        }
      }

      // --- Determine initial ship for reserve power check ---
      let currentShip = null;
      if (hasShipAssistUI) {
        // Character sheet path with ship assist
        const checkbox = el.querySelector("#starshipAssisting");
        if (checkbox?.checked) {
          const shipId = el.querySelector("#starship")?.value;
          if (shipId) currentShip = game.actors.get(shipId);
        }
      } else {
        // Starship sheet path (actor is the ship)
        if (
          applicabilityContext.actor?.type === "starship" ||
          applicabilityContext.actor?.type === "smallcraft"
        ) {
          currentShip = applicabilityContext.actor;
        }
      }

      // --- Automations section ---
      // Capture the initial complication range (pre-talent scene value) once,
      // so dynamic updates can restore to it when ship-assist is turned off.
      const _baseCompRange = parseInt(
        el.querySelector("#complicationRange")?.value ?? "1",
        10,
      );

      _refreshAutomationsSection(el, applicabilityContext);
      if (hasShipAssistUI) {
        _refreshComplicationRange(el, applicabilityContext, _baseCompRange);
      }

      // --- Momentum / Threat helper ---
      _ensureMomentumThreatHelper(el);

      // --- Dedicated focus implies focus ---
      _wireDedicatedFocusAutoSelect(el);

      // --- Determination value dropdown (sta-officers-log integration) ---
      _replaceDeterminationWithValueDropdown(el, applicabilityContext.actor);

      // --- Pre-select a value in the determination dropdown ---
      if (preSelectDeterminationValue) {
        const deterSelect = el.querySelector("#determinationValueId");
        if (deterSelect) {
          deterSelect.value = preSelectDeterminationValue;
        }
      }

      // --- Reserve Power checkbox ---
      // Prefer the dialog's #system dropdown; fall back to the pre-selected
      // system from the sheet (starship sheet path has no #system dropdown).
      const initialSystem =
        el.querySelector("#system")?.value ??
        applicabilityContext?.selectedSystem ??
        _getSelectedSystemFromSheet(applicabilityContext?.actor) ??
        null;
      if (injectReservePower) {
        _injectReservePowerCheckbox(
          el,
          hasShipAssistUI,
          currentShip,
          initialSystem,
        );
      } else {
        // Checkbox already in template — sync its state with routing
        _updateReservePowerCheckbox(el, currentShip, initialSystem);
      }

      dialog.setPosition({ height: "auto" });

      // --- Slider listeners ---
      const dicePoolSlider = el.querySelector("#dicePoolSlider");
      if (dicePoolSlider) {
        const updateMomentumHelper = () => _ensureMomentumThreatHelper(el);
        dicePoolSlider.addEventListener("input", updateMomentumHelper);
        dicePoolSlider.addEventListener("change", updateMomentumHelper);
      }

      // --- Ship-assist toggle ---
      const checkbox = el.querySelector("#starshipAssisting");
      const section = el.querySelector(".starshipAssisting");
      if (checkbox && section) {
        checkbox.addEventListener("change", () => {
          section.classList.toggle("hidden", !checkbox.checked);
          _refreshAutomationsSection(el, applicabilityContext);
          _refreshComplicationRange(el, applicabilityContext, _baseCompRange);

          // Update reserve power checkbox when ship assist changes
          if (checkbox.checked) {
            const shipId = el.querySelector("#starship")?.value;
            const ship = shipId ? game.actors.get(shipId) : null;
            const selSys = el.querySelector("#system")?.value ?? null;
            _updateReservePowerCheckbox(el, ship, selSys);
          } else {
            _updateReservePowerCheckbox(el, null, null);
          }

          dialog.setPosition({ height: "auto" });
        });
      }

      // --- Starship / system / department dropdowns ---
      for (const sel of ["#starship", "#system", "#department"]) {
        const dropdown = el.querySelector(sel);
        if (dropdown) {
          dropdown.addEventListener("change", () => {
            _refreshAutomationsSection(el, applicabilityContext);
            if (hasShipAssistUI) {
              _refreshComplicationRange(
                el,
                applicabilityContext,
                _baseCompRange,
              );
            }

            // Update reserve power checkbox when ship or system changes
            if (sel === "#starship" || sel === "#system") {
              let ship = null;
              if (hasShipAssistUI) {
                const shipId =
                  sel === "#starship"
                    ? dropdown.value
                    : el.querySelector("#starship")?.value;
                if (shipId) ship = game.actors.get(shipId);
              } else if (
                applicabilityContext.actor?.type === "starship" ||
                applicabilityContext.actor?.type === "smallcraft"
              ) {
                ship = applicabilityContext.actor;
              }
              const selSys =
                sel === "#system"
                  ? dropdown.value
                  : (el.querySelector("#system")?.value ?? null);
              _updateReservePowerCheckbox(el, ship, selSys);
            }

            dialog.setPosition({ height: "auto" });
          });
        }
      }

      // --- Attribute/discipline ↔ sheet checkbox sync ---
      _wireAttributeDialogSync(el, applicabilityContext.actor);

      // --- Live-update reserve power checkbox on external actor changes ---
      // Registered here so that editing the ship while the dialog is open
      // updates the checkbox without re-rendering the dialog or losing state.
      dialog._reservePowerHookId = Hooks.on("updateActor", (actor, changes) => {
        // Only care about reservepower or the routing flag
        const rpChanged =
          changes.system?.reservepower !== undefined ||
          changes.system?.reservePowerSystem !== undefined ||
          changes.flags?.[MODULE_ID]?.reservePowerSystem !== undefined;
        if (!rpChanged) return;

        // Resolve the currently relevant ship
        let ship = null;
        if (hasShipAssistUI) {
          const assistOn =
            el.querySelector("#starshipAssisting")?.checked ?? false;
          if (assistOn) {
            const shipId = el.querySelector("#starship")?.value;
            if (shipId) ship = game.actors.get(shipId);
          }
        } else if (
          applicabilityContext.actor?.type === "starship" ||
          applicabilityContext.actor?.type === "smallcraft"
        ) {
          ship = applicabilityContext.actor;
        }

        if (!ship || actor.id !== ship.id) return;

        const selSys =
          el.querySelector("#system")?.value ??
          _getSelectedSystemFromSheet(applicabilityContext.actor) ??
          null;
        _updateReservePowerCheckbox(el, ship, selSys);
      });

      if (typeof onRender === "function") {
        try {
          onRender(el, dialog);
        } catch (err) {
          console.error(
            `${MODULE_ID} | showDicePoolDialog onRender hook failed`,
            err,
          );
        }
      }
    },
    buttons: [
      {
        action: "roll",
        default: true,
        label: game.i18n.localize("sta.apps.rolldice"),
        callback: async (event, button, dialog) => {
          // Capture automation checkbox states before the dialog closes
          dialog.element
            .querySelectorAll("[data-middleware-index]")
            .forEach((cb) => {
              _automationStates[cb.dataset.middlewareIndex] = cb.checked;
            });

          // Capture determination value selection (sta-officers-log dropdown)
          const deterSelect = dialog.element.querySelector(
            "#determinationValueId",
          );
          if (deterSelect) {
            _determinationValueId = deterSelect.value || "";
          }

          // Temporarily enable the reserve-power checkbox so its value
          // is included in the FormData (disabled inputs are excluded
          // per the HTML spec).
          const rpCheckbox = dialog.element.querySelector("#usingReservePower");
          const rpWasDisabled = rpCheckbox?.disabled;
          if (rpCheckbox) rpCheckbox.disabled = false;

          const form = dialog.element.querySelector("form");
          const fd = form ? new FormData(form) : null;

          // Restore disabled state (the dialog is about to close, but
          // keep it tidy for any other code that inspects the DOM).
          if (rpCheckbox && rpWasDisabled) rpCheckbox.disabled = true;

          const keepOpen =
            dialog.element.querySelector("#keep-dialog-open")?.checked ??
            false;
          if (keepOpen || _keepOpenRollSession) {
            if (keepOpen) _keepOpenRollSession = true;
            dialog.options.form.closeOnSubmit = !keepOpen;
            if (typeof onRollWhileOpen === "function" && fd) {
              await onRollWhileOpen(fd, _automationStates, {
                determinationValueId: _determinationValueId,
              });
            }
          }

          return fd;
        },
      },
    ],
    close: (event, dialog) => {
      // Clean up the updateActor hook registered during render
      if (dialog._reservePowerHookId != null) {
        Hooks.off("updateActor", dialog._reservePowerHookId);
        dialog._reservePowerHookId = null;
      }
      return null;
    },
  });

  if (!formData) return null;

  return {
    formData,
    automationStates: _automationStates,
    determinationValueId: _determinationValueId,
    keepOpen: Boolean(formData.get("keepDialogOpen")),
  };
}
