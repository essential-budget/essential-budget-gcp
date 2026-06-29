/**
 * Year-end tax report (receipt plan 1, 7.10). Free for everyone (no premium
 * gate; runs no AI), over a calendar-year selector: deductible line items
 * with allocated tax
 * shares grouped by category, a coverage note nudging completeness, and
 * PDF (primary), CSV, and images-ZIP exports - generated on demand and
 * streamed, never stored server-side.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  IonButton,
  IonCheckbox,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonSelect,
  IonSelectOption,
  IonSpinner,
} from '@ionic/react';
import { saveAs } from 'file-saver';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import InfoPopover from '@/core/components/InfoPopover';
import { ApiClient } from '@/services/api/ApiClient';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import { formatCents } from './ItemizeReceiptDialog';
import '../receipts.scss';

interface TaxReportGroup {
  category: string;
  itemCount: number;
  subtotalCents: number;
  taxCents: number;
}

interface TaxReportPriorYearAdjustment {
  refundId: string;
  merchant: string | null;
  refundDate: string | null;
  originalMerchant: string | null;
  originalDate: string | null;
  amountCents: number;
}

// Plan 5 Phase 2 (R7): an unlinked refund-shaped receipt the matcher thinks
// belongs to a deductible purchase. A nudge to review, never auto-applied.
interface TaxReportUnlinkedRefund {
  refundId: string;
  merchant: string | null;
  refundDate: string | null;
  originalId: string;
  originalMerchant: string | null;
  originalDate: string | null;
}

interface TaxReportSummary {
  year: number;
  deductibleItemCount: number;
  deductibleSubtotalCents: number;
  allocatedTaxCents: number;
  totalCents: number; // gross total (subtotal + allocated tax)
  // Plan 5 refund netting (R3/R4).
  refundAdjustmentsCents: number;
  netDeductibleCents: number;
  overRefundedCount: number;
  currencyMismatchCount: number;
  priorYearAdjustments: TaxReportPriorYearAdjustment[];
  priorYearAdjustmentsCents: number;
  unlinkedRefundCount: number;
  unlinkedRefunds: TaxReportUnlinkedRefund[];
  anyEstimated: boolean;
  groups: TaxReportGroup[];
  receiptsInYear: number;
  notItemizedReceipts: number;
}

interface TaxReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  budgetId: string;
  currency?: string;
  /** Opens the receipts list filtered to not-itemized (coverage nudge). */
  onReviewNotItemized?: () => void;
}

