/**
 * Receipt detail page (receipt itemized-association plan, D7 / slice 5a).
 *
 * A full page replaces the cramped review dialog: the receipt opens on its own
 * deep-linkable route with an EBToolbar header (Back + Save). The review/edit
 * body is the shared `ReceiptReviewContent` (image, editable fields, itemize,
 * link/refund, retry); below it sits `ReceiptAssociation` (the event-grouped
 * itemized split + needs-mapping section).
 *
 * The page owns the single commit. There is ONE Save (in the toolbar): it
 * persists the field edits AND posts the itemized split to the budget, then
 * STAYS on the page so the user sees it land as "Added to budget". Save is gated
 * until every product is mapped (the split is ready). Back is guarded: leaving
 * with unsaved field edits or an uncommitted split prompts a discard confirm,
 * mirroring the StandardModalLayout "Discard Changes?" flow the modals use.
 */

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useLocation, useParams } from 'react-router';
import { IonContent, IonPage, IonToast, useIonAlert } from '@ionic/react';
import { chevronBackOutline, saveOutline } from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { IconButton } from '@/core/components/IconButton';
import { useNavigation } from '@/core/hooks/useNavigation';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { useSetAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import ReceiptReviewContent, {
  type ReceiptReviewContentHandle,
} from '../components/ReceiptReviewContent';
import ReceiptAssociation, {
  type ReceiptAssociationHandle,
  type AssociationCommitState,
} from '../components/ReceiptAssociation';
import ReceiptDeleteDialog from '../components/ReceiptDeleteDialog';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import { receiptApiService } from '../services/ReceiptApiService';
import '../receipts.scss';

interface RouteParams {
  budgetId: string;
  receiptId: string;
}

const INITIAL_ASSOC: AssociationCommitState = {
  itemized: false,
  unmappedCount: 0,
  canCommit: false,
  dirty: false,
  posted: false,
  reason: null,
};

const ReceiptDetailPage: React.FC = () => {
  const { budgetId, receiptId } = useParams<RouteParams>();
  const { search } = useLocation();
  const { goBack } = useNavigation();
  const setConfig = useSetAppHeaderConfig();
  const { presentSuccess } = useAppToast();
  const { requestOrThrow } = useApiRequest();
  const [presentAlert] = useIonAlert();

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
  const assocRef = useRef<ReceiptAssociationHandle>(null);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Uncommitted work, reported up by the two children: edited fields and the
  // split's commit-readiness. Together they drive Save enablement + the guard.
  const [fieldsDirty, setFieldsDirty] = useState(false);
  const [assoc, setAssoc] = useState<AssociationCommitState>(INITIAL_ASSOC);
  const [showDelete, setShowDelete] = useState(false);

  useEffect(() => {
    setConfig({ featureName: 'Receipts', contextName: 'Review Receipt' });
    return () => setConfig({});
  }, [setConfig]);

  // The single commit: persist field edits, then post (or re-post) the split to
  // the budget. Stays on the page so the user sees it settle as "Added to budget".
  const handleSave = useCallback(async () => {
    setSaving(true);
    try {
      if (fieldsDirty) await contentRef.current?.save();
      const posted = (await assocRef.current?.commit()) ?? false;
      presentSuccess(
        posted ? 'Receipt added to your budget.' : 'Receipt saved.',
      );
    } catch (e) {
      setSaveError(
        e instanceof Error ? e.message : 'Could not save the receipt',
      );
    } finally {
      setSaving(false);
    }
  }, [fieldsDirty, presentSuccess]);

  // Save is offered once loaded and enabled only when there is something to
  // commit AND the split is ready: every product mapped (D-choice: disabled until
  // mapped), plus either edited fields or a postable split.
  const canSave =
    !saving && assoc.unmappedCount === 0 && (fieldsDirty || assoc.canCommit);

  // Anything the user would lose by leaving now (edited fields OR a postable split
  // that has not been saved yet OR a changed-since-posted split). Mirrors `canSave`
  // so that whenever Save is offered, Back warns - a freshly scanned receipt whose
  // products auto-map has canCommit=true / dirty=false, which the old dirty-only
  // guard let slip past with no prompt. Gates the discard confirm on Back.
  const hasUnsavedChanges = fieldsDirty || assoc.dirty || assoc.canCommit;

  const handleBack = useCallback(async () => {
    if (saving) return;
    if (hasUnsavedChanges) {
      const discard = await new Promise<boolean>((resolve) => {
        presentAlert({
          header: 'Discard Changes?',
          message:
            'You have unsaved changes. Are you sure you want to discard them?',
          buttons: [
            { text: 'Cancel', role: 'cancel', handler: () => resolve(false) },
            {
              text: 'Discard',
              role: 'destructive',
              handler: () => resolve(true),
            },
          ],
        });
      });
      if (!discard) return;
    }
    goBack();
  }, [saving, hasUnsavedChanges, presentAlert, goBack]);

  // Delete the receipt. keepTransactions chooses whether its posted budget
  // transactions survive (balance unchanged) or are reversed (balance restored).
  // requestOrThrow toasts + throws on failure so the dialog re-enables; on success
  // we leave the page back to the list.
  const handleDelete = useCallback(
    async (keepTransactions: boolean) => {
      await requestOrThrow(
        (opts) =>
          receiptApiService.delete(budgetId, receiptId, {
            ...opts,
            keepTransactions,
          }),
        {
          context: 'delete receipt',
          successMessage: 'Receipt deleted',
          awaitSSEConfirmation: true,
        },
      );
      goBack();
    },
    [budgetId, receiptId, requestOrThrow, goBack],
  );

  const toolbarActions = useMemo<EBToolbarItem[]>(
    () =>
      loaded
        ? [
            {
              id: 'delete',
              icon: 'Trash',
              isLucideIcon: true,
              label: 'Delete receipt',
              testId: 'receipt-detail-delete',
              disabled: saving,
              onClick: () => setShowDelete(true),
            },
            {
              id: 'save',
              icon: saveOutline,
              label: 'Save',
              testId: 'receipt-detail-save',
              disabled: !canSave,
              onClick: () => void handleSave(),
            },
          ]
        : [],
    [loaded, canSave, saving, handleSave],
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
              onClick={() => void handleBack()}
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
            onDirtyChange={setFieldsDirty}
          />
          <ReceiptAssociation
            ref={assocRef}
            key={`assoc-${receiptId}`}
            budgetId={budgetId}
            receiptId={receiptId}
            targetEvent={targetEvent}
            onStateChange={setAssoc}
          />
        </div>
        {/* One centered spinner for the whole page while the receipt loads (the
            HistoryPage pattern). The two body sections render nothing until then,
            so there is never a second spinner. Sits below the toolbar so Back
            stays reachable during the load. */}
        {!loaded && (
          <div
            className="receipt-detail__loading"
            data-testid="receipt-detail-loading"
          >
            <DelayedSpinner delay={0} />
          </div>
        )}
        <IonToast
          isOpen={saveError !== null}
          message={saveError ?? ''}
          duration={5000}
          onDidDismiss={() => setSaveError(null)}
          data-testid="receipt-detail-save-error"
        />
      </IonContent>
      <ReceiptDeleteDialog
        isOpen={showDelete}
        onClose={() => setShowDelete(false)}
        posted={assoc.posted}
        onConfirm={handleDelete}
      />
    </IonPage>
  );
};

export default ReceiptDetailPage;
