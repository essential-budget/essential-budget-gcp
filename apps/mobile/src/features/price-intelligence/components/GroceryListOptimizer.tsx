/**
 * GroceryListOptimizer Component
 * Smart grocery list with price optimization and suggestions
 */

import React, { useState, useEffect } from 'react';
import {
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardSubtitle,
  IonCardContent,
  IonList,
  IonItem,
  IonLabel,
  IonButton,
  IonBadge,
  IonChip,
  IonText,
  IonItemSliding,
  IonItemOptions,
  IonItemOption,
  IonThumbnail,
  IonGrid,
  IonRow,
  IonCol,
  IonSpinner,
  IonToast,
} from '@ionic/react';
import { EBCheckbox } from '@/core/components/EBCheckbox';
import { Icon } from '@/core/components/Icon';
import {
  timeOutline,
  bulbOutline,
  addCircleOutline,
  closeOutline,
  swapHorizontalOutline,
  cartOutline,
  trendingDownOutline,
  trendingUpOutline,
} from 'ionicons/icons';
import {
  GroceryList,
  GroceryItem,
  SuggestedItem,
  OptimizedRoute,
} from '../types';
import { optimizationService } from '../services/OptimizationService';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { NumberUtils } from '@/core/utils/NumberUtils';

interface GroceryListOptimizerProps {
  onOptimizationComplete?: (route: OptimizedRoute) => void;
}