const TaxReportModal: React.FC<TaxReportModalProps> = ({
  isOpen,
  onClose,
  budgetId,
  currency = 'USD',
  onReviewNotItemized,
}) => {
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [report, setReport] = useState<TaxReportSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [includeImages, setIncludeImages] = useState(true);
  const [exporting, setExporting] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setReport(null);
    setError(null);
    void ApiClient.getInstance()
      .request<{
        report: TaxReportSummary;
      }>('GET', `/api/budgets/${budgetId}/receipts/tax-report?year=${year}`)
      .then((response) => {
        if (!cancelled) setReport(response.report);
      })
      .catch((requestError) => {
        if (!cancelled) {
          setError(
            requestError instanceof Error
              ? requestError.message
              : 'Could not build the report',
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, budgetId, year]);

  const download = useCallback(
    async (suffix: string, filename: string) => {
      setExporting(suffix);
      try {
        const response = await fetchWithAuth(
          `/api/budgets/${budgetId}/receipts/${suffix}?year=${year}${suffix === 'tax-report.pdf' && includeImages ? '&images=1' : ''}`,
          { method: 'GET' },
        );
        if (!response.ok) throw new Error('Export failed');
        saveAs(await response.blob(), filename);
      } catch {
        setError('Export failed. Please try again.');
      } finally {
        setExporting(null);
      }
    },
    [budgetId, year, includeImages],
  );

  const years = Array.from({ length: 6 }, (_, i) => currentYear - i);

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={`Tax Report ${year}`}
      hideSave
    >
      <IonList>
        <IonItem>
          <IonSelect
            label="Year"
            value={year}
            onIonChange={(e) => setYear(e.detail.value)}
            interface="popover"
          >
            {years.map((y) => (
              <IonSelectOption key={y} value={y}>
                {y}
              </IonSelectOption>
            ))}
          </IonSelect>
        </IonItem>

        {error && (
          <IonItem lines="none">
            <IonNote color="danger" data-testid="tax-report-error">
              {error}
            </IonNote>
          </IonItem>
        )}

        {!report && !error && (
          <IonItem lines="none">
            <IonSpinner data-testid="tax-report-loading" />
          </IonItem>
        )}

        {report && (
          <>
            <IonItem lines="none" data-testid="tax-report-summary">
              <IonLabel className="ion-text-wrap">
                <p>Deductible items: {report.deductibleItemCount}</p>
                <p>
                  Deductible subtotal:{' '}
                  {formatCents(report.deductibleSubtotalCents, currency)}
                </p>
                <p>
                  Allocated sales tax
                  {report.anyEstimated ? ' (includes estimates)' : ''}:{' '}
                  {formatCents(report.allocatedTaxCents, currency)}
                </p>
                {/* R3: gross / refund / net shown separately, never one
                    silently-reduced number. The refund line appears only when
                    there is something to net. */}
                {report.refundAdjustmentsCents > 0 && (
                  <>
                    <p data-testid="report-gross">
                      Gross deductible:{' '}
                      {formatCents(report.totalCents, currency)}
                    </p>
                    <p data-testid="report-refunds">
                      Refunds applied: -
                      {formatCents(report.refundAdjustmentsCents, currency)}
                    </p>
                  </>
                )}
                <h2 data-testid="report-net">
                  Net deductible:{' '}
                  {formatCents(report.netDeductibleCents, currency)}
                </h2>
                {report.overRefundedCount > 0 && (
                  <p
                    className="receipt-report-note"
                    data-testid="over-refund-note"
                  >
                    Refunds exceeded the deductible on{' '}
                    {report.overRefundedCount} receipt
                    {report.overRefundedCount === 1 ? '' : 's'}; net is floored
                    at {formatCents(0, currency)}.
                  </p>
                )}
                {report.currencyMismatchCount > 0 && (
                  <p className="receipt-report-note">
                    {report.currencyMismatchCount} linked refund
                    {report.currencyMismatchCount === 1 ? ' was' : 's were'} in
                    a different currency and not applied.
                  </p>
                )}
              </IonLabel>
            </IonItem>

            {report.groups.length > 0 && (
              <>
                <IonItem lines="none">
                  <IonLabel>
                    <h3>By category</h3>
                  </IonLabel>
                </IonItem>
                {report.groups.map((group) => (
                  <IonItem key={group.category} lines="none">
                    <IonLabel>{group.category}</IonLabel>
                    <IonNote slot="end">
                      {group.itemCount} item{group.itemCount === 1 ? '' : 's'}
                      {' · '}
                      {formatCents(
                        group.subtotalCents + group.taxCents,
                        currency,
                      )}
                    </IonNote>
                  </IonItem>
                ))}
              </>
            )}

            {report.priorYearAdjustments.length > 0 && (
              <>
                <IonItem lines="none">
                  <IonLabel className="ion-text-wrap">
                    <h3>
                      Adjustments received in {report.year} for prior-year
                      deductions
                    </h3>
                    <p className="receipt-report-note">
                      Not subtracted above. How to treat these is your or your
                      CPA&apos;s call.
                    </p>
                  </IonLabel>
                </IonItem>
                {report.priorYearAdjustments.map((adj) => (
                  <IonItem
                    key={adj.refundId}
                    lines="none"
                    data-testid="prior-year-adjustment"
                  >
                    <IonLabel className="ion-text-wrap">
                      {adj.merchant ?? 'Refund'}
                      {adj.refundDate ? ` (${adj.refundDate})` : ''} for{' '}
                      {adj.originalMerchant ?? 'a prior purchase'}
                      {adj.originalDate ? ` (${adj.originalDate})` : ''}
                    </IonLabel>
                    <IonNote slot="end">
                      {formatCents(adj.amountCents, currency)}
                    </IonNote>
                  </IonItem>
                ))}
              </>
            )}

            {report.unlinkedRefundCount > 0 && (
              <>
                <IonItem lines="none" data-testid="unlinked-refunds">
                  <IonLabel className="ion-text-wrap">
                    <h3>
                      {report.unlinkedRefundCount} possible refund
                      {report.unlinkedRefundCount === 1 ? '' : 's'} not
                      accounted for
                    </h3>
                    <p className="receipt-report-note">
                      These look like refunds or credits for a deductible
                      purchase but are not linked yet, so nothing is subtracted
                      for them. Open each receipt to review and link it.
                    </p>
                  </IonLabel>
                </IonItem>
                {report.unlinkedRefunds.map((u) => (
                  <IonItem
                    key={u.refundId}
                    lines="none"
                    data-testid="unlinked-refund"
                  >
                    <IonLabel className="ion-text-wrap">
                      {u.merchant ?? 'Refund'}
                      {u.refundDate ? ` (${u.refundDate})` : ''} looks like a
                      refund for {u.originalMerchant ?? 'a purchase'}
                      {u.originalDate ? ` (${u.originalDate})` : ''}
                    </IonLabel>
                  </IonItem>
                ))}
              </>
            )}

            <IonItem lines="none" data-testid="coverage-note">
              <IonLabel className="ion-text-wrap">
                <p>
                  From {report.receiptsInYear} receipt
                  {report.receiptsInYear === 1 ? '' : 's'}.{' '}
                  {report.notItemizedReceipts > 0 && (
                    <>
                      {report.notItemizedReceipts} receipt
                      {report.notItemizedReceipts === 1 ? '' : 's'} this year{' '}
                      {report.notItemizedReceipts === 1 ? 'is' : 'are'} not
                      itemized.
                    </>
                  )}
                </p>
              </IonLabel>
              {report.notItemizedReceipts > 0 && onReviewNotItemized && (
                <IonButton
                  slot="end"
                  fill="clear"
                  onClick={onReviewNotItemized}
                >
                  Review them
                </IonButton>
              )}
            </IonItem>

            <IonItem lines="none">
              <IonCheckbox
                checked={includeImages}
                onIonChange={(e) => setIncludeImages(e.detail.checked)}
                labelPlacement="end"
                justify="start"
              >
                Include receipt images in PDF
              </IonCheckbox>
              <span slot="end">
                <InfoPopover
                  content="Adds a copy of each receipt image into the PDF. The CSV file and the images download already include them, so this only changes the PDF."
                  iconSize={18}
                />
              </span>
            </IonItem>

            <div
              className="tax-report-exports"
              data-testid="tax-report-exports"
            >
              <IonButton
                disabled={exporting !== null}
                onClick={() =>
                  void download('tax-report.pdf', `tax-report-${year}.pdf`)
                }
              >
                {exporting === 'tax-report.pdf' ? <IonSpinner /> : 'Export PDF'}
              </IonButton>
              <IonButton
                fill="outline"
                disabled={exporting !== null}
                onClick={() =>
                  void download('tax-report.csv', `tax-report-${year}.csv`)
                }
              >
                CSV
              </IonButton>
              <IonButton
                fill="outline"
                disabled={exporting !== null}
                onClick={() =>
                  void download(
                    'tax-report-images.zip',
                    `tax-report-images-${year}.zip`,
                  )
                }
              >
                Images ZIP
              </IonButton>
            </div>

            <IonItem lines="none">
              <IonNote className="ion-text-wrap">
                Net subtracts refunds and credits you linked that fall in the
                same tax year and currency; refunds for a prior year are listed
                separately. Generated from your receipts, not tax advice.
              </IonNote>
            </IonItem>
          </>
        )}
      </IonList>
    </StandardModalLayout>
  );
};

export default TaxReportModal;
