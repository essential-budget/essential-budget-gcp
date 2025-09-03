import React from 'react';
import {
  IonContent,
  IonPage,
  IonList,
  IonItem,
  IonLabel,
  IonButton,
  IonIcon,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonToast,
} from '@ionic/react';
import { person, trash } from 'ionicons/icons';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { SubscriptionManagement } from '@/core/features/user-account/components/SubscriptionManagement/SubscriptionManagement';
import { FirestoreUserRepository } from '@/core/features/user-account/repositories/FirestoreUserRepository';
import { AuthService } from '@/core/features/user-account/services/AuthService';
import { db } from '@/core/config/firebase-config';
import {
  collection,
  getDocs,
  deleteDoc,
  doc,
  writeBatch,
  query,
} from 'firebase/firestore';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { CustomDialog } from '@/core/components/CustomDialog';
import './AccountPage.scss';

export const AccountPage: React.FC = () => {
  const { user } = useAuth();
  const [showDeleteAlert, setShowDeleteAlert] = React.useState(false);
  const [showInitialConfirmAlert, setShowInitialConfirmAlert] =
    React.useState(false);
  const [showSuccessDialog, setShowSuccessDialog] = React.useState(false);
  const [showErrorToast, setShowErrorToast] = React.useState(false);
  const [isDeleting, setIsDeleting] = React.useState(false);

  const userRepository = React.useMemo(
    () => new FirestoreUserRepository(db),
    [],
  );

  const handleDeleteAccount = async () => {
    // Show initial confirmation dialog explaining subscription requirements
    setShowInitialConfirmAlert(true);
  };

  const proceedWithDeletion = async () => {
    setShowInitialConfirmAlert(false);

    // Show final confirmation dialog for account deletion
    setShowDeleteAlert(true);
  };

  const confirmDeleteAccount = async () => {
    try {
      setIsDeleting(true);
      setShowDeleteAlert(false);

      if (!user) {
        throw new Error('No user logged in');
      }

      const userId = user.uid;
      console.log('Starting complete account deletion for user:', userId);

      // Delete all user data from bottom-up
      // Structure: users/{userId}/budgets/{budgetId}/{collections}
      
      // Step 1: Get all budgets for the user
      const budgetsRef = collection(db, 'users', userId, 'budgets');
      const budgetsSnapshot = await getDocs(budgetsRef);
      
      let totalDeleted = 0;
      
      // Step 2: For each budget, delete all subcollections first
      for (const budgetDoc of budgetsSnapshot.docs) {
        const budgetId = budgetDoc.id;
        let batch = writeBatch(db);
        let batchCount = 0;
        const maxBatchSize = 500; // Firestore batch limit
        
        console.log(`Deleting budget ${budgetId} and its data...`);
        
        // Delete history items
        const historyRef = collection(db, 'users', userId, 'budgets', budgetId, 'history');
        const historySnapshot = await getDocs(historyRef);
        for (const historyDoc of historySnapshot.docs) {
          batch.delete(historyDoc.ref);
          batchCount++;
          totalDeleted++;
          if (batchCount >= maxBatchSize) {
            await batch.commit();
            batch = writeBatch(db);
            batchCount = 0;
          }
        }
        
        // Delete item changes
        const changesRef = collection(db, 'users', userId, 'budgets', budgetId, 'changes');
        const changesSnapshot = await getDocs(changesRef);
        for (const changeDoc of changesSnapshot.docs) {
          batch.delete(changeDoc.ref);
          batchCount++;
          totalDeleted++;
          if (batchCount >= maxBatchSize) {
            await batch.commit();
            batch = writeBatch(db);
            batchCount = 0;
          }
        }
        
        // Delete items
        const itemsRef = collection(db, 'users', userId, 'budgets', budgetId, 'items');
        const itemsSnapshot = await getDocs(itemsRef);
        for (const itemDoc of itemsSnapshot.docs) {
          batch.delete(itemDoc.ref);
          batchCount++;
          totalDeleted++;
          if (batchCount >= maxBatchSize) {
            await batch.commit();
            batch = writeBatch(db);
            batchCount = 0;
          }
        }
        
        // Delete accounts
        const accountsRef = collection(db, 'users', userId, 'budgets', budgetId, 'accounts');
        const accountsSnapshot = await getDocs(accountsRef);
        for (const accountDoc of accountsSnapshot.docs) {
          batch.delete(accountDoc.ref);
          batchCount++;
          totalDeleted++;
          if (batchCount >= maxBatchSize) {
            await batch.commit();
            batch = writeBatch(db);
            batchCount = 0;
          }
        }
        
        // Delete categories
        const categoriesRef = collection(db, 'users', userId, 'budgets', budgetId, 'categories');
        const categoriesSnapshot = await getDocs(categoriesRef);
        for (const categoryDoc of categoriesSnapshot.docs) {
          batch.delete(categoryDoc.ref);
          batchCount++;
          totalDeleted++;
          if (batchCount >= maxBatchSize) {
            await batch.commit();
            batch = writeBatch(db);
            batchCount = 0;
          }
        }
        
        // Delete the budget itself
        batch.delete(budgetDoc.ref);
        batchCount++;
        totalDeleted++;
        
        // Commit remaining batch operations
        if (batchCount > 0) {
          await batch.commit();
        }
      }
      
      // Step 3: Delete any other user subcollections (settings, etc.)
      const settingsRef = doc(db, 'users', userId, 'settings', userId);
      try {
        await deleteDoc(settingsRef);
        totalDeleted++;
      } catch (e) {
        // Settings might not exist
      }
      
      // Step 4: Finally, delete the user document
      const userDocRef = doc(db, 'users', userId);
      await deleteDoc(userDocRef);
      totalDeleted++;
      
      console.log(`Account deletion complete. Deleted ${totalDeleted} documents.`);
      setShowSuccessDialog(true);

      // Automatically logout after 3 seconds and redirect to eb.app
      setTimeout(async () => {
        try {
          await AuthService.logout();
          window.location.href = 'https://eb.app';
        } catch (error) {
          console.error('Logout failed:', error);
          window.location.href = 'https://eb.app';
        }
      }, 3000);
    } catch (error) {
      console.error('Account deletion failed:', error);
      setShowErrorToast(true);
      setIsDeleting(false);
    }
  };

  return (
    <IonPage>
      <AppHeader />
      <IonContent>
        <div className="account-page">
          <IonCard>
            <IonCardHeader>
              <IonCardTitle>
                <div className="section-header">
                  <IonIcon icon={person} />
                  <span>Account Information</span>
                </div>
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <IonList>
                <IonItem lines="none">
                  <IonLabel>
                    <h3>Email</h3>
                    <p>{user?.email || 'Not available'}</p>
                  </IonLabel>
                </IonItem>
              </IonList>
            </IonCardContent>
          </IonCard>

          <SubscriptionManagement />

          <IonCard>
            <IonCardContent>
              <IonButton
                expand="block"
                fill="outline"
                color="danger"
                onClick={handleDeleteAccount}
                disabled={isDeleting}
              >
                <IonIcon icon={trash} slot="start" />
                {isDeleting ? 'Deleting Account...' : 'Delete Account'}
              </IonButton>
            </IonCardContent>
          </IonCard>
        </div>
      </IonContent>

      {/* Initial confirmation dialog explaining subscription requirements */}
      <CustomDialog
        isOpen={showInitialConfirmAlert}
        onDidDismiss={() => setShowInitialConfirmAlert(false)}
        title="Delete Account"
        dialogType="warning"
        body={
          <div>
            <p>
              Before proceeding, please note that you are responsible for
              canceling any active subscriptions through your app store (Google
              Play or Apple App Store).
            </p>
          </div>
        }
        buttons={[
          {
            text: 'Cancel',
            role: 'cancel',
          },
          {
            text: 'Continue',
            role: 'confirm',
            handler: proceedWithDeletion,
          },
        ]}
      />

      {/* Final account deletion confirmation dialog */}
      <CustomDialog
        isOpen={showDeleteAlert}
        onDidDismiss={() => setShowDeleteAlert(false)}
        title="Delete Account"
        dialogType="warning"
        body={
          <div>
            <p>Are you sure you want to delete your account?</p>
            <p>
              <strong>
                This action cannot be undone. All your data will be permanently
                deleted immediately.
              </strong>
            </p>
          </div>
        }
        buttons={[
          {
            text: 'Cancel',
            role: 'cancel',
          },
          {
            text: 'Delete Account',
            role: 'destructive',
            handler: confirmDeleteAccount,
          },
        ]}
      />

      {/* Success Dialog */}
      <CustomDialog
        isOpen={showSuccessDialog}
        onDidDismiss={() => setShowSuccessDialog(false)}
        title="Account Deleted Successfully"
        dialogType="info"
        body={
          <div>
            <p>
              Your account and all associated data have been permanently deleted.
            </p>
            <p>
              <strong>Remember to cancel any active subscriptions through your app store.</strong>
            </p>
            <p>
              You will be redirected in 3 seconds.
            </p>
          </div>
        }
        buttons={[
          {
            text: 'OK',
            role: 'cancel',
          },
        ]}
      />

      {/* Error Toast */}
      <IonToast
        isOpen={showErrorToast}
        onDidDismiss={() => setShowErrorToast(false)}
        message="Failed to delete account. Please try again or contact support."
        duration={5000}
        color="danger"
        position="top"
      />
    </IonPage>
  );
};

export default AccountPage;
