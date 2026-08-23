/**
 * Settlement reconciliation cards (receipt plan 1, 7.7; re-pointed to itemized
 * posting in Step 3b): rides the existing match-verification UI. For each
 * incoming bank charge that looks like the twin of a receipt that already posted
 * its actuals (itemized), one card with one-tap Confirm ("It's the Same
 * Purchase": the bank charge is marked already-accounted, so it never re-appears
 * and never double-counts) or Dismiss ("Keep Both": never proposed again).
 */

import React, { useEffect, useState } from 'react';
import {
  IonButton,
  IonCard,
  IonCardContent,
  IonLabel,
  IonNote,
} from '@ionic/react';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { DateUtils } from '@my-eb-app/shared';
import { useDateFormatPreference } from '@/core/contexts/DateFormatContext';
import {
  receiptApiService,
  type ReceiptSettlementCandidate,
} from '../services/ReceiptApiService';
import { formatCents } from '../utils/receiptMoney';
import '../receipts.scss';

interface ReceiptSettlementCardsProps {
  budgetId: string;
  transactions: Array<{
    hash?: string;
    date: string;
    description: string;
    amount: number;
    accountId?: string;
  }>;
  /** Called after a confirm so the caller can drop the bank transaction
   * from its own match list (the purchase is now accounted for). */
  onReconciled?: (bankHash: string) => void;
}

const ReceiptSettlementCards: React.FC<ReceiptSettlementCardsProps> = ({
  budgetId,
  transactions,
  onReconciled,
}) => {
  const dateFormat = useDateFormatPreference();
  const { request } = useApiRequest();
  const [candidates, setCandidates] = useState<ReceiptSettlementCandidate[]>(
    [],
  );

  useEffect(() => {
    const withHashes = transactions.filter(
      (t): t is typeof t & { hash: string } => !!t.hash,
    );
    if (withHashes.length === 0) return;
    let cancelled = false;
    void receiptApiService
      .reconcileCheck(budgetId, withHashes)
      .then((found) => {
        if (!cancelled) setCandidates(found);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [budgetId, transactions]);

  const dropCandidate = (bankHash: string, receiptId: string) => {
    setCandidates((current) =>
      current.filter(
        (c) => !(c.bankHash === bankHash && c.receiptId === receiptId),
      ),
    );
  };

  const handleConfirm = async (candidate: ReceiptSettlementCandidate) => {
    await request(
      (opts) =>
        receiptApiService.reconcileApply(
          budgetId,
          candidate.receiptId,
          {
            hash: candidate.bankHash,
            date: candidate.bankDate,
            description: candidate.bankDescription,
            amount: candidate.bankAmount,
          },
          opts,
        ),
      {
        context: 'reconcile receipt settlement',
        successMessage: 'Matched to your scanned receipt',
        awaitSSEConfirmation: true,
        onSuccess: () => {
          dropCandidate(candidate.bankHash, candidate.receiptId);
          onReconciled?.(candidate.bankHash);
        },
      },
    );
  };

  const handleDismiss = async (candidate: ReceiptSettlementCandidate) => {
    await request(
      (opts) =>
        receiptApiService.reconcileDismiss(
          budgetId,
          candidate.receiptId,
          candidate.bankHash,
          opts,
        ),
      {
        context: 'dismiss receipt settlement',
        awaitSSEConfirmation: true,
        onSuccess: () => dropCandidate(candidate.bankHash, candidate.receiptId),
      },
    );
  };

  if (candidates.length === 0) return null;

  return (
    <div data-testid="settlement-cards">
      {candidates.map((candidate) => (
        <IonCard
          key={`${candidate.receiptId}:${candidate.bankHash}`}
          data-testid="settlement-card"
        >
          <IonCardContent>
            <IonLabel>
              <h2>Possible duplicate</h2>
              <p>
                New from your bank: {candidate.bankDescription},{' '}
                {DateUtils.formatDate(
                  new Date(`${candidate.bankDate}T12:00:00Z`),
                  dateFormat,
                )}
                , {formatCents(candidate.bankAmount)}
              </p>
              <p>
                Already on your budget from a receipt you scanned:{' '}
                {candidate.receiptMerchant ?? 'Receipt'},{' '}
                {DateUtils.formatDate(
                  new Date(`${candidate.receiptDate}T12:00:00Z`),
                  dateFormat,
                )}
                , {formatCents(candidate.receiptTotal)}
              </p>
              {candidate.tipDelta > 0 && (
                <IonNote>
                  Difference of {formatCents(candidate.tipDelta)} (tip?)
                </IonNote>
              )}
            </IonLabel>
            <div className="settlement-card-actions">
              <IonButton
                fill="outline"
                onClick={() => void handleDismiss(candidate)}
                data-testid="settlement-keep-both"
              >
                Keep Both
              </IonButton>
              <IonButton
                onClick={() => void handleConfirm(candidate)}
                data-testid="settlement-confirm"
              >
                It&apos;s the Same Purchase
              </IonButton>
            </div>
          </IonCardContent>
        </IonCard>
      ))}
    </div>
  );
};

export default ReceiptSettlementCards;
