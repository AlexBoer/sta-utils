const ORDER_FLAG = "traitOrder";
const transfersInProgress = new Set();

export function sortTraitItems(items) {
  return [...items].sort((a, b) => {
    const aOrder = a.getFlag("sta-utils", ORDER_FLAG);
    const bOrder = b.getFlag("sta-utils", ORDER_FLAG);
    const aRank = Number.isFinite(aOrder) ? aOrder : Infinity;
    const bRank = Number.isFinite(bOrder) ? bOrder : Infinity;
    return aRank - bRank || String(a.name ?? "").localeCompare(String(b.name ?? ""));
  });
}

export function moveTrait(items, source, target, after) {
  const result = [...items];
  const sourceIndex = result.indexOf(source);
  const targetIndex = result.indexOf(target);
  if (sourceIndex < 0 || targetIndex < 0 || source === target) return null;
  result.splice(sourceIndex, 1);
  result.splice(result.indexOf(target) + (after ? 1 : 0), 0, source);
  return result.every((item, index) => item === items[index]) ? null : result;
}

export async function reorderTraitItems(sourceUuid, targetUuid, after) {
  if (!game.user?.isGM) return;
  const [source, target] = await Promise.all([fromUuid(sourceUuid), fromUuid(targetUuid)]);
  const actor = source?.parent;
  if (!actor?.isOwner || !target || target.parent?.uuid !== actor.uuid ||
      source.type !== "trait" || target.type !== "trait") {
    throw new Error("Cannot reorder traits from different or unavailable actors");
  }
  const items = sortTraitItems(Array.from(actor.items).filter((item) => item.type === "trait"));
  const ordered = moveTrait(items, items.find((item) => item.id === source.id), items.find((item) => item.id === target.id), after);
  if (!ordered) return;
  await actor.updateEmbeddedDocuments("Item", ordered.map((item, index) => ({
    _id: item.id,
    [`flags.sta-utils.${ORDER_FLAG}`]: index,
  })));
}

export async function transferTraitItem(sourceUuid, sourceActor, destinationActor, destinationIsWorld) {
  if (transfersInProgress.has(sourceUuid)) throw new Error("Trait move is already in progress");
  transfersInProgress.add(sourceUuid);
  try {
    return await transferTraitItemUnlocked(sourceUuid, sourceActor, destinationActor, destinationIsWorld);
  } finally {
    transfersInProgress.delete(sourceUuid);
  }
}

async function transferTraitItemUnlocked(sourceUuid, sourceActor, destinationActor, destinationIsWorld) {
  if (!game.user?.isGM) throw new Error("Only a GM can move traits");
  const source = await fromUuid(sourceUuid);
  if (!source || source.type !== "trait" || !source.isOwner ||
      !sourceActor?.isOwner || !destinationActor?.isOwner ||
      source.parent?.uuid !== sourceActor.uuid || sourceActor.uuid === destinationActor.uuid ||
      typeof destinationIsWorld !== "boolean") {
    throw new Error("Trait or destination actor is unavailable");
  }

  const existing = sortTraitItems(Array.from(destinationActor.items).filter((item) => item.type === "trait"));
  const data = source.toObject();
  delete data._id;
  data.flags ??= {};
  data.flags["sta-utils"] ??= {};
  data.flags["sta-utils"][ORDER_FLAG] = existing.length;
  const [created] = await destinationActor.createEmbeddedDocuments("Item", [data]);
  if (!created) throw new Error("Could not create the destination trait");

  const applied = [];
  const changeLink = async (document, changes, undo) => {
    if (!await document.update(changes)) throw new Error("Could not update a trait reference");
    applied.push(async () => {
      if (!await document.update(undo)) throw new Error("Could not restore a trait reference");
    });
  };
  try {
    const reordered = existing.map((item, index) => ({
      item, index, previous: item.getFlag("sta-utils", ORDER_FLAG),
    })).filter(({ index, previous }) => previous !== index);
    if (reordered.length) {
      applied.push(async () => {
        const restored = await destinationActor.updateEmbeddedDocuments("Item", reordered.map(({ item, previous }) => (
          previous === undefined
            ? { _id: item.id, "flags.sta-utils.-=traitOrder": null }
            : { _id: item.id, "flags.sta-utils.traitOrder": previous }
        )));
        if (restored.length !== reordered.length) throw new Error("Could not restore destination order");
      });
      const updated = await destinationActor.updateEmbeddedDocuments("Item", reordered.map(({ item, index }) => ({
        _id: item.id,
        [`flags.sta-utils.${ORDER_FLAG}`]: index,
      })));
      if (updated.length !== reordered.length) throw new Error("Could not update destination order");
    }

    for (const actor of game.actors ?? []) {
      for (const item of actor.items ?? []) {
        if (item.uuid === source.uuid || item.uuid === created.uuid ||
            item.getFlag("sta-utils", "sourceUuid") !== source.uuid) continue;
        await changeLink(item, { "flags.sta-utils.sourceUuid": created.uuid },
          { "flags.sta-utils.sourceUuid": source.uuid });
      }
    }
    for (const scene of game.scenes ?? []) {
      for (const drawing of scene.drawings ?? []) {
        const flags = drawing.flags?.["sta-utils"];
        if (!flags?.isTraitDrawing) continue;
        const direct = flags.proxyActorId === sourceActor.id && flags.embeddedItemId === source.id;
        const original = flags.sourceUuid === source.uuid;
        if (!direct && !original) continue;
        const changes = {};
        const undo = {};
        if (direct) {
          changes["flags.sta-utils.proxyActorId"] = destinationActor.id;
          changes["flags.sta-utils.embeddedItemId"] = created.id;
          undo["flags.sta-utils.proxyActorId"] = flags.proxyActorId;
          undo["flags.sta-utils.embeddedItemId"] = flags.embeddedItemId;
        }
        if (original) {
          changes["flags.sta-utils.sourceUuid"] = created.uuid;
          undo["flags.sta-utils.sourceUuid"] = flags.sourceUuid;
        }
        await changeLink(drawing, changes, undo);
      }
    }
    for (const journal of game.journal ?? []) {
      for (const page of journal.pages ?? []) {
        const link = page.getFlag("sta-utils", "traitSticker");
        if (!link) continue;
        const direct = link.proxyActorId === sourceActor.id && link.embeddedItemId === source.id;
        const original = link.sourceUuid === source.uuid;
        if (!direct && !original) continue;
        const next = { ...link };
        if (direct) {
          next.proxyActorId = destinationActor.id;
          next.embeddedItemId = created.id;
          next.ownedByRealActor = destinationIsWorld;
        }
        if (original) next.sourceUuid = created.uuid;
        await changeLink(page, { "flags.sta-utils.traitSticker": next },
          { "flags.sta-utils.traitSticker": { ...link } });
      }
    }
    if (!await source.delete()) throw new Error("Could not remove the original trait");
  } catch (error) {
    const failures = [];
    for (const undo of applied.reverse()) {
      try {
        await undo();
      } catch (rollbackError) {
        failures.push(rollbackError);
      }
    }
    if (!failures.length) {
      try {
        if (!await created.delete()) throw new Error("Could not remove the copied trait");
      } catch (rollbackError) {
        failures.push(rollbackError);
      }
    }
    if (failures.length) throw new AggregateError([error, ...failures], "Trait move failed and could not be fully rolled back");
    throw error;
  }
  return created;
}

