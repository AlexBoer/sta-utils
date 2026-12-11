import { MODULE_ID } from "../core/constants.mjs";
import { t } from "../core/i18n.mjs";

const Base = foundry.applications.api.HandlebarsApplicationMixin(
  foundry.applications.api.ApplicationV2,
);

export class OpposedRollTraitPicker extends Base {
  constructor({ role, traits, onChoose }, options = {}) {
    super(options);
    this.role = role;
    this.traits = traits;
    this.onChoose = onChoose;
    this.search = "";
  }

  static DEFAULT_OPTIONS = {
    id: `${MODULE_ID}-opposed-roll-trait-picker`,
    window: {
      title: "sta-utils.opposedRoll.traitPickerTitle",
      resizable: false,
    },
    classes: [
      "sta-utils",
      "sta-roll-request-dialog",
      "sta-opposed-roll-trait-picker",
    ],
    position: { width: 520, height: "auto" },
  };

  static PARTS = {
    main: {
      template: `modules/${MODULE_ID}/templates/opposed-roll-trait-picker.hbs`,
    },
  };

  async _prepareContext() {
    const search = this.search.trim().toLocaleLowerCase();
    const traits = this.traits.filter((trait) =>
      String(trait.name ?? "")
        .toLocaleLowerCase()
        .includes(search),
    );
    return {
      search: this.search,
      traits,
      labels: {
        search: t("sta-utils.opposedRoll.traitPickerSearch"),
        searchPlaceholder: t(
          "sta-utils.opposedRoll.traitPickerSearchPlaceholder",
        ),
        choose: t("sta-utils.opposedRoll.choose"),
        empty: t("sta-utils.opposedRoll.traitPickerEmpty"),
        customHeading: t("sta-utils.opposedRoll.customTraitHeading"),
        customName: t("sta-utils.opposedRoll.customTraitName"),
        customNamePlaceholder: t(
          "sta-utils.opposedRoll.customTraitNamePlaceholder",
        ),
        potency: t("sta-utils.opposedRoll.potency"),
        addCustom: t("sta-utils.opposedRoll.addCustomTrait"),
        cancel: t("sta-utils.opposedRoll.cancel"),
      },
      potencyOptions: [1, 2, 3, 4, 5].map((value, index) => ({
        value,
        selected: index === 0,
      })),
    };
  }

  _attachPartListeners(partId, root) {
    super._attachPartListeners?.(partId, root);
    if (partId !== "main") return;

    root.querySelector('[data-role="search"]')?.addEventListener(
      "input",
      async (event) => {
        this.search = event.target.value;
        const position = event.target.selectionStart;
        await this.render({ force: true });
        const searchInput = this.element?.querySelector?.('[data-role="search"]');
        searchInput?.focus();
        searchInput?.setSelectionRange?.(position, position);
      },
    );
    root.querySelectorAll('[data-action="choose-trait"]').forEach((button) => {
      button.addEventListener("click", async () => {
        const trait = this.traits.find(
          (candidate) => candidate.uuid === button.dataset.uuid,
        );
        if (!trait) return;
        await this.onChoose({
          label: trait.name,
          potency: trait.potency,
          traitUuid: trait.uuid,
        });
        await this.close();
      });
    });
    root
      .querySelector('[data-action="add-custom"]')
      ?.addEventListener("click", async () => {
        const name = root.querySelector('[name="customTraitName"]')?.value?.trim();
        const potency = Math.max(
          1,
          Math.min(
            5,
            Number(root.querySelector('[name="customTraitPotency"]')?.value) ||
              1,
          ),
        );
        if (!name) return;
        await this.onChoose({ label: name, potency, traitUuid: null });
        await this.close();
      });
    root
      .querySelector('[data-action="cancel"]')
      ?.addEventListener("click", () => this.close());
  }
}

export function openOpposedRollTraitPicker({ role, traits, onChoose }) {
  const picker = new OpposedRollTraitPicker({ role, traits, onChoose });
  picker.render(true);
  return picker;
}

