import React from 'react';
import { it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import ZoomableImage from './ZoomableImage';

// jsdom has no layout or real multi-touch, so gesture math is covered in
// ZoomableImage.math.test.ts. Here we just prove the component mounts and wires
// the image through (catches import / JSX / effect regressions).
it('renders the image with its src, alt, and testId', () => {
  render(
    <ZoomableImage
      src="data:image/png;base64,AAAA"
      alt="Receipt"
      testId="zoom-viewer"
    />,
  );
  const img = screen.getByAltText('Receipt') as HTMLImageElement;
  expect(img.src).toContain('AAAA');
  expect(img.getAttribute('draggable')).toBe('false');
  expect(screen.getByTestId('zoom-viewer')).toBeTruthy();
});
