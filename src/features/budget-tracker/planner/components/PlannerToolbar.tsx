import React, { useState, useEffect } from 'react';
import { IonToolbar, IonButtons, IonButton, IonIcon } from '@ionic/react';
import {
  pencil,
  trash,
  checkmark,
  checkmarkCircle,
  download,
  reorderFourSharp,
} from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { ItemEvent, Account, Category, Item } from '@/features/budget-tracker/types';
import ItemEventEditModal from './ItemEventEditModal';

interface PlannerToolbarProps {
  selectedItemEvent?: ItemEvent;
  onEditItem?: (item: Item) => void;
}

const PlannerToolbar: React.FC<PlannerToolbarProps> = ({
  selectedItemEvent,
  onEditItem,
}) => {
  const { budgetTrackerService } = useApp();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  
  // Subscribe to accounts and categories
  useEffect(() => {
    const subscriptions = [
      budgetTrackerService.accounts$.subscribe((accounts) => {
        setAccounts(accounts || []);
      }),
      budgetTrackerService.categories$.subscribe((categories) => {
        setCategories(categories || []);
      }),
    ];
    
    return () => subscriptions.forEach((sub) => sub.unsubscribe());
  }, [budgetTrackerService]);

  return (
    <IonToolbar>
      <IonButtons slot="start">
        {/* Pay Item */}
        <IonButton
          disabled={!selectedItemEvent}
          onClick={() => budgetTrackerService.payItemEvent()}
        >
          <IonIcon slot="icon-only" icon={checkmark} />
        </IonButton>

        {/* Resolve Item */}
        <IonButton
          disabled={!selectedItemEvent}
          onClick={() => budgetTrackerService.resolveItemEvent()}
        >
          <IonIcon slot="icon-only" icon={checkmarkCircle} />
        </IonButton>

        {/* Select Header Type */}
        <IonButton id="header-select">
          <IonIcon slot="icon-only" icon={reorderFourSharp} />
        </IonButton>

        {/* Select Columns */}
        <IonButton id="column-select">
          <IonIcon
            slot="icon-only"
            icon={reorderFourSharp}
            style={{ transform: 'rotate(90deg)' }}
          />
        </IonButton>

        {/* Download */}
        <IonButton id="download-select">
          <IonIcon slot="icon-only" icon={download} />
        </IonButton>
      </IonButtons>

      <IonButtons slot="end">
        {/* Edit */}
        <IonButton 
          disabled={!selectedItemEvent}
          onClick={() => setIsModalOpen(true)}
        >
          <IonIcon slot="icon-only" icon={pencil} />
        </IonButton>

        {/* Delete */}
        <IonButton
          disabled={!selectedItemEvent}
          onClick={() =>
            budgetTrackerService.deleteItemEvent(selectedItemEvent!)
          }
        >
          <IonIcon slot="icon-only" icon={trash} />
        </IonButton>
      </IonButtons>
      
      <ItemEventEditModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        itemEvent={selectedItemEvent}
        accounts={accounts}
        categories={categories}
        onEditItem={onEditItem}
      />
    </IonToolbar>
  );
};

export default PlannerToolbar;
