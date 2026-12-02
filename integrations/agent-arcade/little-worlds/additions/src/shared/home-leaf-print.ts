export const LEAF_PRINT_DIRECTIONS = ['northwest', 'northeast', 'southeast', 'southwest'] as const;
export const LEAF_PRINT_COLORS = ['ochre', 'pine', 'amber'] as const;
export type LeafPrint = {
  direction: typeof LEAF_PRINT_DIRECTIONS[number];
  color: typeof LEAF_PRINT_COLORS[number];
};
export type SavedLeafPrint = LeafPrint & { version: number };

export function isLeafPrint(value: { direction?: unknown; color?: unknown }): value is LeafPrint {
  return LEAF_PRINT_DIRECTIONS.some(direction => direction === value.direction) &&
    LEAF_PRINT_COLORS.some(color => color === value.color);
}
