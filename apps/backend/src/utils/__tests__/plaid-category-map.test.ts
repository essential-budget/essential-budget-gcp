import { describe, it, expect } from 'bun:test';
import { getPlaidCategoryMapping } from '../plaid-category-map';

describe('plaid-category-map', () => {
  describe('getPlaidCategoryMapping', () => {
    it('should map INCOME to Income category with type I', () => {
      const result = getPlaidCategoryMapping('INCOME', 'inflow');
      expect(result.name).toBe('Income');
      expect(result.type).toBe('I');
    });

    it('should map FOOD_AND_DRINK to Food & Drink with type E', () => {
      const result = getPlaidCategoryMapping('FOOD_AND_DRINK', 'outflow');
      expect(result.name).toBe('Food & Drink');
      expect(result.type).toBe('E');
    });

    it('should map RENT_AND_UTILITIES to Rent & Utilities', () => {
      const result = getPlaidCategoryMapping('RENT_AND_UTILITIES', 'outflow');
      expect(result.name).toBe('Rent & Utilities');
      expect(result.type).toBe('E');
    });

    it('should map ENTERTAINMENT to Entertainment', () => {
      const result = getPlaidCategoryMapping('ENTERTAINMENT', 'outflow');
      expect(result.name).toBe('Entertainment');
      expect(result.type).toBe('E');
    });

    it('should map TRANSPORTATION to Transportation', () => {
      const result = getPlaidCategoryMapping('TRANSPORTATION', 'outflow');
      expect(result.name).toBe('Transportation');
      expect(result.type).toBe('E');
    });

    it('should map LOAN_PAYMENTS to Loan Payments', () => {
      const result = getPlaidCategoryMapping('LOAN_PAYMENTS', 'outflow');
      expect(result.name).toBe('Loan Payments');
      expect(result.type).toBe('E');
    });

    it('should map MEDICAL to Healthcare', () => {
      const result = getPlaidCategoryMapping('MEDICAL', 'outflow');
      expect(result.name).toBe('Healthcare');
      expect(result.type).toBe('E');
    });

    it('should map TRANSFER_IN to Income', () => {
      const result = getPlaidCategoryMapping('TRANSFER_IN', 'inflow');
      expect(result.name).toBe('Income');
      expect(result.type).toBe('I');
    });

    it('should map TRANSFER_OUT to Transfers', () => {
      const result = getPlaidCategoryMapping('TRANSFER_OUT', 'outflow');
      expect(result.name).toBe('Transfers');
      expect(result.type).toBe('E');
    });

    it('should default inflow to Income when category is null', () => {
      const result = getPlaidCategoryMapping(null, 'inflow');
      expect(result.name).toBe('Income');
      expect(result.type).toBe('I');
    });

    it('should default inflow to Income when category is unknown', () => {
      const result = getPlaidCategoryMapping('SOME_UNKNOWN_CATEGORY', 'inflow');
      expect(result.name).toBe('Income');
      expect(result.type).toBe('I');
    });

    it('should default outflow to Other Expenses when category is null', () => {
      const result = getPlaidCategoryMapping(null, 'outflow');
      expect(result.name).toBe('Other Expenses');
      expect(result.type).toBe('E');
    });

    it('should default outflow to Other Expenses when category is unknown', () => {
      const result = getPlaidCategoryMapping('NONEXISTENT_CATEGORY', 'outflow');
      expect(result.name).toBe('Other Expenses');
      expect(result.type).toBe('E');
    });

    it('should return a BudgetingIcons name (PascalCase) for every mapping', () => {
      const categories = [
        'INCOME',
        'BANK_FEES',
        'ENTERTAINMENT',
        'FOOD_AND_DRINK',
        'GENERAL_MERCHANDISE',
        'GENERAL_SERVICES',
        'HOME_IMPROVEMENT',
        'LOAN_PAYMENTS',
        'MEDICAL',
        'PERSONAL_CARE',
        'RENT_AND_UTILITIES',
        'TRANSPORTATION',
        'TRAVEL',
        'TRANSFER_IN',
        'TRANSFER_OUT',
      ];
      for (const cat of categories) {
        const result = getPlaidCategoryMapping(cat, 'outflow');
        expect(result.icon).toBeTruthy();
        // BudgetingIcons are PascalCase (e.g., 'DollarSign', not 'cash-outline')
        expect(result.icon).toMatch(/^[A-Z]/);
        expect(result.icon).not.toContain('-');
      }
    });
  });
});
