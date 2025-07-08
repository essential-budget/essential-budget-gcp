interface Entity {
  sort?: number;
}

export const getHighestSort = (entities: Entity[]): number => {
  if (!entities.length) return 0;
  return Math.max(...entities.map((entity) => entity.sort ?? 0));
};
