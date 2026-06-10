import { useState } from 'react';
import type { TransactionMatch } from '../components/MatchReviewModal';

export interface InfoMessage {
  title: string;
  message: string;
  type?: 'info' | 'success' | 'warning';
  actionLabel?: string;
  onAction?: () => void;
}

export interface TransactionMatchingResult {
  showMatchReview: boolean;
  setShowMatchReview: (show: boolean) => void;
  aiMatches: TransactionMatch[];
  setAiMatches: (matches: TransactionMatch[]) => void;
  transactions: any[];
  setTransactions: (transactions: any[]) => void;
  infoMessage: InfoMessage | null;
  infoModalOpen: boolean;
  openMatchReview: (matches: TransactionMatch[], txns: any[]) => void;
  closeMatchReview: () => void;
  showInfo: (
    title: string,
    message: string,
    type?: 'info' | 'success' | 'warning',
    actionLabel?: string,
    onAction?: () => void,
  ) => void;
  closeInfo: () => void;
}

/**
 * Hook for managing transaction matching state (planner mode).
 * Handles match review modal, AI matches, transactions, and info messages.
 */
export function useTransactionMatching(): TransactionMatchingResult {
  const [showMatchReview, setShowMatchReview] = useState(false);
  const [aiMatches, setAiMatches] = useState<TransactionMatch[]>([]);
  const [transactions, setTransactions] = useState<any[]>([]);
  const [infoMessage, setInfoMessage] = useState<InfoMessage | null>(null);
  const [infoModalOpen, setInfoModalOpen] = useState(false);

  const openMatchReview = (matches: TransactionMatch[], txns: any[]) => {
    setAiMatches(matches);
    setTransactions(txns);
    setShowMatchReview(true);
  };

  const closeMatchReview = () => {
    setShowMatchReview(false);
    setAiMatches([]);
    setTransactions([]);
  };

  const showInfo = (
    title: string,
    message: string,
    type: 'info' | 'success' | 'warning' = 'info',
    actionLabel?: string,
    onAction?: () => void,
  ) => {
    setInfoMessage({ title, message, type, actionLabel, onAction });
    setInfoModalOpen(true);
  };

  // Close modal without clearing content - content stays visible during close animation
  const closeInfo = () => {
    setInfoModalOpen(false);
  };

  return {
    showMatchReview,
    setShowMatchReview,
    aiMatches,
    setAiMatches,
    transactions,
    setTransactions,
    infoMessage,
    infoModalOpen,
    openMatchReview,
    closeMatchReview,
    showInfo,
    closeInfo,
  };
}
