import type { Entity, Group } from "./protocol";
import { MAX_SCENE_GROUP_DEPTH } from "./scene-transform";

type GroupPath = {
  names: string[];
  searchText: string;
};

type ObjectFinderRow = {
  entity: Entity;
  groupPath?: GroupPath;
  searchLabel: string;
  searchId: string;
};

export function createObjectFinderRows(
  entities: readonly Entity[],
  groups?: readonly Group[],
): ObjectFinderRow[] {
  const groupsById = new Map(groups?.map((group) => [group.id, group]));
  const pathsByParent = new Map<string, GroupPath | undefined>();

  function pathFor(parentId: string): GroupPath | undefined {
    if (pathsByParent.has(parentId)) return pathsByParent.get(parentId);

    const ancestors: Group[] = [];
    const visited = new Set<string>();
    let id: Group["parentId"] = parentId;
    while (id && ancestors.length < MAX_SCENE_GROUP_DEPTH && !visited.has(id)) {
      const group = groupsById.get(id);
      if (!group) break;
      ancestors.push(group);
      visited.add(id);
      id = group.parentId;
    }
    ancestors.reverse();

    const names = ancestors.map(({ label, id }) => label.trim() || id);
    const path = names.length
      ? {
          names,
          searchText: [...names, ...ancestors.map(({ id }) => id)]
            .join("\n")
            .toLowerCase(),
        }
      : undefined;
    pathsByParent.set(parentId, path);
    return path;
  }

  return entities.map((entity) => ({
    entity,
    groupPath: entity.parentId ? pathFor(entity.parentId) : undefined,
    searchLabel: entity.label.toLowerCase(),
    searchId: entity.id.toLowerCase(),
  }));
}

export function filterObjectFinderRows(rows: ObjectFinderRow[], query: string) {
  const match = query.trim().toLowerCase();
  if (!match) return rows;
  const terms = match.match(/[^\s›]+/g);
  return rows.filter(
    ({ searchLabel, searchId, groupPath }) =>
      searchLabel.includes(match) ||
      searchId.includes(match) ||
      (groupPath &&
        terms &&
        terms.every(
          (term) =>
            searchLabel.includes(term) ||
            searchId.includes(term) ||
            groupPath.searchText.includes(term),
        )),
  );
}