export const GroceryListOptimizer: React.FC<GroceryListOptimizerProps> = ({
  onOptimizationComplete,
}) => {
  const { budgetTrackerService } = useApp();
  const [list, setList] = useState<GroceryList | null>(null);
  const [loading, setLoading] = useState(false);
  const [showToast, setShowToast] = useState(false);
  const [toastMessage, setToastMessage] = useState('');

  useEffect(() => {
    generateSmartList();
  }, []);

  const generateSmartList = async () => {
    setLoading(true);
    const startTime = Date.now();

    try {
      const userId = budgetTrackerService.getCurrentUserId();
      if (!userId) {
        setToastMessage('Please sign in to generate smart lists');
        setShowToast(true);
        return;
      }

      const smartList = await optimizationService.generateSmartList();

      setList(smartList);
      const elapsed = (Date.now() - startTime) / 1000;

      setToastMessage(
        `List created in ${elapsed.toFixed(1)}s (saved ~15 minutes)`,
      );
      setShowToast(true);
    } catch (error) {
      console.error('Error generating smart list:', error);
      setToastMessage('Error generating list. Please try again.');
      setShowToast(true);
    } finally {
      setLoading(false);
    }
  };

  const addSuggestionToList = (suggestion: SuggestedItem) => {
    if (!list) return;

    const newItem: GroceryItem = {
      id: Date.now().toString(),
      productName: formatProductName(suggestion.product),
      productNormalized: suggestion.product,
      quantity: suggestion.typicalQuantity || 1,
      brand: suggestion.preferredBrand,
      addedBy: 'suggested',
      reason: suggestion.reason,
      confidence: suggestion.confidence,
      checked: false,
    };

    setList({
      ...list,
      items: [...list.items, newItem],
      suggestions: list.suggestions?.filter(
        (s) => s.product !== suggestion.product,
      ),
    });
  };

  const addAllSuggestions = () => {
    if (!list || !list.suggestions) return;

    const newItems = list.suggestions.map((suggestion) => ({
      id: Date.now().toString() + Math.random(),
      productName: formatProductName(suggestion.product),
      productNormalized: suggestion.product,
      quantity: suggestion.typicalQuantity || 1,
      brand: suggestion.preferredBrand,
      addedBy: 'suggested' as const,
      reason: suggestion.reason,
      confidence: suggestion.confidence,
      checked: false,
    }));

    setList({
      ...list,
      items: [...list.items, ...newItems],
      suggestions: [],
    });
  };

  const dismissSuggestion = (suggestion: SuggestedItem) => {
    if (!list) return;

    setList({
      ...list,
      suggestions: list.suggestions?.filter(
        (s) => s.product !== suggestion.product,
      ),
    });
  };

  const removeItem = (item: GroceryItem) => {
    if (!list) return;

    setList({
      ...list,
      items: list.items.filter((i) => i.id !== item.id),
    });
  };

  const toggleItemCheck = (itemId: string) => {
    if (!list) return;

    setList({
      ...list,
      items: list.items.map((item) =>
        item.id === itemId ? { ...item, checked: !item.checked } : item,
      ),
    });
  };

  const formatProductName = (normalized: string): string => {
    return normalized
      .split(' ')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
  };

  const getUrgencyColor = (urgency: number): string => {
    if (urgency > 0.7) return 'danger';
    if (urgency > 0.5) return 'warning';
    return 'medium';
  };

  const optimizeList = async () => {
    if (!list) return;

    setLoading(true);
    try {
      const userLocation = { lat: 37.7749, lng: -122.4194 };
      const optimizedRoute = await optimizationService.optimizeShoppingRoute(
        list,
        userLocation,
        list.optimizationSettings,
      );

      if (onOptimizationComplete) {
        onOptimizationComplete(optimizedRoute);
      }

      setToastMessage(
        `Optimized! Save ${NumberUtils.formatCurrency(optimizedRoute.totalSavings, 'USD')}`,
      );
      setShowToast(true);
    } catch (error) {
      console.error('Error optimizing list:', error);
      setToastMessage('Error optimizing list. Please try again.');
      setShowToast(true);
    } finally {
      setLoading(false);
    }
  };

  if (loading && !list) {
    return (
      <IonCard>
        <IonCardContent className="ion-text-center">
          <IonSpinner />
          <p>Generating smart grocery list...</p>
        </IonCardContent>
      </IonCard>
    );
  }

  if (!list) {
    return null;
  }

  return (
    <>
      {list.timeSaved && (
        <IonChip color="success">
          <Icon ionIcon={timeOutline} />
          <IonLabel>Saved {list.timeSaved}</IonLabel>
        </IonChip>
      )}

      {list.suggestions && list.suggestions.length > 0 && (
        <IonCard>
          <IonCardHeader>
            <IonCardTitle>
              <Icon ionIcon={bulbOutline} /> Did you forget anything?
            </IonCardTitle>
            <IonCardSubtitle>Based on your purchase patterns</IonCardSubtitle>
          </IonCardHeader>
          <IonCardContent>
            <IonList>
              {list.suggestions.map((suggestion) => (
                <IonItemSliding key={suggestion.product}>
                  <IonItem>
                    <IonThumbnail slot="start">
                      <IonBadge color={getUrgencyColor(suggestion.urgency)}>
                        {Math.round(suggestion.confidence * 100)}%
                      </IonBadge>
                    </IonThumbnail>

                    <IonLabel>
                      <h2>{formatProductName(suggestion.product)}</h2>
                      <p>{suggestion.reason}</p>
                      {suggestion.typicalQuantity &&
                        suggestion.preferredBrand && (
                          <p>
                            <IonText color="medium">
                              Usually {suggestion.typicalQuantity} ×{' '}
                              {suggestion.preferredBrand}
                            </IonText>
                          </p>
                        )}
                      {suggestion.lastPrice && (
                        <p>
                          <IonText color="primary">
                            Last price:{' '}
                            {NumberUtils.formatCurrency(
                              suggestion.lastPrice,
                              'USD',
                            )}
                          </IonText>
                        </p>
                      )}
                    </IonLabel>

                    <IonButton
                      fill="clear"
                      slot="end"
                      onClick={() => addSuggestionToList(suggestion)}
                    >
                      <Icon ionIcon={addCircleOutline} />
                    </IonButton>
                  </IonItem>

                  <IonItemOptions side="end">
                    <IonItemOption
                      color="medium"
                      onClick={() => dismissSuggestion(suggestion)}
                    >
                      <Icon ionIcon={closeOutline} />
                      Skip
                    </IonItemOption>
                  </IonItemOptions>
                </IonItemSliding>
              ))}
            </IonList>

            {list.suggestions.length > 3 && (
              <IonButton
                expand="block"
                fill="outline"
                onClick={addAllSuggestions}
              >
                Add All Suggestions
              </IonButton>
            )}
          </IonCardContent>
        </IonCard>
      )}

      <IonCard>
        <IonCardHeader>
          <IonCardTitle>
            <Icon ionIcon={cartOutline} /> Shopping List
          </IonCardTitle>
          <IonCardSubtitle>
            {list.items.length} items · Est.{' '}
            {NumberUtils.formatCurrency(
              list.items.reduce(
                (sum, item) =>
                  sum +
                  (item.currentBestPrice || item.userHistoricalPrice || 0) *
                    item.quantity,
                0,
              ),
              'USD',
            )}
          </IonCardSubtitle>
        </IonCardHeader>
        <IonCardContent>
          <IonList>
            {list.items.map((item) => (
              <IonItemSliding key={item.id}>
                <IonItem>
                  <EBCheckbox
                    slot="start"
                    checked={item.checked}
                    onIonChange={() => toggleItemCheck(item.id)}
                  />

                  <IonLabel>
                    <h2>{item.productName}</h2>
                    <p>
                      {item.quantity} {item.unit}{' '}
                      {item.brand && `· ${item.brand}`}
                    </p>
                    {(item.userHistoricalPrice || item.currentBestPrice) && (
                      <IonGrid>
                        <IonRow>
                          {item.userHistoricalPrice && (
                            <IonCol size="6">
                              <IonText color="medium">
                                Your usual:{' '}
                                {NumberUtils.formatCurrency(
                                  item.userHistoricalPrice,
                                  'USD',
                                )}
                              </IonText>
                            </IonCol>
                          )}
                          {item.currentBestPrice && (
                            <IonCol size="6">
                              <IonText color="success">
                                Best:{' '}
                                {NumberUtils.formatCurrency(
                                  item.currentBestPrice,
                                  'USD',
                                )}
                                {item.recommendedStore &&
                                  ` @ ${item.recommendedStore}`}
                              </IonText>
                            </IonCol>
                          )}
                        </IonRow>
                      </IonGrid>
                    )}
                    {item.priceTrend && (
                      <IonChip
                        color={item.priceTrend === 'up' ? 'danger' : 'success'}
                      >
                        <Icon
                          ionIcon={
                            item.priceTrend === 'up'
                              ? trendingUpOutline
                              : trendingDownOutline
                          }
                        />
                        <IonLabel>Price {item.priceTrend}</IonLabel>
                      </IonChip>
                    )}
                  </IonLabel>

                  {item.potentialSavings && item.potentialSavings > 0 && (
                    <IonBadge slot="end" color="success">
                      Save{' '}
                      {NumberUtils.formatCurrency(item.potentialSavings, 'USD')}
                    </IonBadge>
                  )}
                </IonItem>

                <IonItemOptions side="end">
                  {item.alternativeProducts &&
                    item.alternativeProducts.length > 0 && (
                      <IonItemOption
                        onClick={() => {
                          // TODO: Implement show alternatives feature
                        }}
                      >
                        <Icon ionIcon={swapHorizontalOutline} />
                        Alternatives
                      </IonItemOption>
                    )}
                  <IonItemOption
                    color="danger"
                    onClick={() => removeItem(item)}
                  >
                    <Icon icon="Trash" />
                    Remove
                  </IonItemOption>
                </IonItemOptions>
              </IonItemSliding>
            ))}
          </IonList>

          <IonButton expand="block" onClick={optimizeList} disabled={loading}>
            {loading ? 'Optimizing...' : 'Optimize Shopping Route'}
          </IonButton>
        </IonCardContent>
      </IonCard>

      <IonToast
        isOpen={showToast}
        onDidDismiss={() => setShowToast(false)}
        message={toastMessage}
        duration={3000}
        position="bottom"
      />
    </>
  );
};
