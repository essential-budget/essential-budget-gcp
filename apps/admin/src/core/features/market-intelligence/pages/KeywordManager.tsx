/**
 * Keyword Manager Page
 *
 * Manages intelligence keywords for brand, market, competitor, and engagement tracking.
 * Supports CRUD operations, bulk import, and keyword testing.
 */

import React, { useState } from 'react';
import { useHistory } from 'react-router-dom';
import {
  IonPage,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonSegment,
  IonSegmentButton,
  IonLabel,
  IonButton,
  IonIcon,
  IonBadge,
  IonGrid,
  IonRow,
  IonCol,
  IonItem,
  IonInput,
  IonSelect,
  IonSelectOption,
  IonCheckbox,
  IonList,
  IonToggle,
  IonTextarea,
  IonProgressBar,
  IonButtons,
  IonModal,
  IonToast,
} from '@ionic/react';
import {
  addOutline,
  trashOutline,
  pencilOutline,
  downloadOutline,
  cloudUploadOutline,
  arrowBack,
  flaskOutline,
  bulbOutline,
  pricetagOutline,
  peopleOutline,
  trendingUpOutline,
} from 'ionicons/icons';
import { useKeywords } from '../hooks/useKeywords';
import type { IntelligenceKeyword } from '../types';

const KeywordManager: React.FC = () => {
  const history = useHistory();
  const [typeFilter, setTypeFilter] = useState<'all' | 'brand' | 'market' | 'competitor' | 'engagement'>('all');
  const [showAddModal, setShowAddModal] = useState(false);
  const [showTestModal, setShowTestModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [editingKeyword, setEditingKeyword] = useState<IntelligenceKeyword | null>(null);
  const [testText, setTestText] = useState('');
  const [importCsv, setImportCsv] = useState('');
  const [showToast, setShowToast] = useState(false);
  const [toastMessage, setToastMessage] = useState('');

  // Form state for add/edit
  const [formData, setFormData] = useState<Partial<IntelligenceKeyword>>({
    keyword: '',
    type: 'brand',
    priority: 'medium',
    exactMatch: false,
    isActive: true,
    platforms: [],
  });

  const {
    keywords,
    isLoading,
    createKeyword,
    updateKeyword,
    deleteKeyword,
    testKeywords,
    bulkImport,
    toggleActive,
    getStatistics,
    isCreating,
    isUpdating,
    isTesting,
    testResults,
  } = useKeywords({
    type: typeFilter === 'all' ? undefined : typeFilter,
  });

  const statistics = getStatistics();

  const getTypeIcon = (type: string) => {
    switch (type) {
      case 'brand':
        return pricetagOutline;
      case 'market':
        return trendingUpOutline;
      case 'competitor':
        return peopleOutline;
      case 'engagement':
        return bulbOutline;
      default:
        return pricetagOutline;
    }
  };

  const getTypeColor = (type: string) => {
    switch (type) {
      case 'brand':
        return 'primary';
      case 'market':
        return 'success';
      case 'competitor':
        return 'warning';
      case 'engagement':
        return 'tertiary';
      default:
        return 'medium';
    }
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case 'high':
        return 'danger';
      case 'medium':
        return 'warning';
      case 'low':
        return 'medium';
      default:
        return 'medium';
    }
  };

  const handleAdd = async () => {
    try {
      await createKeyword(formData as Omit<IntelligenceKeyword, 'id' | 'createdAt' | 'updatedAt'>);
      setShowAddModal(false);
      resetForm();
      setToastMessage('Keyword added successfully');
      setShowToast(true);
    } catch {
      setToastMessage('Failed to add keyword');
      setShowToast(true);
    }
  };

  const handleEdit = async () => {
    if (!editingKeyword) return;
    try {
      await updateKeyword({ id: editingKeyword.id, ...formData });
      setShowAddModal(false);
      setEditingKeyword(null);
      resetForm();
      setToastMessage('Keyword updated successfully');
      setShowToast(true);
    } catch {
      setToastMessage('Failed to update keyword');
      setShowToast(true);
    }
  };

  const handleDelete = async (id: string) => {
    if (confirm('Are you sure you want to delete this keyword?')) {
      try {
        await deleteKeyword(id);
        setToastMessage('Keyword deleted successfully');
        setShowToast(true);
      } catch {
        setToastMessage('Failed to delete keyword');
        setShowToast(true);
      }
    }
  };

  const handleToggleActive = async (keyword: IntelligenceKeyword) => {
    try {
      await toggleActive(keyword.id, keyword.isActive);
      setToastMessage(`Keyword ${keyword.isActive ? 'deactivated' : 'activated'}`);
      setShowToast(true);
    } catch {
      setToastMessage('Failed to toggle keyword status');
      setShowToast(true);
    }
  };

  const handleTest = async () => {
    try {
      await testKeywords({ text: testText });
    } catch {
      setToastMessage('Failed to test keywords');
      setShowToast(true);
    }
  };

  const handleImport = async () => {
    try {
      const count = await bulkImport(importCsv);
      setShowImportModal(false);
      setImportCsv('');
      setToastMessage(`Successfully imported ${count} keywords`);
      setShowToast(true);
    } catch {
      setToastMessage('Failed to import keywords');
      setShowToast(true);
    }
  };

  const openEditModal = (keyword: IntelligenceKeyword) => {
    setEditingKeyword(keyword);
    setFormData({
      keyword: keyword.keyword,
      type: keyword.type,
      priority: keyword.priority,
      exactMatch: keyword.exactMatch,
      isActive: keyword.isActive,
      platforms: keyword.platforms || [],
      category: keyword.category,
    });
    setShowAddModal(true);
  };

  const resetForm = () => {
    setFormData({
      keyword: '',
      type: 'brand',
      priority: 'medium',
      exactMatch: false,
      isActive: true,
      platforms: [],
    });
    setEditingKeyword(null);
  };

  const exportKeywords = () => {
    const csv = [
      'keyword,type,priority,exactMatch,isActive,platforms',
      ...keywords.map((k: IntelligenceKeyword) =>
        `"${k.keyword}","${k.type}","${k.priority}",${k.exactMatch},${k.isActive},"${k.platforms?.join(';') || ''}"`
      )
    ].join('\n');

    const blob = new Blob([csv], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `keywords-${new Date().toISOString()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  };

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonButton fill="outline" onClick={() => history.goBack()}>
              <IonIcon icon={arrowBack} slot="start" />
              Back
            </IonButton>
          </IonButtons>
          <IonTitle>Keyword Manager</IonTitle>
        </IonToolbar>
      </IonHeader>

      <IonContent>
        {isLoading && <IonProgressBar type="indeterminate" />}

        {/* Statistics */}
        {statistics && (
          <IonCard>
            <IonCardContent>
              <IonGrid>
                <IonRow>
                  <IonCol size="3">
                    <div className="stat-box">
                      <h3>{statistics.total}</h3>
                      <p>Total Keywords</p>
                    </div>
                  </IonCol>
                  <IonCol size="3">
                    <div className="stat-box">
                      <h3>{statistics.active}</h3>
                      <p>Active</p>
                    </div>
                  </IonCol>
                  <IonCol size="3">
                    <div className="stat-box">
                      <h3>{statistics.recentMatches}</h3>
                      <p>Recent Matches</p>
                    </div>
                  </IonCol>
                  <IonCol size="3">
                    <div className="stat-box">
                      <IonButton fill="outline" size="small" onClick={() => setShowTestModal(true)}>
                        <IonIcon icon={flaskOutline} slot="start" />
                        Test
                      </IonButton>
                    </div>
                  </IonCol>
                </IonRow>
              </IonGrid>
            </IonCardContent>
          </IonCard>
        )}

        {/* Type Filter */}
        <IonSegment
          value={typeFilter}
          onIonChange={(e) => setTypeFilter(e.detail.value as 'all' | 'brand' | 'market' | 'competitor' | 'engagement')}
        >
          <IonSegmentButton value="all">
            <IonLabel>All</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="brand">
            <IonLabel>Brand</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="market">
            <IonLabel>Market</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="competitor">
            <IonLabel>Competitor</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="engagement">
            <IonLabel>Engagement</IonLabel>
          </IonSegmentButton>
        </IonSegment>

        {/* Action Buttons */}
        <IonCard>
          <IonCardContent>
            <IonGrid>
              <IonRow>
                <IonCol>
                  <IonButton expand="block" onClick={() => setShowAddModal(true)}>
                    <IonIcon icon={addOutline} slot="start" />
                    Add Keyword
                  </IonButton>
                </IonCol>
                <IonCol>
                  <IonButton expand="block" fill="outline" onClick={() => setShowImportModal(true)}>
                    <IonIcon icon={cloudUploadOutline} slot="start" />
                    Import CSV
                  </IonButton>
                </IonCol>
                <IonCol>
                  <IonButton expand="block" fill="outline" onClick={exportKeywords}>
                    <IonIcon icon={downloadOutline} slot="start" />
                    Export CSV
                  </IonButton>
                </IonCol>
              </IonRow>
            </IonGrid>
          </IonCardContent>
        </IonCard>

        {/* Keywords List */}
        <IonCard>
          <IonCardHeader>
            <IonCardTitle>Keywords ({keywords.length})</IonCardTitle>
          </IonCardHeader>
          <IonCardContent>
            <IonList>
              {keywords.map((keyword: IntelligenceKeyword) => (
                <IonItem key={keyword.id}>
                  <IonIcon
                    icon={getTypeIcon(keyword.type)}
                    slot="start"
                    color={getTypeColor(keyword.type)}
                  />
                  <IonLabel>
                    <h2>{keyword.keyword}</h2>
                    <p>
                      Type: {keyword.type} • Priority: {keyword.priority} •{' '}
                      {keyword.exactMatch ? 'Exact Match' : 'Fuzzy Match'}
                      {keyword.matchCount && ` • ${keyword.matchCount} matches`}
                    </p>
                  </IonLabel>
                  <IonBadge color={getPriorityColor(keyword.priority)}>
                    {keyword.priority}
                  </IonBadge>
                  <IonToggle
                    checked={keyword.isActive}
                    onIonChange={() => handleToggleActive(keyword)}
                  />
                  <IonButton
                    fill="clear"
                    onClick={() => openEditModal(keyword)}
                  >
                    <IonIcon icon={pencilOutline} />
                  </IonButton>
                  <IonButton
                    fill="clear"
                    color="danger"
                    onClick={() => handleDelete(keyword.id)}
                  >
                    <IonIcon icon={trashOutline} />
                  </IonButton>
                </IonItem>
              ))}
            </IonList>
          </IonCardContent>
        </IonCard>

        {/* Add/Edit Modal */}
        <IonModal isOpen={showAddModal} onDidDismiss={() => { setShowAddModal(false); resetForm(); }}>
          <IonHeader>
            <IonToolbar>
              <IonTitle>{editingKeyword ? 'Edit Keyword' : 'Add Keyword'}</IonTitle>
              <IonButtons slot="end">
                <IonButton onClick={() => { setShowAddModal(false); resetForm(); }}>Cancel</IonButton>
              </IonButtons>
            </IonToolbar>
          </IonHeader>
          <IonContent>
            <IonList>
              <IonItem>
                <IonLabel position="stacked">Keyword</IonLabel>
                <IonInput
                  value={formData.keyword}
                  onIonChange={(e) => setFormData({ ...formData, keyword: e.detail.value! })}
                  placeholder="e.g., eb app, YNAB"
                />
              </IonItem>
              <IonItem>
                <IonLabel>Type</IonLabel>
                <IonSelect
                  value={formData.type}
                  onIonChange={(e) => setFormData({ ...formData, type: e.detail.value })}
                >
                  <IonSelectOption value="brand">Brand</IonSelectOption>
                  <IonSelectOption value="market">Market</IonSelectOption>
                  <IonSelectOption value="competitor">Competitor</IonSelectOption>
                  <IonSelectOption value="engagement">Engagement</IonSelectOption>
                </IonSelect>
              </IonItem>
              <IonItem>
                <IonLabel>Priority</IonLabel>
                <IonSelect
                  value={formData.priority}
                  onIonChange={(e) => setFormData({ ...formData, priority: e.detail.value })}
                >
                  <IonSelectOption value="high">High</IonSelectOption>
                  <IonSelectOption value="medium">Medium</IonSelectOption>
                  <IonSelectOption value="low">Low</IonSelectOption>
                </IonSelect>
              </IonItem>
              <IonItem>
                <IonLabel>Exact Match</IonLabel>
                <IonCheckbox
                  checked={formData.exactMatch}
                  onIonChange={(e) => setFormData({ ...formData, exactMatch: e.detail.checked })}
                />
              </IonItem>
              <IonItem>
                <IonLabel>Active</IonLabel>
                <IonCheckbox
                  checked={formData.isActive}
                  onIonChange={(e) => setFormData({ ...formData, isActive: e.detail.checked })}
                />
              </IonItem>
            </IonList>
            <IonButton
              expand="block"
              onClick={editingKeyword ? handleEdit : handleAdd}
              disabled={isCreating || isUpdating}
            >
              {editingKeyword ? 'Update Keyword' : 'Add Keyword'}
            </IonButton>
          </IonContent>
        </IonModal>

        {/* Test Modal */}
        <IonModal isOpen={showTestModal} onDidDismiss={() => setShowTestModal(false)}>
          <IonHeader>
            <IonToolbar>
              <IonTitle>Test Keywords</IonTitle>
              <IonButtons slot="end">
                <IonButton onClick={() => setShowTestModal(false)}>Close</IonButton>
              </IonButtons>
            </IonToolbar>
          </IonHeader>
          <IonContent>
            <IonCard>
              <IonCardContent>
                <IonTextarea
                  placeholder="Enter text to test keywords against..."
                  value={testText}
                  onIonChange={(e) => setTestText(e.detail.value!)}
                  rows={8}
                />
                <IonButton
                  expand="block"
                  onClick={handleTest}
                  disabled={isTesting || !testText}
                >
                  {isTesting ? 'Testing...' : 'Test Keywords'}
                </IonButton>
              </IonCardContent>
            </IonCard>

            {testResults && (
              <IonCard>
                <IonCardHeader>
                  <IonCardTitle>Test Results</IonCardTitle>
                </IonCardHeader>
                <IonCardContent>
                  {testResults.matches.length > 0 ? (
                    <IonList>
                      {testResults.matches.map((match: { keyword: string; type: string; positions: number[]; context: string[] }, idx: number) => (
                        <IonItem key={idx}>
                          <IonLabel>
                            <h3>{match.keyword}</h3>
                            <p>Type: {match.type} • Found {match.positions.length} times</p>
                            <p className="match-context">{match.context[0]}</p>
                          </IonLabel>
                        </IonItem>
                      ))}
                    </IonList>
                  ) : (
                    <p>No keyword matches found in the text.</p>
                  )}
                </IonCardContent>
              </IonCard>
            )}
          </IonContent>
        </IonModal>

        {/* Import Modal */}
        <IonModal isOpen={showImportModal} onDidDismiss={() => setShowImportModal(false)}>
          <IonHeader>
            <IonToolbar>
              <IonTitle>Import Keywords</IonTitle>
              <IonButtons slot="end">
                <IonButton onClick={() => setShowImportModal(false)}>Cancel</IonButton>
              </IonButtons>
            </IonToolbar>
          </IonHeader>
          <IonContent>
            <IonCard>
              <IonCardContent>
                <p>CSV Format: keyword,type,priority,exactMatch,isActive,platforms</p>
                <IonTextarea
                  placeholder="Paste CSV content here..."
                  value={importCsv}
                  onIonChange={(e) => setImportCsv(e.detail.value!)}
                  rows={10}
                />
                <IonButton
                  expand="block"
                  onClick={handleImport}
                  disabled={!importCsv}
                >
                  Import Keywords
                </IonButton>
              </IonCardContent>
            </IonCard>
          </IonContent>
        </IonModal>

        <IonToast
          isOpen={showToast}
          onDidDismiss={() => setShowToast(false)}
          message={toastMessage}
          duration={2000}
        />
      </IonContent>
    </IonPage>
  );
};

export default KeywordManager;