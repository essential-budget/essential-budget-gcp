// src/utils/StorageUtils.ts
import { Preferences } from '@capacitor/preferences';
import { PlannerHeaderType } from '@/features/budget-tracker/types';

const PLANNER_COLUMNS_KEY = 'planner-visible-columns';
const PLANNER_HEADER_TYPE_KEY = 'planner-header-type';
const PLANNER_COLUMN_STATE_KEY = 'planner-column-state';

export const StorageUtils = {
  /**
   * Saves visible column preferences
   */
  saveVisibleColumns: async (columnFields: string[]): Promise<void> => {
    try {
      await Preferences.set({
        key: PLANNER_COLUMNS_KEY,
        value: JSON.stringify(columnFields),
      });
    } catch (error) {
      console.error('Error saving column preferences:', error);
    }
  },

  /**
   * Retrieves visible column preferences
   * Returns null if no preferences are stored
   */
  getVisibleColumns: async (): Promise<string[] | null> => {
    try {
      const { value } = await Preferences.get({ key: PLANNER_COLUMNS_KEY });
      return value ? JSON.parse(value) : null;
    } catch (error) {
      console.error('Error retrieving column preferences:', error);
      return null;
    }
  },

  /**
   * Saves header type preference
   */
  saveHeaderType: async (headerType: PlannerHeaderType): Promise<void> => {
    try {
      await Preferences.set({
        key: PLANNER_HEADER_TYPE_KEY,
        value: headerType.toString(),
      });
    } catch (error) {
      console.error('Error saving header type preference:', error);
    }
  },

  /**
   * Retrieves header type preference
   * Returns PlannerHeaderType.PayPeriod if no preference is stored
   */
  getHeaderType: async (): Promise<PlannerHeaderType | null> => {
    try {
      const { value } = await Preferences.get({ key: PLANNER_HEADER_TYPE_KEY });
      return value ? parseInt(value, 10) : null;
    } catch (error) {
      console.error('Error retrieving header type preference:', error);
      return null;
    }
  },

  /**
   * Saves column state preferences
   */
  saveColumnState: async (columnOrder: string[]): Promise<void> => {
    try {
      await Preferences.set({
        key: PLANNER_COLUMN_STATE_KEY,
        value: JSON.stringify(columnOrder),
      });
    } catch (error) {
      console.error('Error saving column state:', error);
    }
  },

  /**
   * Retrieves column state preferences
   * Returns null if no preferences are stored
   */
  getColumnState: async (): Promise<string[] | null> => {
    try {
      const { value } = await Preferences.get({
        key: PLANNER_COLUMN_STATE_KEY,
      });
      return value ? JSON.parse(value) : null;
    } catch (error) {
      console.error('Error retrieving column state:', error);
      return null;
    }
  },
};
