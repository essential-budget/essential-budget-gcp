import React from 'react';
import { IonIcon } from '@ionic/react';
import {
  walletOutline,
  trendingDownOutline,
  pricetagsOutline,
  calendarNumberOutline,
  documentTextOutline,
} from 'ionicons/icons';
import { HelpAccordion } from '@/core/components/HelpAccordion';

/**
 * Collapsed one-line explainer on the Receipts tab ("What do I get from
 * scanning my receipts?"). Leads with the unbiased price-comparison promise;
 * claims mirror shipped behavior in docs/user-documentation/receipts.md; the
 * funding line discloses the anonymized aggregate price-data sale (single
 * Community Prices opt-in).
 */

interface Benefit {
  icon: string;
  title: string;
  body: string;
}

const BENEFITS: Benefit[] = [
  {
    icon: walletOutline,
    title: 'Automatic budgeting.',
    body: 'Each receipt files itself as itemized spending in your budget.',
  },
  {
    icon: trendingDownOutline,
    title: 'Price insights.',
    body: 'Track what you pay over time and which store is cheapest',
  },
  {
    icon: pricetagsOutline,
    title: 'Local price comparison.',
    body: 'See how your prices compare with shoppers nearby.',
  },
  {
    icon: calendarNumberOutline,
    title: 'Year and Month in Receipts.',
    body: 'A free, shareable recap of your grocery spending.',
  },
  {
    icon: documentTextOutline,
    title: 'Tax tracking.',
    body: 'Flag deductible purchases and export a free year-end tax report.',
  },
];

const ReceiptScanBenefits: React.FC = () => (
  <HelpAccordion
    title="What do I get from scanning my receipts?"
    // The receipt list below brings its own divider, so the accordion's
    // default bottom margin would only add dead space above it.
    className="help-accordion--flush"
  >
    <div className="receipt-scan-benefits">
      <p className="receipt-scan-benefits__lead">
        <strong>True price comparisons.</strong> Your own prices and prices
        shared by your community, from real receipts and not influenced by ads
        or cash-back programs.
      </p>
      <ul className="receipt-scan-benefits__list">
        {BENEFITS.map((benefit) => (
          <li key={benefit.title} className="receipt-scan-benefits__item">
            <IonIcon
              icon={benefit.icon}
              className="receipt-scan-benefits__icon"
              aria-hidden="true"
            />
            <span className="receipt-scan-benefits__text">
              <strong>{benefit.title}</strong> {benefit.body}
            </span>
          </li>
        ))}
      </ul>
    </div>
  </HelpAccordion>
);

export default ReceiptScanBenefits;
