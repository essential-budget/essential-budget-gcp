/**
 * Unit Tests: PlaidService.getInstitution
 *
 * Verifies the institution-metadata fetch:
 * - Calls /institutions/get_by_id with include_optional_metadata=true so the
 *   logo, primary color, and URL fields are populated in the response.
 * - Returns institutionLogo from the Plaid response.
 * - Returns null logo when Plaid omits it for the institution.
 * - Falls back to nulls when /item/get returns no institution_id.
 * - Tolerates Plaid API errors and returns nulls instead of throwing.
 */

import { describe, it, expect, beforeEach, mock } from 'bun:test';

// PlaidService's constructor reads these directly. The mocked PlaidApi class
// below ignores them, so the actual values don't matter; only their presence.
process.env.PLAID_CLIENT_ID = process.env.PLAID_CLIENT_ID || 'test-client-id';
process.env.PLAID_SECRET = process.env.PLAID_SECRET || 'test-secret';
process.env.PLAID_ENV = process.env.PLAID_ENV || 'sandbox';

// Mock the plaid SDK before importing PlaidService. Using `any` for the
// mock signatures so individual tests can return shapes that omit optional
// fields (e.g. an institution with no logo) without type-narrowing fights.
type ItemGetResult = { data: { item: { institution_id: string | null } } };
type InstitutionGetResult = {
  data: {
    institution: {
      institution_id: string;
      name: string;
      logo?: string;
    };
  };
};
const itemGet = mock(
  (): Promise<ItemGetResult> =>
    Promise.resolve({ data: { item: { institution_id: 'ins_127991' } } }),
);
const institutionsGetById = mock(
  (): Promise<InstitutionGetResult> =>
    Promise.resolve({
      data: {
        institution: {
          institution_id: 'ins_127991',
          name: 'Wells Fargo',
          logo: 'BASE64LOGO',
        },
      },
    }),
);

mock.module('plaid', () => ({
  PlaidApi: class {
    itemGet = itemGet;
    institutionsGetById = institutionsGetById;
  },
  PlaidEnvironments: {
    sandbox: 'sandbox',
    development: 'development',
    production: 'production',
  },
  Configuration: class {},
  Products: { Transactions: 'transactions' },
  CountryCode: { Us: 'US' },
  DepositoryAccountSubtype: {},
}));

const { PlaidService } = await import('../PlaidService');

describe('PlaidService.getInstitution', () => {
  beforeEach(() => {
    itemGet.mockReset();
    institutionsGetById.mockReset();
    itemGet.mockResolvedValue({
      data: { item: { institution_id: 'ins_127991' } },
    });
    institutionsGetById.mockResolvedValue({
      data: {
        institution: {
          institution_id: 'ins_127991',
          name: 'Wells Fargo',
          logo: 'BASE64LOGO',
        },
      },
    });
  });

  it('passes include_optional_metadata=true so the logo is returned', async () => {
    const service = new PlaidService();

    await service.getInstitution('access-token-abc');

    expect(institutionsGetById).toHaveBeenCalledTimes(1);
    expect(institutionsGetById).toHaveBeenCalledWith(
      expect.objectContaining({
        institution_id: 'ins_127991',
        options: { include_optional_metadata: true },
      }),
    );
  });

  it('returns the institution logo from Plaid', async () => {
    const service = new PlaidService();

    const result = await service.getInstitution('access-token-abc');

    expect(result).toEqual({
      institutionId: 'ins_127991',
      institutionName: 'Wells Fargo',
      institutionLogo: 'BASE64LOGO',
    });
  });

  it('returns null logo when Plaid does not provide one for the institution', async () => {
    institutionsGetById.mockResolvedValueOnce({
      data: {
        institution: {
          institution_id: 'ins_no_logo',
          name: 'Tiny Credit Union',
          // no logo field
        },
      },
    });

    const service = new PlaidService();

    const result = await service.getInstitution('access-token-abc');

    expect(result.institutionLogo).toBeNull();
  });

  it('returns nulls when /item/get has no institution_id', async () => {
    itemGet.mockResolvedValueOnce({ data: { item: { institution_id: null } } });

    const service = new PlaidService();

    const result = await service.getInstitution('access-token-abc');

    expect(result).toEqual({
      institutionId: null,
      institutionName: null,
      institutionLogo: null,
    });
    expect(institutionsGetById).not.toHaveBeenCalled();
  });

  it('returns nulls (does not throw) when Plaid raises', async () => {
    institutionsGetById.mockRejectedValueOnce(new Error('boom'));

    const service = new PlaidService();

    const result = await service.getInstitution('access-token-abc');

    expect(result).toEqual({
      institutionId: null,
      institutionName: null,
      institutionLogo: null,
    });
  });
});

describe('PlaidService.getInstitutionMetadataById', () => {
  beforeEach(() => {
    institutionsGetById.mockReset();
    institutionsGetById.mockResolvedValue({
      data: {
        institution: {
          institution_id: 'ins_127991',
          name: 'Wells Fargo',
          logo: 'BASE64LOGO',
        },
      },
    });
  });

  it('returns the logo for the requested institution_id', async () => {
    const service = new PlaidService();

    const result = await service.getInstitutionMetadataById('ins_127991');

    expect(result).toEqual({ institutionLogo: 'BASE64LOGO' });
    expect(institutionsGetById).toHaveBeenCalledWith(
      expect.objectContaining({
        institution_id: 'ins_127991',
        options: { include_optional_metadata: true },
      }),
    );
  });

  it('returns null when Plaid raises (caller is expected to skip)', async () => {
    institutionsGetById.mockRejectedValueOnce(new Error('boom'));

    const service = new PlaidService();

    const result = await service.getInstitutionMetadataById('ins_127991');

    expect(result).toBeNull();
  });
});
