import { HTTPException } from 'hono/http-exception';
import { PLAID_ACCOUNT_LIMIT_MESSAGE } from '@my-eb-app/shared';

/** 409 JSON the Plaid Link client can parse (`error` + `message`). */
export function plaidAccountLimitException(): HTTPException {
  return new HTTPException(409, {
    message: PLAID_ACCOUNT_LIMIT_MESSAGE,
    cause: {
      code: 'PLAID_ACCOUNT_LIMIT',
      message: PLAID_ACCOUNT_LIMIT_MESSAGE,
    },
  });
}
