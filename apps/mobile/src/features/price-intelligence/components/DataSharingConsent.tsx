/**
 * DataSharingConsent Component
 * Privacy-first consent flow for anonymous data sharing
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  IonModal,
  IonContent,
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardSubtitle,
  IonCardContent,
  IonItem,
  IonLabel,
  IonSelect,
  IonSelectOption,
  IonList,
  IonButton,
  IonChip,
  IonText,
  IonItemSliding,
  IonItemOptions,
  IonItemOption,
  IonInput,
  IonNote,
} from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { EBToggle } from '@/core/components/EBToggle';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { LegalText } from '@/core/components/LegalText';
import {
  shieldCheckmarkOutline,
  lockClosedOutline,
  peopleOutline,
  locationOutline,
  pricetagOutline,
  informationCircleOutline,
  closeOutline,
  addOutline,
} from 'ionicons/icons';
import { PrivacySettings } from '../types';

interface DataSharingConsentProps {
  isOpen: boolean;
  onDismiss: () => void;
  onConsentUpdate?: (settings: PrivacySettings) => void;
}

export const DataSharingConsent: React.FC<DataSharingConsentProps> = ({
  isOpen,
  onDismiss,
  onConsentUpdate,
}) => {
  const [settings, setSettings] = useState<PrivacySettings>({
    shareAnonymousData: false,
    shareItemPrices: false,
    shareMerchantData: false,
    shareLocationData: false,
    shareGeographicArea: 'none',
    excludedMerchants: [],
    excludedCategories: [],
    excludedProducts: [],
    shareDataOlderThan: 7,
    privacyVersion: '1.0',
    lastModified: new Date(),
  });

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [newExclusion, setNewExclusion] = useState('');
  const [exclusionType, setExclusionType] = useState<
    'merchant' | 'category' | 'product'
  >('merchant');

  useEffect(() => {
    loadPrivacySettings();
  }, []);

  const loadPrivacySettings = async () => {
    // TODO: Implement with backend API when price intelligence feature is ready
  };

  const saveSettings = async () => {
    try {
      // TODO: Implement with backend API when price intelligence feature is ready
      const updatedSettings = {
        ...settings,
        lastModified: new Date(),
        consentDate:
          settings.shareAnonymousData && !settings.consentDate
            ? new Date()
            : settings.consentDate,
      };

      if (onConsentUpdate) {
        onConsentUpdate(updatedSettings);
      }

      onDismiss();
    } catch (error) {
      console.error('Error saving privacy settings:', error);
    }
  };

  const updateSetting = (key: keyof PrivacySettings, value: any) => {
    setSettings((prev) => ({
      ...prev,
      [key]: value,
    }));
  };

  const addExclusion = () => {
    if (!newExclusion.trim()) return;

    const key =
      exclusionType === 'merchant'
        ? 'excludedMerchants'
        : exclusionType === 'category'
          ? 'excludedCategories'
          : 'excludedProducts';

    setSettings((prev) => ({
      ...prev,
      [key]: [...prev[key], newExclusion.trim()],
    }));

    setNewExclusion('');
  };

  const removeExclusion = (
    type: 'merchant' | 'category' | 'product',
    value: string,
  ) => {
    const key =
      type === 'merchant'
        ? 'excludedMerchants'
        : type === 'category'
          ? 'excludedCategories'
          : 'excludedProducts';

    setSettings((prev) => ({
      ...prev,
      [key]: prev[key].filter((item) => item !== value),
    }));
  };

  const rightItems = useMemo(
    (): EBToolbarItem[] => [
      {
        id: 'close',
        icon: closeOutline,
        label: 'Close',
        onClick: onDismiss,
      },
    ],
    [onDismiss],
  );

  return (
    <IonModal isOpen={isOpen} onDidDismiss={onDismiss}>
      <EBToolbar title="Privacy & Data Sharing" rightItems={rightItems} />

      <IonContent>
        <IonCard>
          <IonCardHeader>
            <IonCardTitle>
              <Icon ionIcon={shieldCheckmarkOutline} /> Your Privacy Matters
            </IonCardTitle>
            <IonCardSubtitle>
              Help build community price intelligence while staying completely
              anonymous
            </IonCardSubtitle>
          </IonCardHeader>
          <IonCardContent>
            <IonList>
              <IonItem>
                <Icon ionIcon={lockClosedOutline} slot="start" />
                <IonLabel>Your identity is never shared</IonLabel>
              </IonItem>
              <IonItem>
                <Icon ionIcon={peopleOutline} slot="start" />
                <IonLabel>No personal information is collected</IonLabel>
              </IonItem>
              <IonItem>
                <Icon ionIcon={informationCircleOutline} slot="start" />
                <IonLabel>You control what data is shared</IonLabel>
              </IonItem>
            </IonList>
          </IonCardContent>
        </IonCard>

        <IonCard>
          <IonCardHeader>
            <IonCardTitle>Data Sharing Settings</IonCardTitle>
          </IonCardHeader>
          <IonCardContent>
            <IonItem>
              <IonLabel>
                <h2>Share Anonymous Data</h2>
                <p>Help others save money with price insights</p>
              </IonLabel>
              <EBToggle
                checked={settings.shareAnonymousData}
                onIonChange={(e) =>
                  updateSetting('shareAnonymousData', e.detail.checked)
                }
              />
            </IonItem>

            {settings.shareAnonymousData && (
              <>
                <IonItem>
                  <Icon ionIcon={pricetagOutline} slot="start" />
                  <IonLabel>Product Prices</IonLabel>
                  <EBToggle
                    checked={settings.shareItemPrices}
                    onIonChange={(e) =>
                      updateSetting('shareItemPrices', e.detail.checked)
                    }
                  />
                </IonItem>

                <IonItem>
                  <IonLabel>Store Names</IonLabel>
                  <EBToggle
                    checked={settings.shareMerchantData}
                    onIonChange={(e) =>
                      updateSetting('shareMerchantData', e.detail.checked)
                    }
                  />
                </IonItem>

                <IonItem>
                  <Icon ionIcon={locationOutline} slot="start" />
                  <IonLabel>Location Detail</IonLabel>
                  <IonSelect
                    value={settings.shareGeographicArea}
                    onIonChange={(e) =>
                      updateSetting('shareGeographicArea', e.detail.value)
                    }
                    interface="alert"
                    interfaceOptions={{ header: 'Location Detail' }}
                  >
                    <IonSelectOption value="none">Don't Share</IonSelectOption>
                    <IonSelectOption value="state">State Only</IonSelectOption>
                    <IonSelectOption value="city">City</IonSelectOption>
                    <IonSelectOption value="zipcode">
                      Zip Area (First 3 digits)
                    </IonSelectOption>
                  </IonSelect>
                </IonItem>

                <IonItem>
                  <IonLabel>Share Data After</IonLabel>
                  <IonSelect
                    value={settings.shareDataOlderThan}
                    onIonChange={(e) =>
                      updateSetting('shareDataOlderThan', e.detail.value)
                    }
                    interface="alert"
                    interfaceOptions={{ header: 'Share Data After' }}
                  >
                    <IonSelectOption value={1}>1 day</IonSelectOption>
                    <IonSelectOption value={7}>1 week</IonSelectOption>
                    <IonSelectOption value={30}>1 month</IonSelectOption>
                    <IonSelectOption value={90}>3 months</IonSelectOption>
                  </IonSelect>
                </IonItem>
              </>
            )}
          </IonCardContent>
        </IonCard>

        {settings.shareAnonymousData && (
          <IonCard>
            <IonCardHeader>
              <IonCardTitle>
                Advanced Privacy Controls
                <IonButton
                  fill="clear"
                  size="small"
                  onClick={() => setShowAdvanced(!showAdvanced)}
                >
                  {showAdvanced ? 'Hide' : 'Show'}
                </IonButton>
              </IonCardTitle>
            </IonCardHeader>

            {showAdvanced && (
              <IonCardContent>
                <IonItem>
                  <IonLabel>Exclusion Type</IonLabel>
                  <IonSelect
                    value={exclusionType}
                    onIonChange={(e) => setExclusionType(e.detail.value)}
                    interface="alert"
                    interfaceOptions={{ header: 'Exclusion Type' }}
                  >
                    <IonSelectOption value="merchant">Store</IonSelectOption>
                    <IonSelectOption value="category">Category</IonSelectOption>
                    <IonSelectOption value="product">Product</IonSelectOption>
                  </IonSelect>
                </IonItem>

                <IonItem>
                  <IonInput
                    value={newExclusion}
                    onIonChange={(e) => setNewExclusion(e.detail.value || '')}
                    placeholder={`Enter ${exclusionType} to exclude`}
                  />
                  <IonButton slot="end" fill="clear" onClick={addExclusion}>
                    <Icon ionIcon={addOutline} />
                  </IonButton>
                </IonItem>

                {settings.excludedMerchants.length > 0 && (
                  <>
                    <IonNote>Excluded Stores:</IonNote>
                    <IonList>
                      {settings.excludedMerchants.map((merchant) => (
                        <IonItemSliding key={merchant}>
                          <IonItem>
                            <IonLabel>{merchant}</IonLabel>
                          </IonItem>
                          <IonItemOptions>
                            <IonItemOption
                              color="danger"
                              onClick={() =>
                                removeExclusion('merchant', merchant)
                              }
                            >
                              <Icon icon="Trash" />
                            </IonItemOption>
                          </IonItemOptions>
                        </IonItemSliding>
                      ))}
                    </IonList>
                  </>
                )}

                {settings.excludedCategories.length > 0 && (
                  <>
                    <IonNote>Excluded Categories:</IonNote>
                    <IonList>
                      {settings.excludedCategories.map((category) => (
                        <IonChip
                          key={category}
                          onClick={() => removeExclusion('category', category)}
                        >
                          {category}
                          <Icon ionIcon={closeOutline} />
                        </IonChip>
                      ))}
                    </IonList>
                  </>
                )}

                {settings.excludedProducts.length > 0 && (
                  <>
                    <IonNote>Excluded Products:</IonNote>
                    <IonList>
                      {settings.excludedProducts.map((product) => (
                        <IonChip
                          key={product}
                          onClick={() => removeExclusion('product', product)}
                        >
                          {product}
                          <Icon ionIcon={closeOutline} />
                        </IonChip>
                      ))}
                    </IonList>
                  </>
                )}
              </IonCardContent>
            )}
          </IonCard>
        )}

        <IonCard>
          <IonCardContent>
            <IonText color="medium">
              <LegalText>
                <p>
                  <strong>How we protect your privacy:</strong>
                </p>
                <ul>
                  <li>All data is anonymized before sharing</li>
                  <li>No connection to your account or identity</li>
                  <li>Location data is generalized</li>
                  <li>Prices are rounded for additional privacy</li>
                  <li>You can stop sharing at any time</li>
                </ul>
              </LegalText>
            </IonText>
          </IonCardContent>
        </IonCard>

        <div style={{ padding: '16px' }}>
          <IonButton expand="block" onClick={saveSettings}>
            Save Privacy Settings
          </IonButton>
          <IonButton expand="block" fill="clear" onClick={onDismiss}>
            Cancel
          </IonButton>
        </div>
      </IonContent>
    </IonModal>
  );
};
