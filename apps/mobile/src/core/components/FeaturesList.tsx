import React from 'react';
import './FeaturesList.scss';

interface FeaturesListProps {
  className?: string;
  variant?: 'full' | 'inline';
  color?: string;
}

const FeaturesList: React.FC<FeaturesListProps> = ({
  className,
  variant = 'full',
  color,
}) => {
  if (variant === 'inline') {
    const style = color
      ? ({ color, '--features-list-color': color } as React.CSSProperties)
      : undefined;
    return (
      <div
        className={`features-list--inline${className ? ` ${className}` : ''}`}
        style={style}
      >
        <span>Plan</span>
        <span className="features-list__bullet" />
        <span>Adapt</span>
        <span className="features-list__bullet" />
        <span>
          Re
          <span className="features-list__umbrella" />
          ax
        </span>
      </div>
    );
  }

  const style = color
    ? ({ '--features-list-color': color } as React.CSSProperties)
    : undefined;

  return (
    <ul
      className={`features-list${className ? ` ${className}` : ''}`}
      style={style}
    >
      <li className="features-list__item">
        <strong>Plan</strong>
        <p>Schedule your income and expenses to see your future cash flow</p>
      </li>

      <li className="features-list__item">
        <strong>Adapt</strong>
        <p>Adjust your budget as life changes and stay on track</p>
      </li>

      <li className="features-list__item">
        <strong>
          Re
          <span className="features-list__umbrella" />
          ax
        </strong>
        <p>Know exactly what you can afford before you spend</p>
      </li>
    </ul>
  );
};

export default FeaturesList;
