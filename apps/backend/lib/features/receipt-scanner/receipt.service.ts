import { firestore } from 'firebase-admin';
import { 
  Receipt, 
  ReceiptCreate, 
  ReceiptUpdate,
  PaginationParams,
  PaginatedResponse,
  ValidationError,
  eventBus,
  RECEIPT_EVENTS,
  ReceiptCreateSchema,
  ReceiptUpdateSchema
} from '../../shared';
import { ReceiptRepository } from './receipt.repository';

export class ReceiptService {
  private repository: ReceiptRepository;

  constructor(userId: string, db: firestore.Firestore) {
    this.repository = new ReceiptRepository(userId, db);
  }

  async getReceipt(id: string): Promise<Receipt> {
    const receipt = await this.repository.findById(id);
    
    if (!receipt) {
      throw new ValidationError(`Receipt with id ${id} not found`);
    }

    return receipt;
  }

  async getReceipts(params?: PaginationParams): Promise<PaginatedResponse<Receipt>> {
    return this.repository.findAll(params);
  }

  async createReceipt(data: ReceiptCreate): Promise<Receipt> {
    // Validate input data
    const validationResult = ReceiptCreateSchema.safeParse(data);
    
    if (!validationResult.success) {
      throw new ValidationError('Invalid receipt data', validationResult.error.errors);
    }

    const receipt = await this.repository.create(validationResult.data);

    // Emit event for other services to handle
    await eventBus.emit(RECEIPT_EVENTS.CREATED, receipt, 'ReceiptService');

    return receipt;
  }

  async updateReceipt(id: string, data: ReceiptUpdate): Promise<Receipt> {
    // Validate input data
    const validationResult = ReceiptUpdateSchema.safeParse(data);
    
    if (!validationResult.success) {
      throw new ValidationError('Invalid receipt update data', validationResult.error.errors);
    }

    const receipt = await this.repository.update(id, validationResult.data);

    // Emit event for other services to handle
    await eventBus.emit(RECEIPT_EVENTS.UPDATED, receipt, 'ReceiptService');

    return receipt;
  }

  async deleteReceipt(id: string): Promise<void> {
    const receipt = await this.getReceipt(id);
    
    await this.repository.delete(id);

    // Emit event for other services to handle
    await eventBus.emit(RECEIPT_EVENTS.DELETED, { id, receipt }, 'ReceiptService');
  }

  async getReceiptsByDateRange(startDate: string, endDate: string): Promise<Receipt[]> {
    return this.repository.findByDateRange(startDate, endDate);
  }

  async getReceiptsByBudget(budgetId: string): Promise<Receipt[]> {
    return this.repository.findByBudgetId(budgetId);
  }

  async processReceipt(id: string): Promise<Receipt> {
    const receipt = await this.getReceipt(id);

    if (receipt.status !== 'pending') {
      throw new ValidationError(`Receipt ${id} is not in pending status`);
    }

    // Update status to processing
    await this.repository.updateStatus(id, 'processing');

    try {
      // TODO: Implement actual processing logic (OCR, categorization, etc.)
      // For now, we'll just mark it as processed after a delay
      
      // Simulate processing
      await new Promise(resolve => setTimeout(resolve, 1000));

      // Update status to processed
      const processedReceipt = await this.repository.updateStatus(id, 'processed');

      // Emit processed event
      await eventBus.emit(RECEIPT_EVENTS.PROCESSED, processedReceipt, 'ReceiptService');

      return processedReceipt;
    } catch (error) {
      // Update status to failed
      const failedReceipt = await this.repository.updateStatus(id, 'failed');

      // Emit failed event
      await eventBus.emit(RECEIPT_EVENTS.FAILED, { receipt: failedReceipt, error }, 'ReceiptService');

      throw error;
    }
  }

  async matchReceiptToBudget(receiptId: string, budgetId: string): Promise<Receipt> {
    // Fetch receipt to ensure it exists
    await this.getReceipt(receiptId);

    // TODO: Verify budget exists and belongs to user
    // For now, we'll just update the receipt

    return this.updateReceipt(receiptId, { budgetId });
  }

  async bulkUpdateReceiptCategories(
    receiptId: string, 
    itemCategories: Array<{ itemId: string; budgetCategoryId: string }>
  ): Promise<Receipt> {
    const receipt = await this.getReceipt(receiptId);

    // Update item categories
    const updatedItems = receipt.items.map((item: any) => {
      const categoryUpdate = itemCategories.find(ic => ic.itemId === item.id);
      if (categoryUpdate) {
        return {
          ...item,
          budgetCategoryId: categoryUpdate.budgetCategoryId,
        };
      }
      return item;
    });

    return this.updateReceipt(receiptId, { items: updatedItems });
  }

  async getReceiptStatistics(startDate?: string, endDate?: string): Promise<{
    totalReceipts: number;
    totalAmount: number;
    averageAmount: number;
    byStatus: Record<string, number>;
    byPaymentMethod: Record<string, number>;
  }> {
    let receipts: Receipt[];

    if (startDate && endDate) {
      receipts = await this.repository.findByDateRange(startDate, endDate);
    } else {
      const allReceipts = await this.repository.findAll();
      receipts = allReceipts.items;
    }

    const stats = {
      totalReceipts: receipts.length,
      totalAmount: 0,
      averageAmount: 0,
      byStatus: {} as Record<string, number>,
      byPaymentMethod: {} as Record<string, number>,
    };

    receipts.forEach(receipt => {
      stats.totalAmount += receipt.totalAmount;
      
      // Count by status
      stats.byStatus[receipt.status] = (stats.byStatus[receipt.status] || 0) + 1;
      
      // Count by payment method
      if (receipt.paymentMethod) {
        stats.byPaymentMethod[receipt.paymentMethod] = 
          (stats.byPaymentMethod[receipt.paymentMethod] || 0) + 1;
      }
    });

    stats.averageAmount = stats.totalReceipts > 0 
      ? stats.totalAmount / stats.totalReceipts 
      : 0;

    return stats;
  }
}