/**
 * ProfileToolbar - Toolbar for profile page with edit functionality
 *
 * Features:
 * - Edit button (pencil icon) for editing own profile
 * - Uses same icon style as BudgetsToolbar
 */

import React from 'react';
import { IonToolbar, IonButtons, IonButton, IonIcon } from '@ionic/react';

interface ProfileToolbarProps {
  isOwnProfile: boolean;
  onEdit: () => void;
}

const ProfileToolbar: React.FC<ProfileToolbarProps> = ({
  isOwnProfile,
  onEdit,
}) => {
  if (!isOwnProfile) {
    return null;
  }

  return (
    <IonToolbar>
      <IonButtons slot="end">
        <IonButton
          onClick={onEdit}
          title="Edit Profile"
          aria-label="Edit Profile"
          shape="round"
        >
          <IonIcon
            className="lucide-icon"
            slot="icon-only"
            src="/assets/icons/pencil.svg"
          />
        </IonButton>
      </IonButtons>
    </IonToolbar>
  );
};

export default ProfileToolbar;
