/**
 * AmazonProductCard
 *
 * Displays an Amazon product recommendation matched via category keywords.
 * Single Responsibility: Render product card and handle click tracking.
 */

import React from 'react';
import { IonCard, IonButton, IonIcon } from '@ionic/react';
import { starSharp, openOutline } from 'ionicons/icons';
import type { AmazonProduct } from '@/api/offers.api';
import './AmazonProductCard.scss';

interface AmazonProductCardProps {
  product: AmazonProduct;
  onClickTracked: (product: AmazonProduct) => void;
}

export const AmazonProductCard: React.FC<AmazonProductCardProps> = ({
  product,
  onClickTracked,
}) => {
  const handleClick = () => {
    onClickTracked(product);
    window.open(product.affiliateLink, '_blank', 'noopener,noreferrer');
  };

  const formatPrice = (cents: number | null): string => {
    if (cents === null) return '';
    return `$${(cents / 100).toFixed(2)}`;
  };

  return (
    <IonCard className="amazon-product-card" button onClick={handleClick}>
      {product.imageUrl && (
        <div className="amazon-product-card__image">
          <img src={product.imageUrl} alt={product.name} loading="lazy" />
        </div>
      )}
      <div className="amazon-product-card__content">
        <h3 className="amazon-product-card__name">{product.name}</h3>

        <div className="amazon-product-card__meta">
          <span className="amazon-product-card__rating">
            <IonIcon icon={starSharp} color="warning" />
            {product.rating.toFixed(1)}
          </span>
          {product.priceCents && (
            <span className="amazon-product-card__price">
              {formatPrice(product.priceCents)}
            </span>
          )}
        </div>

        <IonButton
          fill="outline"
          size="small"
          expand="block"
          className="amazon-product-card__button"
        >
          <IonIcon icon={openOutline} slot="end" />
          View on Amazon
        </IonButton>
      </div>
    </IonCard>
  );
};

export default AmazonProductCard;
