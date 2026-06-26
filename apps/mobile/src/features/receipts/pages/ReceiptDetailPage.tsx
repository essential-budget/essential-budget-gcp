/**
 * Receipt detail page (receipt itemized-association plan, D7 / slice 5a).
 *
 * A full page replaces the cramped review dialog: the receipt opens on its own
 * deep-linkable route with an EBToolbar header (Back + Save) instead of a modal.
 * The review/edit body is the shared `ReceiptReviewContent` (image, editable
 * fields, itemize, link/refund, retry) - the same component the legacy modal
 * still hosts, so there is no duplicated form. The page owns only its chrome:
 * Back (goBack) and a Save action that delegates to the content's imperative
 * `save()` and surfaces any failure as a toast (the page has no
 * StandardModalLayout to do it).
 *
 * Below the review body sits `ReceiptAssociation` (slice 5b): the event-grouped
 * itemized split, the needs-mapping section, and the sticky Confirm footer. 5a
 * established the page, its route, and the primary navigation in.
 */

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useLocation, useParams } from 'react-router';
import { IonContent, IonPage, IonToast } from '@ionic/react';
import { checkmarkOutline, chevronBackOutline } from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { IconButton } from '@/core/components/IconButton';
import { useNavigation } from '@/core/hooks/useNavigation';
import { useSetAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import ReceiptReviewContent, {
  type ReceiptReviewContentHandle,
} from '../components/ReceiptReviewContent';
import ReceiptAssociation from '../components/ReceiptAssociation';
import '../receipts.scss';

interface RouteParams {
  budgetId: string;
  receiptId: string;
}

const ReceiptDetailPage: React.FC = () => {
  const { budgetId, receiptId } = useParams<RouteParams>();
  const { search } = useLocation();
  const { goBack } = useNavigation();
  const setConfig = useSetAppHeaderConfig();

  // Slice 8 (D5): when opened from inside an event, the event rides the URL as
  // ?evSch=&evPos= so the association pre-selects it as the target for the
  // receipt's products. Absent / malformed -> no pre-target (the default flow).
  const targetEvent = useMemo<
    { schId: string; pos: number } | undefined
  >(() => {
    const params = new URLSearchParams(search);
    const schId = params.get('evSch');
    const posStr = params.get('evPos');
    if (!schId || posStr === null) return undefined;
    const pos = Number(posStr);
    return Number.isInteger(pos) ? { schId, pos } : undefined;
  }, [search]);
  const contentRef = useRef<ReceiptReviewContentHandle>(null);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    setConfig({ featureName: 'Receipts', contextName: 'Review Receipt' });
    return () => setConfig({});
  }, [setConfig]);

  const handleSave = useCallback(async () => {
    setSaving(true);
    try {
      await contentRef.current?.save();
    } catch (e) {
      setSaveError(
        e instanceof Error ? e.message : 'Could not save the receipt',
      );
    } finally {
      setSaving(false);
    }
  }, []);

  // Save lives in the toolbar (no modal header here); shown once the detail has
  // loaded and disabled while a save is in flight.
  const toolbarActions = useMemo<EBToolbarItem[]>(
    () =>
      loaded
        ? [
            {
              id: 'save',
              icon: checkmarkOutline,
              label: 'Save',
              testId: 'receipt-detail-save',
              disabled: saving,
              onClick: () => void handleSave(),
            },
          ]
        : [],
    [loaded, saving, handleSave],
  );

  return (
    <IonPage>
      <IonContent>
        <EBToolbar
          testId="receipt-detail-toolbar"
          disableOverflow
          leftContent={
            <IconButton
              ionIcon={chevronBackOutline}
              ariaLabel="Back to receipts"
              onClick={goBack}
            />
          }
          rightItems={toolbarActions}
        />
        <div className="receipt-detail">
          <ReceiptReviewContent
            ref={contentRef}
            key={receiptId}
            budgetId={budgetId}
            receiptId={receiptId}
            onDone={goBack}
            onLoadedChange={setLoaded}
          />
          <ReceiptAssociation
            key={`assoc-${receiptId}`}
            budgetId={budgetId}
            receiptId={receiptId}
            targetEvent={targetEvent}
          />
        </div>
        <IonToast
          isOpen={saveError !== null}
          message={saveError ?? ''}
          duration={5000}
          onDidDismiss={() => setSaveError(null)}
          data-testid="receipt-detail-save-error"
        />
      </IonContent>
    </IonPage>
  );
};

export default ReceiptDetailPage;
