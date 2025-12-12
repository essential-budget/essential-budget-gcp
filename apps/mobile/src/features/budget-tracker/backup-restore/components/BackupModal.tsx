import React, { useState, useEffect } from 'react';
import {
  IonList,
  IonItem,
  IonLabel,
  IonCheckbox,
  IonChip,
  IonNote,
  IonItemDivider,
  IonToggle,
  useIonToast,
  IonSpinner,
  IonButtons,
  IonButton,
  IonContent,
} from '@ionic/react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useTheme } from '@/core/contexts/ThemeContext';
import { BackupRestoreService } from '@/services/BackupRestoreService';
import { setToastHandler } from '@/utils/fileSaver';
import { getCategoryColor, type CategoryForColor } from '@my-eb-app/shared';
import type { Item, Category } from '@my-eb-app/shared/types/budget-tracker';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { getBudgetingIcon } from '@/core/features/icons/generated/BudgetingIconMap';
import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';
import { NumberUtils } from '@/core/utils/NumberUtils';

interface BackupModalProps {
  isOpen: boolean;
  onDismiss: () => void;
  budgetId?: string;
}

export const BackupModal: React.FC<BackupModalProps> = ({
  isOpen,
  onDismiss,
  budgetId,
}) => {
  const { budgetTrackerService } = useApp();
  const { palette, backgroundColor } = useTheme();
  const [present] = useIonToast();
  const [items, setItems] = useState<Item[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(
    new Set(),
  );
  const [includeAccountBalances, setIncludeAccountBalances] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [currency, setCurrency] = useState<string>('USD');

  const backupService = React.useMemo(() => {
    return new BackupRestoreService();
  }, []);

  useEffect(() => {
    setToastHandler((message: string, color?: string) => {
      present({
        message,
        duration: 3000,
        color: color || 'success',
        position: 'bottom',
      });
    });
  }, [present]);

  useEffect(() => {
    if (isOpen && budgetId) {
      loadData();
    }
  }, [isOpen, budgetId]);

  const loadData = async () => {
    if (!budgetId) return;

    setIsLoading(true);
    try {
      // Call sequentially to avoid race condition when getItems/getCategories
      // temporarily switch budgets in BudgetTrackerService
      const itemsData = await budgetTrackerService.getItems(budgetId);
      const categoriesData = await budgetTrackerService.getCategories(budgetId);
      const budgetsData = await budgetTrackerService.getBudgets();

      setItems(itemsData);
      setCategories(categoriesData);
      setSelectedItemIds(new Set(itemsData.map((item: Item) => item.id)));

      // Find the current budget and set currency
      const currentBudget = budgetsData.find((b) => b.id === budgetId);
      if (currentBudget?.cur) {
        setCurrency(currentBudget.cur);
      }
    } catch (error) {
      console.error('Error loading data:', error);
      present({
        message: 'Failed to load budget data',
        duration: 3000,
        color: 'danger',
        position: 'bottom',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleSelectAll = () => {
    setSelectedItemIds(new Set(items.map((item) => item.id)));
  };

  const handleDeselectAll = () => {
    setSelectedItemIds(new Set());
  };

  const handleItemToggle = (itemId: string) => {
    const newSelected = new Set(selectedItemIds);
    if (newSelected.has(itemId)) {
      newSelected.delete(itemId);
    } else {
      newSelected.add(itemId);
    }
    setSelectedItemIds(newSelected);
  };

  const handleCategoryToggle = (categoryId: string) => {
    const categoryItems = items.filter((item) => item.cat === categoryId);
    const allSelected = categoryItems.every((item) =>
      selectedItemIds.has(item.id),
    );

    const newSelected = new Set(selectedItemIds);
    categoryItems.forEach((item) => {
      if (allSelected) {
        newSelected.delete(item.id);
      } else {
        newSelected.add(item.id);
      }
    });
    setSelectedItemIds(newSelected);
  };

  const handleBackup = async () => {
    if (!budgetId || !backupService) return;

    setIsLoading(true);
    try {
      const isPartial = selectedItemIds.size < items.length;
      await backupService.createBackup({
        budgetId,
        includeAccountBalances,
        selectedItemIds: isPartial ? Array.from(selectedItemIds) : undefined,
      });

      present({
        message: `Backup created successfully (${selectedItemIds.size} items)`,
        duration: 3000,
        color: 'success',
        position: 'bottom',
      });
      // Close modal after successful backup
      setTimeout(() => {
        onDismiss();
      }, 1000);
    } catch (error: any) {
      console.error('Error creating backup:', error);
      present({
        message: `Failed to create backup: ${error.message}`,
        duration: 3000,
        color: 'danger',
        position: 'bottom',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const groupedItems = categories
    .map((category) => {
      const categoryItems = items.filter((item) => item.cat === category.id);
      const selectedCount = categoryItems.filter((item) =>
        selectedItemIds.has(item.id),
      ).length;
      return {
        category,
        items: categoryItems,
        selectedCount,
        totalCount: categoryItems.length,
      };
    })
    .filter((group) => group.totalCount > 0);

  const isPartialBackup =
    selectedItemIds.size > 0 && selectedItemIds.size < items.length;

  return (
    <>
      <StandardModalLayout
        isOpen={isOpen}
        onClose={onDismiss}
        title="Create Backup"
        onSave={handleBackup}
        saveDisabled={isLoading || selectedItemIds.size === 0}
      >
        <IonContent>
          {isLoading ? (
            <div
              style={{
                display: 'flex',
                justifyContent: 'center',
                padding: '50px',
              }}
            >
              <IonSpinner />
            </div>
          ) : (
            <>
              <IonList>
                <IonItemDivider>
                  <IonLabel>Backup Options</IonLabel>
                </IonItemDivider>

                <IonItem>
                  <IonLabel>Include account balances</IonLabel>
                  <IonToggle
                    checked={includeAccountBalances}
                    onIonChange={(e) =>
                      setIncludeAccountBalances(e.detail.checked)
                    }
                  />
                </IonItem>

                <IonItem>
                  <IonLabel>
                    <h3>Backup Type</h3>
                    <p>
                      {isPartialBackup ? 'Partial Backup' : 'Complete Backup'}
                    </p>
                  </IonLabel>
                  <IonChip color={isPartialBackup ? 'warning' : 'success'}>
                    {selectedItemIds.size} of {items.length} items
                  </IonChip>
                </IonItem>
              </IonList>

              <IonList>
                <IonItemDivider>
                  <IonLabel>Select Items</IonLabel>
                  <IonButtons slot="end">
                    <IonButton size="small" onClick={handleSelectAll}>
                      Select All
                    </IonButton>
                    <IonButton size="small" onClick={handleDeselectAll}>
                      Deselect All
                    </IonButton>
                  </IonButtons>
                </IonItemDivider>

                {groupedItems.map(
                  ({
                    category,
                    items: categoryItems,
                    selectedCount,
                    totalCount,
                  }) => (
                    <div key={category.id}>
                      <IonItem
                        button
                        onClick={() => handleCategoryToggle(category.id)}
                        style={{
                          backgroundColor: 'var(--ion-color-light)',
                          fontWeight: 'bold',
                        }}
                      >
                        <IonLabel>
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '12px',
                            }}
                          >
                            {(() => {
                              const IconComponent = getBudgetingIcon(
                                category.icn || BudgetingIcons.FolderKanban,
                              );
                              const categoryColor = getCategoryColor(
                                category as CategoryForColor,
                                categories as CategoryForColor[],
                                { palette, backgroundColor },
                              );
                              return (
                                <div
                                  style={{
                                    width: '40px',
                                    height: '40px',
                                    borderRadius: '50%',
                                    backgroundColor: 'var(--ion-color-medium)',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    flexShrink: 0,
                                  }}
                                >
                                  <IconComponent
                                    size={24}
                                    color={categoryColor}
                                  />
                                </div>
                              );
                            })()}
                            <div>
                              <h2 style={{ margin: 0 }}>{category.nm}</h2>
                              <p style={{ margin: 0 }}>
                                {selectedCount} of {totalCount} items selected
                              </p>
                            </div>
                          </div>
                        </IonLabel>
                        <IonChip
                          color={category.typ === 'I' ? 'success' : 'danger'}
                          slot="end"
                          style={{ marginRight: '8px' }}
                        >
                          {category.typ === 'I' ? 'Income' : 'Expense'}
                        </IonChip>
                        <IonCheckbox
                          slot="end"
                          checked={
                            selectedCount === totalCount && selectedCount > 0
                          }
                          indeterminate={
                            selectedCount > 0 && selectedCount < totalCount
                          }
                        />
                      </IonItem>

                      {categoryItems.map((item) => (
                        <IonItem key={item.id}>
                          <IonLabel style={{ paddingLeft: '52px' }}>
                            <h3>{item.nm}</h3>
                            {item.des && <p>{item.des}</p>}
                            {item.sch && item.sch.length > 0 && (
                              <IonNote>
                                {item.sch[0].rep ? 'Recurring' : 'One-time'} •{' '}
                                {NumberUtils.formatCurrency(
                                  Math.abs(item.sch[0].amt),
                                  currency,
                                )}
                              </IonNote>
                            )}
                          </IonLabel>
                          <IonCheckbox
                            slot="end"
                            checked={selectedItemIds.has(item.id)}
                            onIonChange={() => handleItemToggle(item.id)}
                          />
                        </IonItem>
                      ))}
                    </div>
                  ),
                )}
              </IonList>
            </>
          )}
        </IonContent>
      </StandardModalLayout>
    </>
  );
};
