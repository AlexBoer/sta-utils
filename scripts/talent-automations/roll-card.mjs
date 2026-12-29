/**
 * Find the STA roll card contained in a rendered chat message.
 *
 * @param {HTMLElement|{querySelector?: Function}} root
 * @returns {HTMLElement|null}
 */
export function getRollCard(root) {
  return (
    root?.querySelector?.(".chatcard") ??
    root?.querySelector?.(".sta.roll.chat.card") ??
    null
  );
}

/**
 * Detect whether a rendered STA roll card used Determination.
 * The system renders it in the `.focusrow` beside any selected focus.
 *
 * @param {HTMLElement} card
 * @returns {boolean}
 */
export function cardUsedDetermination(card) {
  const focusRow = card?.querySelector?.(".focusrow");
  if (!focusRow) return false;

  const determinationLabel =
    game.i18n?.format("sta.actor.character.determination") ?? "Determination";
  return focusRow.textContent.includes(determinationLabel);
}

/**
 * Add a talent automation card to a shared row so multiple automations
 * render side by side without changing their standalone appearance.
 */
export function appendTalentAutomationCard(card, notice) {
  const footer = card?.querySelector?.(".chat-card-actions") ?? card;
  if (!footer || !notice) return;

  let grid = footer.querySelector(":scope > .sta-utils-talent-automation-grid");
  if (!grid) {
    grid = document.createElement("div");
    grid.className = "sta-utils-talent-automation-grid";
    footer.appendChild(grid);
  }

  grid.appendChild(notice);
  grid.classList.toggle("has-multiple", grid.children.length > 1);
  [...grid.children].forEach((child, index) => {
    child.classList.toggle("sta-utils-talent-automation-full-width", index >= 2);
  });
}
