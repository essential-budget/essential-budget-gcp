import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import {
  ConsultantEquityQuerySchema,
  CreateConsultantSchema,
  type ConsultantEquityResponse,
  type ConsultantList,
  type ConsultantResponse,
} from '@my-eb-app/admin-shared';
import {
  ConsultantRepositoryError,
  type ConsultantRepository,
} from '../repositories/consultant.repository';
import type { RepositoryOptions } from '../repositories/base.repository';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { jsonValidator, queryValidator } from '../utils/validation-helpers';
import { notFound } from './support-errors';
import { uuidParam } from './support-route-helpers';
import type { AdminSupportApp, AdminSupportEnv } from './admin-support.routes';

/**
 * Social Media consultant routes, registered on the staff support router so
 * they inherit `requireAdminKey -> requireAuth -> requireStaff` and
 * `staffRouteList()` covers them the moment they exist.
 *
 *   | GET  /consultants                | 200 { consultants }              |
 *   | POST /consultants                | 201 { consultant }               |
 *   | GET  /consultants/:id/equity     | 200 { equity }  ?from=&to=       |
 */

export interface ConsultantRouteDeps {
  consultantRepository: (options: RepositoryOptions) => ConsultantRepository;
}

function consultantRefuse(
  c: Context<AdminSupportEnv>,
  error: ConsultantRepositoryError,
): HTTPException {
  const status = error.status as ContentfulStatusCode;
  return new HTTPException(status, {
    message: error.message,
    cause: { code: error.code },
    res: c.json({ error: error.message, code: error.code }, status),
  });
}

async function consultantWork<T>(
  c: Context<AdminSupportEnv>,
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ConsultantRepositoryError) {
      throw consultantRefuse(c, error);
    }
    throw error;
  }
}

export function registerConsultantRoutes(
  app: AdminSupportApp,
  deps: ConsultantRouteDeps,
  staffWriteZeroRows: (
    c: Context<AdminSupportEnv>,
    consultantId: string | null,
  ) => HTTPException,
): void {
  app.get('/consultants', async (c) => {
    const staffUserId = c.get('staffUserId');
    const consultants = await deps
      .consultantRepository(getRepositoryOptions(c))
      .list(staffUserId);
    return c.json({ consultants } satisfies ConsultantList);
  });

  app.post('/consultants', jsonValidator(CreateConsultantSchema), async (c) => {
    const staffUserId = c.get('staffUserId');
    const body = c.req.valid('json');
    const consultant = await consultantWork(c, () =>
      deps
        .consultantRepository(getRepositoryOptions(c))
        .create(staffUserId, body),
    );
    if (!consultant) throw staffWriteZeroRows(c, null);
    return c.json({ consultant } satisfies ConsultantResponse, 201);
  });

  app.get(
    '/consultants/:id/equity',
    queryValidator(ConsultantEquityQuerySchema),
    async (c) => {
      const staffUserId = c.get('staffUserId');
      const consultantId = uuidParam(c, 'id');
      if (!consultantId) throw notFound(c, 'Consultant');
      const query = c.req.valid('query');
      const equity = await consultantWork(c, () =>
        deps
          .consultantRepository(getRepositoryOptions(c))
          .equity(staffUserId, consultantId, query.from, query.to),
      );
      if (!equity) throw notFound(c, 'Consultant');
      return c.json({ equity } satisfies ConsultantEquityResponse);
    },
  );
}
