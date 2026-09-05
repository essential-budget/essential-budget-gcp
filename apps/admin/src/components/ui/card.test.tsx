import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from './card';

describe('Card', () => {
  it('renders every section with its slot marker', () => {
    render(
      <Card size="sm">
        <CardHeader>
          <CardTitle>Title</CardTitle>
          <CardDescription>Description</CardDescription>
          <CardAction>Action</CardAction>
        </CardHeader>
        <CardContent>Content</CardContent>
        <CardFooter>Footer</CardFooter>
      </Card>,
    );
    const expectSlot = (text: string, slot: string) =>
      expect(screen.getByText(text)).toHaveAttribute('data-slot', slot);
    expectSlot('Title', 'card-title');
    expectSlot('Description', 'card-description');
    expectSlot('Action', 'card-action');
    expectSlot('Content', 'card-content');
    expectSlot('Footer', 'card-footer');
    expect(
      screen.getByText('Title').closest('[data-slot="card"]'),
    ).toHaveAttribute('data-size', 'sm');
    expect(screen.getByText('Title').parentElement).toHaveAttribute(
      'data-slot',
      'card-header',
    );
  });
});
