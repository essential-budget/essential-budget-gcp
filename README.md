# Essential Budget (development history)

> This is the development history of the original app, published as a read-only archive. Private documents, credentials, sample data and personal data were removed, internal project names were replaced with placeholders, some commit messages were shortened, and some author emails were updated to current accounts. Commit dates and titles are unchanged. Commit IDs differ from the private original.

Essential Budget is a personal budgeting app. It plans income and spending on a calendar, keeps budgets in sync across devices, and reads receipts down to the line item. This repository shows how the hosted version was built.

It is not maintained and does not accept issues or pull requests.

## What Is Here

| Path | Contents |
| --- | --- |
| `apps/mobile` | Web and mobile app: Ionic, React, TypeScript, Sass |
| `apps/backend` | API server: Bun, Hono, PostgreSQL |
| `apps/admin` | Admin app, run locally only: Next.js |
| `packages/shared` | Zod schemas, types and money and date utilities shared by the apps |
| `packages/sse-client`, `packages/sse-server` | Live updates over Server-Sent Events |
| `e2e` | Playwright tests |
| `terraform` | Staging environment |
| `scripts` | Development, database, security and deployment scripts |

## Main Features

- Accounts, categories, one-time and repeating items, transactions, and history with undo
- Live sync across devices and shared budgets
- Receipt scanning with line items, price history and spending reports
- Shopping lists and recipes
- Bank connections through Plaid
- AI budget creation and transaction matching through Gemini
- Custom themes and icon sets

## Running It

The hosted service this code was written for is not part of this archive. To run the code you would need your own Firebase project, PostgreSQL database and Redis server, plus your own Gemini, Plaid and Paddle accounts for the features that use them.

- Names such as `your-firebase-app` and `REMOVED_API_KEY` are placeholders. Replace them with your own values.
- Tools: Bun, Node.js 22 and Docker.
- `apps/mobile/.env.example` and `.env.test.example` list the settings the app and tests expect.
- Some tests, scripts and code comments refer to documents or sample files that were removed, so those tests will not pass here.

## License

[MIT](LICENSE)
