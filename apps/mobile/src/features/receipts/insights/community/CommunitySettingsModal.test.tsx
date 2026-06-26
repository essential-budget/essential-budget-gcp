/**
 * CommunitySettingsModal tests (Plan 2.5 layout fix): the toolbar gear menu that
 * replaced the inline geo segments. Single-select radio lists for product + area
 * level; levels with no published data are disabled; choosing fires the change.
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, children, title }: any) =>
    isOpen ? (
      <div data-testid="modal">
        <h1>{title}</h1>
        {children}
      </div>
    ) : null,
}));
vi.mock('@/core/components/InfoPopover', () => ({
  default: () => null,
}));
vi.mock('@ionic/react', () => ({
  IonList: ({ children, ...rest }: any) => (
    <div data-testid={rest['data-testid']}>{children}</div>
  ),
  IonListHeader: ({ children }: any) => <h2>{children}</h2>,
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonItem: ({ children, disabled, ...rest }: any) => (
    <div data-testid={rest['data-testid']} data-disabled={disabled ? '1' : '0'}>
      {children}
    </div>
  ),
  // Radio group surfaces a click->onIonChange path keyed by the radio value.
  IonRadioGroup: ({ children, onIonChange }: any) => (
    <div
      onClick={(e: any) => {
        const v = e.target?.getAttribute?.('data-value');
        if (v) onIonChange?.({ detail: { value: v } });
      }}
    >
      {children}
    </div>
  ),
  IonRadio: ({ value, disabled }: any) => (
    <button data-value={value} disabled={disabled} />
  ),
}));

import CommunitySettingsModal from './CommunitySettingsModal';

const AREA = { country: 'US', state: 'ID', city: 'Boise', postal: '83702' };

describe('CommunitySettingsModal', () => {
  it('disables area levels with no published data', () => {
    render(
      <CommunitySettingsModal
        isOpen
        onClose={vi.fn()}
        geo="S"
        availableLevels={['N', 'S']}
        onGeoChange={vi.fn()}
        area={AREA}
      />,
    );
    expect(screen.getByTestId('community-geo-N').dataset.disabled).toBe('0');
    expect(screen.getByTestId('community-geo-S').dataset.disabled).toBe('0');
    expect(screen.getByTestId('community-geo-C').dataset.disabled).toBe('1');
    expect(screen.getByTestId('community-geo-P').dataset.disabled).toBe('1');
  });

  it('reports the chosen area level', () => {
    const onGeoChange = vi.fn();
    render(
      <CommunitySettingsModal
        isOpen
        onClose={vi.fn()}
        geo="N"
        availableLevels={['N', 'S', 'C', 'P']}
        onGeoChange={onGeoChange}
        area={AREA}
      />,
    );
    fireEvent.click(
      screen.getByTestId('community-geo-C').querySelector('button')!,
    );
    expect(onGeoChange).toHaveBeenCalledWith('C');
  });

  it('offers a product list only when products are provided', () => {
    const onProductChange = vi.fn();
    const { rerender } = render(
      <CommunitySettingsModal
        isOpen
        onClose={vi.fn()}
        geo="P"
        availableLevels={['P']}
        onGeoChange={vi.fn()}
        area={AREA}
      />,
    );
    expect(screen.queryByTestId('community-product-commmilk')).toBeNull();

    rerender(
      <CommunitySettingsModal
        isOpen
        onClose={vi.fn()}
        geo="P"
        availableLevels={['P']}
        onGeoChange={vi.fn()}
        area={AREA}
        products={[
          { prod: 'commmilk', name: 'Milk' },
          { prod: 'commbread', name: 'Bread' },
        ]}
        product="commmilk"
        onProductChange={onProductChange}
      />,
    );
    expect(screen.getByTestId('community-product-commmilk')).toBeTruthy();
    fireEvent.click(
      screen
        .getByTestId('community-product-commbread')
        .querySelector('button')!,
    );
    expect(onProductChange).toHaveBeenCalledWith('commbread');
  });
});
