import { IonText } from '@ionic/react';

/** In-place duplicate notice. Save stays available; this is not a dialog. */
export function DuplicateWarningNote({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <IonText color="warning">
      <p role="status" style={{ margin: '8px 0' }}>
        {text}
      </p>
    </IonText>
  );
}
