/**
 * Every word the Consultants module shows an operator. Refusals that the
 * proxy or staff chain already name (`NOT_STAFF`, `NO_SESSION`, ...) reuse
 * `toRefusal` from the support module so two screens cannot disagree about
 * the same code.
 */

export const CONSULTANT_STRINGS = {
  module: {
    title: 'Consultants',
  },
  intro:
    'Consultants earn a percent of profit on Premium subscriptions first paid during each contract window. That book then trails. Type is the role (Social Media today). A later higher percent for the same name and type is a new row with a new start date.',
  add: {
    title: 'Add a contract',
    name: 'Name',
    consultantType: 'Type',
    startsOn: 'Starts',
    endsOn: 'Ends (optional)',
    endsOnHint: 'Leave blank while the contract is open.',
    equityPercent: 'Percent of profit',
    notes: 'Notes (optional)',
    submit: 'Add contract',
    rateNote:
      'The same person can have several rows. Adding a new start date for an existing name and type closes any open contract on the date before.',
    closeOpen:
      'This will close the open {type} contract for {name} ({window}) on the date before the new start. Continue?',
  },
  list: {
    title: 'Contracts',
    empty: 'No contracts yet.',
    open: 'Open',
    select: 'Select',
    selected: 'Selected',
  },
  statement: {
    title: 'Statement',
    from: 'Report from',
    to: 'Report to',
    load: 'Load statement',
    downloadCsv: 'Download CSV',
    downloadHtml: 'Download HTML',
    pick: 'Select a contract, then load a report period.',
    book: 'Subscriptions in book',
    revenue: 'Revenue',
    costs: 'Total cost',
    profit: 'Profit',
    owed: 'Amount owed',
    ai: 'AI',
    plaid: 'Plaid',
    paddle: 'Paddle fee',
    hosting: 'Hosting leftover',
    internals:
      'Cost lines stay on this screen. The download is the amount owed, profit, percent, and book size, without subscriber emails.',
    htmlTitle: 'Essential Budget — consultant statement',
    htmlLead:
      'Share of profit on Premium subscriptions first paid during this contract window, for activity in the report period. Nothing is owed when profit is zero or negative.',
    contract: 'Contract window',
    type: 'Type',
    percent: 'Equity percent',
    period: 'Report period',
  },
  state: {
    loading: 'Loading...',
    retry: 'Try again',
  },
  refusal: {
    overlap:
      'This window overlaps another contract for the same name and type. End or shorten that row, or pick a later start.',
  },
} as const;