export function bindTraitReordering(root, onMove, onError, onTransfer) {
  let dragged = null;
  let marked = null;
  const clear = () => {
    marked?.classList.remove("trait-drop-before", "trait-drop-after");
    marked = null;
  };
  root.querySelectorAll("[data-trait-list]").forEach((list) => {
    list.addEventListener("dragstart", (event) => {
      dragged = event.target.closest("[data-trait-key]");
      if (dragged?.parentElement !== list) dragged = null;
      if (dragged && list.dataset.traitList === "items") {
        event.dataTransfer?.setData("text/plain", JSON.stringify({ type: "Item", uuid: dragged.dataset.traitKey }));
      } else if (dragged) {
        event.dataTransfer?.setData("application/x-sta-simple-trait", dragged.dataset.traitKey);
      }
    });
    list.addEventListener("dragend", () => { dragged = null; clear(); });
    list.addEventListener("dragover", (event) => {
      const target = event.target.closest("[data-trait-key]");
      if (!dragged || dragged.parentElement !== list || !target || target === dragged) return;
      event.preventDefault();
      event.stopPropagation();
      const after = event.clientY >= target.getBoundingClientRect().top + target.offsetHeight / 2;
      clear();
      marked = target;
      target.classList.add(after ? "trait-drop-after" : "trait-drop-before");
    });
    list.addEventListener("dragleave", (event) => {
      if (!list.contains(event.relatedTarget)) clear();
    });
    list.addEventListener("drop", (event) => {
      const target = event.target.closest("[data-trait-key]");
      if (!dragged || dragged.parentElement !== list || !target || target === dragged) return;
      event.preventDefault();
      event.stopPropagation();
      const after = event.clientY >= target.getBoundingClientRect().top + target.offsetHeight / 2;
      const source = dragged;
      dragged = null;
      clear();
      Promise.resolve(onMove(list.dataset.traitList, source.dataset.traitKey, target.dataset.traitKey, after)).catch(onError);
    });
    list.addEventListener("keydown", (event) => {
      if (event.altKey && event.shiftKey && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
        const source = event.target.closest("[data-trait-key]");
        const scope = event.key === "ArrowLeft" ? "scene" : "world";
        const destination = Array.from(root.querySelectorAll("[data-trait-destination]"))
          .find((element) => element.dataset.traitDestination === scope);
        if (!onTransfer || !source || event.target !== source || source.parentElement !== list ||
            list.dataset.traitList !== "items" || list.dataset.traitScope === scope || !destination) return;
        event.preventDefault();
        Promise.resolve(onTransfer(source.dataset.traitKey, list.dataset.traitScope, scope)).catch(onError);
        return;
      }
      if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
      const source = event.target.closest("[data-trait-key]");
      if (!source || event.target !== source || source.parentElement !== list) return;
      const after = event.key === "ArrowDown";
      const target = after ? source.nextElementSibling : source.previousElementSibling;
      if (!target?.dataset.traitKey) return;
      event.preventDefault();
      Promise.resolve(onMove(list.dataset.traitList, source.dataset.traitKey, target.dataset.traitKey, after)).catch(onError);
    });
  });
  root.querySelectorAll("[data-trait-destination]").forEach((destination) => {
    const valid = () => dragged && dragged.parentElement?.dataset.traitList === "items" &&
      dragged.parentElement.dataset.traitScope !== destination.dataset.traitDestination && onTransfer;
    destination.addEventListener("dragover", (event) => {
      if (!valid()) return;
      event.preventDefault();
      event.stopPropagation();
      clear();
      marked = destination;
      marked.classList.add("trait-drop-before");
    });
    destination.addEventListener("dragleave", (event) => {
      if (!destination.contains(event.relatedTarget)) clear();
    });
    destination.addEventListener("drop", (event) => {
      if (!valid()) return;
      event.preventDefault();
      event.stopPropagation();
      const source = dragged;
      dragged = null;
      clear();
      Promise.resolve(onTransfer(source.dataset.traitKey, source.parentElement.dataset.traitScope,
        destination.dataset.traitDestination)).catch(onError);
    });
  });
}
