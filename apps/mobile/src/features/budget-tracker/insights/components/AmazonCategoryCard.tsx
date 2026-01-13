/**
 * AmazonCategoryCard
 *
 * Displays an Amazon category link for browsing products.
 * Used before PA-API access is available.
 *
 * Single Responsibility: Render category card and handle click tracking.
 */

import React from 'react';
import { IonIcon } from '@ionic/react';
import {
  openOutline,
  trophyOutline,
  flameOutline,
  trendingUpOutline,
  giftOutline,
  homeOutline,
  hammerOutline,
  leafOutline,
  bulbOutline,
  basketOutline,
  phonePortraitOutline,
  laptopOutline,
  desktopOutline,
  gameControllerOutline,
  happyOutline,
  diceOutline,
  pawOutline,
  sparklesOutline,
  manOutline,
  cartOutline,
  nutritionOutline,
  bookOutline,
  headsetOutline,
  pricetagOutline,
  musicalNotesOutline,
  shirtOutline,
  fitnessOutline,
  carOutline,
  constructOutline,
  heartOutline,
  bagHandleOutline,
  medkitOutline,
  briefcaseOutline,
  schoolOutline,
} from 'ionicons/icons';
import type { AmazonCategory } from '@/api/offers.api';
import { useTheme } from '@/core/contexts/ThemeContext';
import './AmazonCategoryCard.scss';

// Map icon names from database to ionicon imports
const iconMap: Record<string, string> = {
  trophy: trophyOutline,
  flame: flameOutline,
  'trending-up': trendingUpOutline,
  gift: giftOutline,
  home: homeOutline,
  hammer: hammerOutline,
  leaf: leafOutline,
  bulb: bulbOutline,
  basket: basketOutline,
  'phone-portrait': phonePortraitOutline,
  laptop: laptopOutline,
  desktop: desktopOutline,
  'game-controller': gameControllerOutline,
  happy: happyOutline,
  dice: diceOutline,
  paw: pawOutline,
  sparkles: sparklesOutline,
  man: manOutline,
  cart: cartOutline,
  nutrition: nutritionOutline,
  book: bookOutline,
  headset: headsetOutline,
  pricetag: pricetagOutline,
  'musical-notes': musicalNotesOutline,
  shirt: shirtOutline,
  fitness: fitnessOutline,
  car: carOutline,
  construct: constructOutline,
  heart: heartOutline,
  medkit: medkitOutline,
  briefcase: briefcaseOutline,
  school: schoolOutline,
};

// Check if a color is too gray/neutral (low saturation)
function isGrayColor(hex: string): boolean {
  const color = hex.replace('#', '');
  const r = parseInt(color.substring(0, 2), 16);
  const g = parseInt(color.substring(2, 4), 16);
  const b = parseInt(color.substring(4, 6), 16);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  // If the difference between max and min is small, it's grayish
  return max - min < 50;
}

// Filter palette to exclude gray colors
function getVibrantColors(palette: string[]): string[] {
  const vibrant = palette.filter((color) => !isGrayColor(color));
  return vibrant.length > 0 ? vibrant : palette;
}

interface AmazonCategoryCardProps {
  category: AmazonCategory;
  index: number;
  onClickTracked: (category: AmazonCategory) => void;
}

export const AmazonCategoryCard: React.FC<AmazonCategoryCardProps> = ({
  category,
  index,
  onClickTracked,
}) => {
  const { palette } = useTheme();
  const vibrantColors = getVibrantColors(palette.pal);

  const handleClick = () => {
    onClickTracked(category);
  };

  const categoryIcon = category.iconName
    ? iconMap[category.iconName] || bagHandleOutline
    : bagHandleOutline;

  const cardColor = vibrantColors[index % vibrantColors.length];

  return (
    <div
      className="amazon-category-card"
      style={{ '--card-color': cardColor } as React.CSSProperties}
    >
      <div className="amazon-category-card__icon-wrapper">
        <IonIcon icon={categoryIcon} className="amazon-category-card__icon" />
      </div>
      <h3 className="amazon-category-card__name">{category.name}</h3>
      <a
        href={category.affiliateLink}
        target="_blank"
        rel="noopener noreferrer"
        className="amazon-category-card__link"
        onClick={handleClick}
      >
        Browse <IonIcon icon={openOutline} />
      </a>
    </div>
  );
};

export default AmazonCategoryCard;
