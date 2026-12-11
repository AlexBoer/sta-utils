export function prepareObserverTabs(sheet, context) {
  const hiddenTabs = {};
  if (!sheet.document.isOwner && !sheet.document.limited) {
    hiddenTabs.biography = game.settings.get("sta", "observersHideCharacter");
    hiddenTabs.development = game.settings.get("sta", "observersHideDevelopment");
    hiddenTabs.notes = game.settings.get("sta", "observersHideNotes");

    const activeTab = sheet.tabGroups.primary;
    if (hiddenTabs[activeTab]) {
      sheet.tabGroups.primary = "traits";
      context.tabs[activeTab].active = false;
      context.tabs[activeTab].cssClass = "";
      context.tabs.traits.active = true;
      context.tabs.traits.cssClass = "active";
    }
  }
  context.observerHiddenTabs = hiddenTabs;
}
