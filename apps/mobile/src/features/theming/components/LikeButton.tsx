import { IonButton } from '@ionic/react';
import { heart, heartOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';

interface LikeButtonProps {
  likeCount: number;
  isLiked: boolean;
  onClick: (e: React.MouseEvent) => void;
}

/** Format large numbers compactly (e.g., 13897 → "14K") */
const formatCount = (count: number): string => {
  if (count < 1000) return String(count);
  return new Intl.NumberFormat('en', {
    notation: 'compact',
    maximumFractionDigits: 0,
  }).format(count);
};

export function LikeButton({ likeCount, isLiked, onClick }: LikeButtonProps) {
  return (
    <IonButton
      fill="clear"
      onClick={onClick}
      style={
        {
          width: '50px',
          margin: 0,
          '--padding-start': 0,
          '--padding-end': 0,
        } as React.CSSProperties
      }
    >
      <div
        style={{
          position: 'relative',
          width: '50px',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon
          ionIcon={isLiked ? heart : heartOutline}
          color={
            isLiked ? 'var(--ion-color-danger)' : 'var(--ion-color-medium)'
          }
          style={{ fontSize: '22px' }}
        />
        <span
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: '50px',
            height: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '10px',
            fontWeight: 600,
            color: isLiked ? 'white' : 'var(--ion-color-medium)',
            pointerEvents: 'none',
          }}
        >
          {formatCount(likeCount)}
        </span>
      </div>
    </IonButton>
  );
}
