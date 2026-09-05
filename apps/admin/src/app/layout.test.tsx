import { describe, expect, it } from 'vitest';
import { isValidElement } from 'react';
import RootLayout, { metadata } from './layout';

// <html> cannot be rendered inside a jsdom container, so the layout is
// called as a function and its element inspected.
describe('RootLayout', () => {
  it('wraps children in html/body with the language set', () => {
    const child = <p>child</p>;
    const element = RootLayout({ children: child });
    expect(isValidElement(element)).toBe(true);
    expect(element.type).toBe('html');
    expect(element.props.lang).toBe('en');
    const body = element.props.children;
    expect(body.type).toBe('body');
    expect(body.props.children).toBe(child);
  });

  it('names the app in the document metadata', () => {
    expect(metadata.title).toEqual({
      default: 'EB Admin',
      template: '%s · EB Admin',
    });
    expect(metadata.description).toContain('locally');
  });
});
