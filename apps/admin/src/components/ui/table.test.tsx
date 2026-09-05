import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from './table';

describe('Table', () => {
  it('renders a scrollable table with header, body, footer and caption', () => {
    render(
      <Table className="t">
        <TableCaption>Users</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Email</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>a@b.c</TableCell>
          </TableRow>
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell>1 user</TableCell>
          </TableRow>
        </TableFooter>
      </Table>,
    );
    const table = screen.getByRole('table');
    expect(table).toHaveClass('t');
    expect(table.parentElement).toHaveAttribute('data-slot', 'table-container');
    expect(
      screen.getByRole('columnheader', { name: 'Email' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'a@b.c' })).toBeInTheDocument();
    expect(screen.getByText('1 user').closest('tfoot')).toHaveAttribute(
      'data-slot',
      'table-footer',
    );
    expect(screen.getByText('Users').tagName).toBe('CAPTION');
  });
});
